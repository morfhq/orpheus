//! Orpheus in a browser: the phone client and the links given to guests.
//!
//! What a browser can ask for is listed here by name. Terminals, settings,
//! secrets, saved logins and other machines are not on the list for anyone.

use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::hub::Hub;
use crate::settings::WebConfig;

/// The files of the client: their bytes by path.
pub type Files = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

const MAX_BODY: u64 = 1024 * 1024;
const MAX_IMAGE: u64 = 15 * 1024 * 1024;
/// A browser waits this long for something to happen.
const WAIT: Duration = Duration::from_secs(25);
const MAX_REQUESTS: usize = 128;
/// For opening the link on the phone.
pub const CODE_LIFE_MS: u64 = 10 * 60 * 1000;

/// What the owner's own phone can do, besides what a guest can.
const OWNER: [&str; 17] = [
    "list_agents",
    "list_projects",
    "list_models",
    "list_branches",
    "check_tools",
    "create_agent",
    "resume_agent",
    "kill_agent",
    "archive_agent",
    "answer",
    "pause",
    "instruct",
    "outbox",
    "continue_setup",
    "chat",
    "diff_patch",
    "mark_seen",
];

/// Somebody let in through a browser.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Visitor {
    pub id: String,
    pub label: String,
    /// The only task a guest sees; the owner's devices see them all.
    pub task: Option<String>,
    /// A guest who can also write to the agent.
    pub writes: bool,
    pub created: u64,
    pub expires: Option<u64>,
    pub last_seen: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Link {
    /// Only what comes after `#` is secret, and browsers never send that part.
    pub url: String,
    pub expires: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Status {
    pub address: String,
    /// Why it isn't being served, when it should be.
    pub error: Option<String>,
    pub visitors: Vec<Visitor>,
}

/// What changed, for browsers that wait to hear about it.
#[derive(Default)]
pub struct Changes {
    log: Mutex<(u64, Vec<(u64, String)>)>,
    more: Condvar,
}

impl Changes {
    const KEPT: usize = 256;

    /// Something about a task changed, or about all of them when empty.
    pub fn note(&self, task: &str) {
        let mut log = self.log.lock().unwrap();
        log.0 += 1;
        let seq = log.0;
        log.1.retain(|(_, t)| t != task);
        log.1.push((seq, task.into()));
        if log.1.len() > Self::KEPT {
            log.1.remove(0);
        }
        self.more.notify_all();
    }

    fn after(&self, seq: u64, only: Option<&str>) -> (u64, Vec<String>) {
        let until = Instant::now() + WAIT;
        let mut log = self.log.lock().unwrap();
        loop {
            // After a restart the count starts over.
            let seq = if seq > log.0 { 0 } else { seq };
            let new: Vec<String> = log
                .1
                .iter()
                .filter(|(s, t)| *s > seq && only.is_none_or(|o| o == t))
                .map(|(_, t)| t.clone())
                .collect();
            let left = until.saturating_duration_since(Instant::now());
            if !new.is_empty() || left.is_zero() {
                return (log.0, new);
            }
            log = self.more.wait_timeout(log, left).unwrap().0;
        }
    }
}

/// The address of this machine on its network.
fn own_address() -> Option<IpAddr> {
    // Nothing is sent: this only asks the system which way it would go.
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect(("192.0.2.1", 9)).ok()?;
    socket.local_addr().ok().map(|a| a.ip())
}

/// Where the links point to.
pub fn address(config: &WebConfig) -> String {
    let public = config.address.trim().trim_end_matches('/');
    if !public.is_empty() {
        return if public.contains("://") {
            public.into()
        } else {
            format!("https://{public}")
        };
    }
    let host = own_address()
        .filter(|_| config.network)
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    format!("http://{host}:{}", config.port)
}

/// Serves while the settings say so, and follows them when they change.
pub fn run(hub: &Arc<Hub>, files: Files, stopping: &dyn Fn() -> bool) {
    let mut open: Option<(WebConfig, Server)> = None;
    let mut failed: Option<WebConfig> = None;
    let busy = Arc::new(AtomicUsize::new(0));
    while !stopping() {
        let wanted = hub.settings().web;
        if !wanted.enabled {
            (open, failed) = (None, None);
            hub.web_error(None);
        } else if open.as_ref().is_none_or(|(c, _)| !c.same_place(&wanted))
            && failed.as_ref().is_none_or(|c| !c.same_place(&wanted))
        {
            open = None;
            let host = if wanted.network {
                Ipv4Addr::UNSPECIFIED
            } else {
                Ipv4Addr::LOCALHOST
            };
            match Server::http((host, wanted.port)) {
                Ok(server) => {
                    hub.web_error(None);
                    (open, failed) = (Some((wanted, server)), None);
                }
                Err(e) => {
                    hub.web_error(Some(format!("port {}: {e}", wanted.port)));
                    failed = Some(wanted);
                }
            }
        }
        let Some((_, server)) = &open else {
            std::thread::sleep(Duration::from_millis(500));
            continue;
        };
        let Ok(Some(request)) = server.recv_timeout(Duration::from_millis(500)) else {
            continue;
        };
        if busy.fetch_add(1, Ordering::SeqCst) >= MAX_REQUESTS {
            busy.fetch_sub(1, Ordering::SeqCst);
            let _ = request.respond(Response::empty(503));
            continue;
        }
        let (hub, files, busy) = (hub.clone(), files.clone(), busy.clone());
        std::thread::spawn(move || {
            answer(&hub, &files, request);
            busy.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("plain header")
}

fn kind_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "webmanifest" => "application/manifest+json",
        _ => "application/octet-stream",
    }
}

const POLICY: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; \
    font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

fn answer(hub: &Arc<Hub>, files: &Files, mut request: Request) {
    let path = request
        .url()
        .split(['?', '#'])
        .next()
        .unwrap_or("/")
        .to_string();
    let response = if *request.method() == Method::Get && !path.starts_with("/api/") {
        let file = if path == "/" { "/mobile.html" } else { &path };
        // Only the client itself: the desktop interface is of no use here.
        let known = file == "/mobile.html" || file.starts_with("/assets/");
        match files(file).filter(|_| known) {
            Some(bytes) => {
                let kept = if file.starts_with("/assets/") {
                    "public, max-age=31536000, immutable"
                } else {
                    "no-cache"
                };
                Response::from_data(bytes)
                    .with_header(header("Content-Type", kind_of(file)))
                    .with_header(header("Cache-Control", kept))
            }
            None => Response::from_data("not found").with_status_code(404),
        }
    } else {
        let (code, body) = match api(hub, &path, &mut request) {
            Ok(value) => (200, json!({ "result": value })),
            Err(Refusal(code, why)) => (code, json!({ "error": why })),
        };
        Response::from_data(body.to_string())
            .with_status_code(code)
            .with_header(header("Content-Type", "application/json"))
            .with_header(header("Cache-Control", "no-store"))
    };
    let response = response
        .with_header(header("Content-Security-Policy", POLICY))
        .with_header(header("X-Content-Type-Options", "nosniff"))
        .with_header(header("Referrer-Policy", "no-referrer"));
    let _ = request.respond(response);
}

struct Refusal(u16, String);

impl From<anyhow::Error> for Refusal {
    fn from(e: anyhow::Error) -> Self {
        Refusal(400, format!("{e:#}"))
    }
}

fn read(request: &mut Request, limit: u64) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    request.as_reader().take(limit + 1).read_to_end(&mut body)?;
    ensure!(body.len() as u64 <= limit, "too large");
    Ok(body)
}

fn api(hub: &Arc<Hub>, path: &str, request: &mut Request) -> Result<Value, Refusal> {
    // A page elsewhere can't add this header without being let to, so it can't
    // act for a visitor either.
    let token = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Authorization"))
        .and_then(|h| h.value.as_str().strip_prefix("Bearer "))
        .map(String::from)
        .ok_or(Refusal(401, "not signed in".into()))?;
    if *request.method() != Method::Post {
        return Err(Refusal(405, "only POST".into()));
    }
    if path == "/api/pair" {
        let body: Value = serde_json::from_slice(&read(request, MAX_BODY)?)
            .map_err(|e| Refusal(400, e.to_string()))?;
        let label = body["label"].as_str().unwrap_or("Phone");
        return hub
            .web_pair(&token, label)
            .map(|token| json!({ "token": token }))
            .ok_or(Refusal(401, "this link was used or has expired".into()));
    }
    let visitor = hub
        .visitor(&token)
        .ok_or(Refusal(401, "this access has ended".into()))?;
    if path == "/api/image" {
        if visitor.task.is_some() {
            return Err(Refusal(403, "not allowed".into()));
        }
        let bytes = read(request, MAX_IMAGE)?;
        return Ok(json!(hub.keep_image(&bytes)?));
    }
    let body: Value = serde_json::from_slice(&read(request, MAX_BODY)?)
        .map_err(|e| Refusal(400, e.to_string()))?;
    match path {
        "/api/me" => Ok(json!({
            "task": visitor.task,
            "writes": visitor.task.is_none() || visitor.writes,
            "device": hub.settings().reach.device_name,
            "theme": hub.settings().theme,
        })),
        "/api/changes" => {
            let after = body["after"].as_u64().unwrap_or(0);
            let (seq, tasks) = hub.changes().after(after, visitor.task.as_deref());
            Ok(json!({ "seq": seq, "tasks": tasks }))
        }
        "/api/rpc" => {
            let method = body["method"].as_str().unwrap_or_default();
            call(hub, &visitor, method, &body["params"])
        }
        _ => Err(Refusal(404, "not found".into())),
    }
}

fn call(hub: &Arc<Hub>, who: &Visitor, method: &str, params: &Value) -> Result<Value, Refusal> {
    let Some(task) = &who.task else {
        if !OWNER.contains(&method) {
            return Err(Refusal(403, "not available from a browser".into()));
        }
        return Ok(crate::rpc::dispatch(hub, method, params)?);
    };
    let refused = || Refusal(403, "not allowed".into());
    // Whatever task was asked for, a guest gets the one of the link.
    let mut own = json!({ "id": task });
    match method {
        "list_agents" => {
            let agent = hub.agent(task)?;
            Ok(json!([shown(&agent)]))
        }
        "chat" => {
            own["after"] = params["after"].clone();
            own["subagent"] = Value::Null;
            Ok(crate::rpc::dispatch(hub, method, &own)?)
        }
        "diff_patch" => Ok(crate::rpc::dispatch(hub, method, &own)?),
        "instruct" if who.writes => {
            let said = params["message"].as_str().unwrap_or_default();
            hub.guest_message(task, &who.label, said)?;
            Ok(Value::Null)
        }
        _ => Err(refused()),
    }
}

/// A task without the folders, sessions and costs of its owner.
fn shown(agent: &crate::Agent) -> Value {
    let all = serde_json::to_value(agent).unwrap_or_default();
    let mut seen = json!({ "cwd": "", "project": "", "question": null, "native": true });
    for key in [
        "id",
        "kind",
        "title",
        "state",
        "state_since",
        "created_at",
        "branch",
        "base_branch",
        "added",
        "removed",
        "model",
        "effort",
        "last_message",
        "goal",
        "subagents",
    ] {
        seen[key] = all[key].clone();
    }
    seen
}

/// What kind of image these bytes are, whatever they were called.
pub(crate) fn image_extension(bytes: &[u8]) -> Result<&'static str> {
    Ok(match bytes {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xff, 0xd8, 0xff, ..] => "jpeg",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => "webp",
        _ => bail!("only PNG, JPEG, GIF and WebP images"),
    })
}

