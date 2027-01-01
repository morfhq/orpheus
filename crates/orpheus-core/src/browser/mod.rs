//! A real browser for any site: an installed Chromium without a window, whose
//! picture is shown in Orpheus and which gets the user's clicks and keys.
//!
//! It is driven over a pipe only the daemon holds. A debugging port would let
//! any program on the machine use the saved logins.

mod cdp;
mod find;
mod page;
mod record;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use cdp::Chrome;
use page::Page;

use crate::preview::PreviewElement;

pub const DEFAULT_PROFILE: &str = "default";

/// What the user did on the picture, in the page's own pixels.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Input {
    Mouse {
        /// `mousePressed`, `mouseReleased` or `mouseMoved`.
        action: String,
        x: f64,
        y: f64,
        button: String,
        buttons: u32,
        clicks: u32,
        modifiers: u32,
    },
    Wheel {
        x: f64,
        y: f64,
        dx: f64,
        dy: f64,
    },
    Key {
        down: bool,
        key: String,
        code: String,
        key_code: u32,
        /// What the key writes, if anything.
        #[serde(default)]
        text: Option<String>,
        modifiers: u32,
    },
    /// Pasted, or composed by an input method.
    Text {
        text: String,
    },
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Frame {
    /// Grows with every picture and every change of address.
    pub seq: u64,
    /// JPEG in base64; absent when only the rest changed.
    pub image: Option<String>,
    pub width: u32,
    pub height: u32,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub recording: bool,
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Profiles {
    pub profiles: Vec<String>,
    /// No browser was found on this machine.
    pub missing: bool,
}

#[derive(Default)]
struct Open {
    /// One process for each profile: two can't share its files.
    chromes: HashMap<String, Arc<Chrome>>,
    /// The page each task looks at.
    pages: HashMap<String, Arc<Page>>,
    /// Profiles open in a window of their own, to sign in.
    windows: HashMap<String, std::process::Child>,
}

pub struct Browsers {
    dir: PathBuf,
    recordings: PathBuf,
    open: Mutex<Open>,
}

/// Only pages of the web: a `file:` address would read the disk.
pub fn web_address(raw: &str) -> Result<String> {
    let raw = raw.trim();
    ensure!(!raw.is_empty(), "enter an address");
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Ok(raw.into());
    }
    let host = raw.split(['/', '?', '#']).next().unwrap_or_default();
    let (name, port) = host.split_once(':').unwrap_or((host, ""));
    ensure!(
        !name.is_empty() && port.chars().all(|c| c.is_ascii_digit()) && !raw.contains("://"),
        "only http and https addresses can be opened"
    );
    let local = name == "localhost" || name.starts_with("127.");
    Ok(format!("{}://{raw}", if local { "http" } else { "https" }))
}

fn profile_name(name: &str) -> Result<&str> {
    let plain = (1..=40).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    ensure!(
        plain && !name.starts_with('-'),
        "a profile name has small letters, numbers and dashes"
    );
    Ok(name)
}

impl Browsers {
    pub fn new(data_dir: &Path) -> Self {
        Browsers {
            dir: data_dir.join("browser"),
            recordings: data_dir.join("recordings"),
            open: Mutex::default(),
        }
    }

