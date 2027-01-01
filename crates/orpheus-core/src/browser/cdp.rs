//! The DevTools protocol over a pipe: JSON messages that end in a zero byte.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, PipeReader, PipeWriter, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};

use super::find::Program;
use crate::platform::Tree;

const REPLY_WAIT: Duration = Duration::from_secs(20);
/// For the browser to write its cookies.
const QUIT_WAIT: Duration = Duration::from_secs(4);

pub const WHOLE: &str = "browser:";

type Listener = Box<dyn Fn(&str, &Value) + Send + Sync>;

pub struct Chrome {
    child: Mutex<Child>,
    tree: Tree,
    input: Mutex<PipeWriter>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Result<Value>>>>,
    /// By session. Those of [`WHOLE`] hear about the tabs of the browser.
    listeners: Mutex<HashMap<String, Arc<Listener>>>,
    dead: AtomicBool,
}

impl Chrome {
    pub fn start(program: &Program, profile: &Path) -> Result<Arc<Chrome>> {
        let (theirs_in, ours_out) = std::io::pipe()?;
        let (ours_in, theirs_out) = std::io::pipe()?;
        let mut command = program.command(profile);
        command
            .args([
                "--headless=new",
                "--mute-audio",
                "--hide-scrollbars",
                "--disable-background-timer-throttling",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hand_over(&mut command, &theirs_in, &theirs_out)?;
        command.arg("about:blank");
        let (child, tree) =
            crate::platform::spawn_tree_bound(&mut command).context("starting the browser")?;
        // Only the browser's copies stay, so its exit closes the pipe.
        drop((theirs_in, theirs_out));
        let chrome = Arc::new(Chrome {
            child: Mutex::new(child),
            tree,
            input: Mutex::new(ours_out),
            next: AtomicU64::new(1),
            waiting: Mutex::default(),
            listeners: Mutex::default(),
            dead: AtomicBool::new(false),
        });
        let reader = chrome.clone();
        std::thread::spawn(move || reader.read(ours_in));
        let started = chrome.call("", "Target.setDiscoverTargets", json!({ "discover": true }));
        if let Err(e) = started {
            chrome.quit();
            return Err(e.context("the browser did not start"));
        }
        Ok(chrome)
    }

    fn read(&self, pipe: PipeReader) {
        let mut pipe = BufReader::new(pipe);
        let mut line = Vec::new();
        while matches!(pipe.read_until(0, &mut line), Ok(n) if n > 0) {
            line.pop();
            if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                self.take(v);
            }
            line.clear();
        }
        self.dead.store(true, Ordering::Relaxed);
        self.waiting.lock().unwrap().clear();
        let all: Vec<_> = self.listeners.lock().unwrap().values().cloned().collect();
        for listener in all {
            listener("Orpheus.closed", &Value::Null);
        }
    }

    fn take(&self, mut v: Value) {
        if let Some(id) = v["id"].as_u64() {
            let Some(waiting) = self.waiting.lock().unwrap().remove(&id) else {
                return;
            };
            let reply = match v["error"]["message"].as_str() {
                Some(e) => Err(anyhow!("{e}")),
                None => Ok(v["result"].take()),
            };
            let _ = waiting.send(reply);
            return;
        }
        let Some(method) = v["method"].as_str() else {
            return;
        };
        let wanted: Vec<_> = {
            let all = self.listeners.lock().unwrap();
            match v["sessionId"].as_str() {
                Some(session) => all.get(session).cloned().into_iter().collect(),
                None => all
                    .iter()
                    .filter(|(k, _)| k.starts_with(WHOLE))
                    .map(|(_, l)| l.clone())
                    .collect(),
            }
        };
        for listener in wanted {
            listener(method, &v["params"]);
        }
    }

    /// Events arrive on the thread that reads replies: a listener must not `call`.
    pub fn listen(&self, session: &str, listener: Listener) {
        self.listeners
            .lock()
            .unwrap()
            .insert(session.into(), Arc::new(listener));
    }

    pub fn forget(&self, session: &str) {
        self.listeners.lock().unwrap().remove(session);
    }

    fn write(&self, id: u64, session: &str, method: &str, params: Value) -> Result<()> {
        let mut message = json!({ "id": id, "method": method, "params": params });
        if !session.is_empty() {
            message["sessionId"] = json!(session);
        }
        let mut bytes = message.to_string().into_bytes();
        bytes.push(0);
        let mut input = self.input.lock().unwrap();
        input.write_all(&bytes).context("the browser closed")
    }

    /// Without waiting for the reply.
    pub fn send(&self, session: &str, method: &str, params: Value) -> Result<()> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.write(id, session, method, params)
    }

    pub fn call(&self, session: &str, method: &str, params: Value) -> Result<Value> {
        if !self.alive() {
            bail!("the browser closed");
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (reply, wait) = mpsc::channel();
        self.waiting.lock().unwrap().insert(id, reply);
        let sent = self.write(id, session, method, params);
        let answer = sent.and_then(|()| match wait.recv_timeout(REPLY_WAIT) {
            Ok(answer) => answer,
            Err(mpsc::RecvTimeoutError::Timeout) => bail!("the browser did not answer"),
            Err(_) => bail!("the browser closed"),
        });
        self.waiting.lock().unwrap().remove(&id);
        answer
    }

    pub fn alive(&self) -> bool {
        !self.dead.load(Ordering::Relaxed)
    }

    /// Asked first, so it saves the cookies; then made to.
    pub fn quit(&self) {
        let _ = self.send("", "Browser.close", json!({}));
        let start = Instant::now();
        let mut child = self.child.lock().unwrap();
        while start.elapsed() < QUIT_WAIT {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        self.tree.kill(&mut child);
        let _ = child.wait();
    }
}

/// Gives the browser its ends of the pipes, as descriptors 3 and 4.
#[cfg(unix)]
fn hand_over(
    command: &mut std::process::Command,
    input: &PipeReader,
    output: &PipeWriter,
) -> Result<()> {
    use std::os::fd::AsRawFd;
    use std::os::unix::process::CommandExt;
    command.arg("--remote-debugging-pipe");
    let (input, output) = (input.as_raw_fd(), output.as_raw_fd());
    // SAFETY: only calls that are allowed between fork and exec. Both are first
    // moved out of the way, since either can already be 3 or 4.
    unsafe {
        command.pre_exec(move || {
            let high = |fd| libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 10);
            let (input, output) = (high(input), high(output));
            if input < 0 || output < 0 || libc::dup2(input, 3) < 0 || libc::dup2(output, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok(())
}

#[cfg(windows)]
fn hand_over(
    command: &mut std::process::Command,
    input: &PipeReader,
    output: &PipeWriter,
) -> Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
    let (input, output) = (input.as_raw_handle(), output.as_raw_handle());
    for handle in [input, output] {
        // SAFETY: the handle is open for the duration of the call.
        if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    command.arg("--remote-debugging-pipe").arg(format!(
        "--remote-debugging-io-pipes={},{}",
        input as usize, output as usize
    ));
    Ok(())
}