pub(crate) fn hash(token: &str) -> String {
    crate::reach::sha256_hex(token.as_bytes())
}

pub(crate) fn secret() -> String {
    // Two of them: 244 random bits.
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// The client from a folder, when the program doesn't carry it.
pub fn files_in(dir: std::path::PathBuf) -> Files {
    Arc::new(move |path| {
        let plain = path
            .trim_start_matches('/')
            .split('/')
            .all(|p| !p.is_empty() && p != ".." && !p.contains(['\\', ':']));
        plain
            .then(|| std::fs::read(dir.join(path.trim_start_matches('/'))).ok())
            .flatten()
    })
}

/// Reads the reply of a request made by a test.
#[doc(hidden)]
pub fn post(port: u16, path: &str, token: &str, body: &Value) -> Result<(u16, Value)> {
    use std::io::Write;
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port))?;
    let body = body.to_string();
    write!(
        stream,
        "POST {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )?;
    let mut reply = String::new();
    stream.read_to_string(&mut reply)?;
    let code = reply
        .split(' ')
        .nth(1)
        .and_then(|c| c.parse().ok())
        .context("no status")?;
    let body = reply.split_once("\r\n\r\n").map_or("", |(_, b)| b);
    Ok((code, serde_json::from_str(body).unwrap_or_default()))
}