    pub fn profiles(&self) -> Profiles {
        let mut profiles: Vec<String> = std::fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| n != DEFAULT_PROFILE && profile_name(n).is_ok())
            .collect();
        profiles.sort();
        profiles.insert(0, DEFAULT_PROFILE.into());
        Profiles {
            profiles,
            missing: find::program().is_none(),
        }
    }

    /// The profile's folder holds its cookies, so nobody else may read it.
    fn folder(&self, profile: &str) -> Result<PathBuf> {
        let dir = self.dir.join(profile_name(profile)?);
        std::fs::create_dir_all(&dir)?;
        for dir in [&self.dir, &dir] {
            crate::platform::restrict_permissions(dir, 0o700)?;
        }
        Ok(dir)
    }

    /// Closes the pages nobody has looked at for a while, so a browser isn't
    /// left running.
    pub fn reap(&self) {
        let idle: Vec<String> = {
            let open = self.open.lock().unwrap();
            let idle = open.pages.iter().filter(|(_, p)| p.forgotten());
            idle.map(|(id, _)| id.clone()).collect()
        };
        for id in idle {
            self.close(&id);
        }
    }

    /// What is selected on the page, for the clipboard.
    pub fn selection(&self, id: &str) -> Result<String> {
        const SELECTED: &str = "(() => { const e = document.activeElement; \
            return e && e.type !== 'password' && typeof e.selectionStart === 'number' \
            ? e.value.slice(e.selectionStart, e.selectionEnd) : String(getSelection()); })()";
        let text = self.page(id)?.evaluate(SELECTED)?;
        Ok(text.as_str().unwrap_or_default().into())
    }

    fn page(&self, id: &str) -> Result<Arc<Page>> {
        let open = self.open.lock().unwrap();
        open.pages.get(id).cloned().context("the page is closed")
    }

    /// Shows an address in the page of a task, opening the browser when needed.
    pub fn open(&self, id: &str, url: &str, profile: &str, size: (u32, u32)) -> Result<()> {
        let url = web_address(url)?;
        let dir = self.folder(profile)?;
        let mut open = self.open.lock().unwrap();
        if let Some(window) = open.windows.get_mut(profile) {
            ensure!(
                window.try_wait()?.is_some(),
                "this profile is open in its own window: close it to go on here"
            );
            open.windows.remove(profile);
        }
        if let Some(page) = open.pages.get(id) {
            if page.profile == profile && page.alive() {
                return page.go(&url);
            }
            page.close();
            open.pages.remove(id);
        }
        let chrome = match open.chromes.get(profile).filter(|c| c.alive()) {
            Some(chrome) => chrome.clone(),
            None => {
                let chrome = Chrome::start(&find::program().context(find::MISSING)?, &dir)?;
                open.chromes.insert(profile.into(), chrome.clone());
                chrome
            }
        };
        let page = Page::open(chrome, profile, size)?;
        page.go(&url)?;
        open.pages.insert(id.into(), page);
        Ok(())
    }

    /// The next picture after `seq`, waiting a little for one.
    pub fn frame(&self, id: &str, seq: u64) -> Result<Frame> {
        let Ok(page) = self.page(id) else {
            return Ok(Frame {
                closed: true,
                ..Default::default()
            });
        };
        Ok(page.frame(seq, Duration::from_millis(900)))
    }

    pub fn input(&self, id: &str, events: Vec<Input>) -> Result<()> {
        let page = self.page(id)?;
        for event in events {
            page.input(event)?;
        }
        Ok(())
    }

    /// `back`, `forward`, `reload` or `stop`.
    pub fn act(&self, id: &str, action: &str) -> Result<()> {
        self.page(id)?.act(action)
    }

    pub fn resize(&self, id: &str, size: (u32, u32)) -> Result<()> {
        self.page(id)?.resize(size)
    }

    /// The element under a point, described for an agent.
    pub fn pick(&self, id: &str, x: f64, y: f64) -> Result<PreviewElement> {
        let found = self.page(id)?.evaluate(&format!("({PICK})({x},{y})"))?;
        serde_json::from_value(found).context("there is nothing there")
    }

    pub fn screenshot(&self, id: &str, dir: &Path) -> Result<PathBuf> {
        let image = self.page(id)?.screenshot()?;
        std::fs::create_dir_all(dir)?;
        let path = dir.join(format!("browser-{}.png", crate::now_ms()));
        std::fs::write(&path, image)?;
        Ok(path)
    }

    /// Starts a recording, or ends it and says where the video is.
    pub fn record(&self, id: &str, on: bool) -> Result<Option<PathBuf>> {
        let page = self.page(id)?;
        if on {
            page.record()?;
            return Ok(None);
        }
        std::fs::create_dir_all(&self.recordings)?;
        let path = self
            .recordings
            .join(format!("browser-{}.webm", crate::now_ms()));
        page.end_recording(&path)?;
        Ok(Some(path))
    }

    pub fn close(&self, id: &str) {
        let mut open = self.open.lock().unwrap();
        let Some(page) = open.pages.remove(id) else {
            return;
        };
        page.close();
        // Nobody looks at this profile anymore: its browser has no reason to run.
        if !open.pages.values().any(|p| p.profile == page.profile)
            && let Some(chrome) = open.chromes.remove(&page.profile)
        {
            chrome.quit();
        }
    }

    fn close_profile(open: &mut Open, profile: &str) {
        open.pages.retain(|_, p| p.profile != profile);
        if let Some(chrome) = open.chromes.remove(profile) {
            chrome.quit();
        }
    }

    /// Opens the profile in a normal window, outside Orpheus's control, for
    /// sign-ins that ask for a passkey or refuse a browser without a window.
    pub fn window(&self, profile: &str, url: &str) -> Result<()> {
        let url = web_address(url)?;
        let dir = self.folder(profile)?;
        let mut open = self.open.lock().unwrap();
        Self::close_profile(&mut open, profile);
        let program = find::program().context(find::MISSING)?;
        let window = program
            .command(&dir)
            .arg("--new-window")
            .arg(&url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .context("opening the browser")?;
        open.windows.insert(profile.into(), window);
        Ok(())
    }

    /// Deletes a profile with its logins.
    pub fn forget(&self, profile: &str) -> Result<()> {
        let dir = self.dir.join(profile_name(profile)?);
        let mut open = self.open.lock().unwrap();
        if let Some(window) = open.windows.get_mut(profile)
            && window.try_wait()?.is_none()
        {
            bail!("close the browser's window first");
        }
        Self::close_profile(&mut open, profile);
        if dir.is_dir() {
            crate::platform::wait_until_free(&dir);
            std::fs::remove_dir_all(&dir).context("deleting the profile")?;
        }
        Ok(())
    }

    pub fn quit(&self) {
        let mut open = self.open.lock().unwrap();
        open.pages.clear();
        for (_, chrome) in open.chromes.drain() {
            chrome.quit();
        }
    }
}

const PICK: &str = r##"(x, y) => {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const path = (el) => {
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    for (let cur = el; cur && cur.nodeType === 1 && parts.length < 5; cur = cur.parentElement) {
      let part = cur.tagName.toLowerCase() + Array.from(cur.classList).slice(0, 2).map((c) => "." + CSS.escape(c)).join("");
      const same = Array.from(cur.parentElement?.children ?? []).filter((c) => c.tagName === cur.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
      parts.unshift(part);
    }
    return parts.join(" > ");
  };
  const r = el.getBoundingClientRect();
  return {
    selector: path(el), tag: el.tagName.toLowerCase(),
    text: (el.innerText || "").trim().slice(0, 160), html: el.outerHTML.slice(0, 500),
    rect: [r.x, r.y, r.width, r.height].map(Math.round),
  };
}"##;

/// A call that failed inside the page.
fn thrown(reply: &Value) -> Option<String> {
    let details = reply.get("exceptionDetails")?;
    let text = details["exception"]["description"]
        .as_str()
        .or(details["text"].as_str());
    Some(text.unwrap_or("the page refused").into())
}

fn evaluation(expression: &str) -> Value {
    json!({ "expression": expression, "awaitPromise": true, "returnByValue": true })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn only_web_addresses_open() {
        assert_eq!(
            web_address("example.com/a").unwrap(),
            "https://example.com/a"
        );
        assert_eq!(
            web_address("localhost:3000").unwrap(),
            "http://localhost:3000"
        );
        assert_eq!(web_address(" http://x.dev ").unwrap(), "http://x.dev");
        for no in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "chrome://version",
            "data:text/html,x",
        ] {
            assert!(web_address(no).is_err(), "{no}");
        }
    }

    #[test]
    fn a_profile_name_never_leaves_its_folder() {
        assert!(profile_name("work-2").is_ok());
        for no in ["", "..", "a/b", "-x", "Work", "a b"] {
            assert!(profile_name(no).is_err(), "{no}");
        }
    }

    /// Needs a browser on this machine.
    #[test]
    #[ignore = "starts a real browser"]
    fn live_shows_types_records_and_keeps_logins() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let address = format!("http://{}", server.server_addr().to_ip().unwrap());
        std::thread::spawn(move || {
            for r in server.incoming_requests() {
                let cookie = r.headers().iter().any(|h| h.field.equiv("Cookie"));
                let body = format!(
                    "<title>{}</title><body style='margin:0'><input id=i autofocus style='position:absolute;left:0;top:0;width:300px;height:60px' oninput='document.title=this.value'><a href='/pop' target=_blank style='position:absolute;left:0;top:100px;width:200px;height:50px'>pop</a>",
                    if r.url() == "/pop" {
                        "popup"
                    } else if cookie {
                        "known"
                    } else {
                        "new"
                    }
                );
                let h = |k: &str, v: &str| tiny_http::Header::from_bytes(k, v).unwrap();
                let _ = r.respond(
                    tiny_http::Response::from_string(body)
                        .with_header(h("Content-Type", "text/html"))
                        .with_header(h("Set-Cookie", "a=1; Max-Age=9999")),
                );
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let b = Browsers::new(dir.path());
        let until = |title: &str| {
            let (start, mut seq, mut image) = (Instant::now(), 0, false);
            loop {
                let f = b.frame("t", seq).unwrap();
                seq = f.seq;
                image |= f.image.is_some();
                if f.title == title && image {
                    return f;
                }
                assert!(
                    start.elapsed().as_secs() < 20,
                    "waiting for {title}: {} {}",
                    f.url,
                    f.title
                );
            }
        };
        b.open("t", &address, DEFAULT_PROFILE, (800, 600)).unwrap();
        let f = until("new");
        assert_eq!((f.width, f.height), (800, 600));
        b.record("t", true).unwrap();
        let click = |x: f64, y: f64| {
            let at = |action: &str| Input::Mouse {
                action: action.into(),
                x,
                y,
                button: "left".into(),
                buttons: 1,
                clicks: 1,
                modifiers: 0,
            };
            b.input("t", vec![at("mousePressed"), at("mouseReleased")])
                .unwrap();
        };
        click(20.0, 20.0);
        b.input(
            "t",
            vec![Input::Text {
                text: "olá".into()
            }],
        )
        .unwrap();
        until("olá");
        assert_eq!(b.pick("t", 20.0, 20.0).unwrap().selector, "#i");
        let shot = b.screenshot("t", dir.path()).unwrap();
        assert!(std::fs::read(shot).unwrap().starts_with(b"\x89PNG"));
        std::thread::sleep(Duration::from_secs(1));
        let video = b.record("t", false).unwrap().unwrap();
        let video = std::fs::read(video).unwrap();
        assert!(video.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) && video.len() > 1000);
        // A window the page opens takes its place until it closes.
        click(20.0, 120.0);
        until("popup");
        b.act("t", "back").unwrap();
        until("olá");
        // Cookies are written after a moment; a clean exit waits for them.
        b.close("t");
        b.open("t", &address, DEFAULT_PROFILE, (800, 600)).unwrap();
        until("known");
        b.open("t", &address, "other", (800, 600)).unwrap();
        until("new");
        b.forget("other").unwrap();
        assert_eq!(b.profiles().profiles, ["default"]);
        b.quit();
    }
}
