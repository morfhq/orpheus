//! One page as the user sees it, with the windows it opens on top.
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use base64::Engine;
use serde_json::{Value, json};

use super::cdp::{Chrome, WHOLE};
use super::record::Recording;
use super::{Frame, Input, evaluation, thrown};

const QUALITY: u32 = 72;
const IDLE: Duration = Duration::from_secs(10 * 60);

/// A tab of the browser: the page, or a window it opened.
#[derive(Clone)]
struct Tab {
    target: String,
    session: String,
}

#[derive(Default)]
struct Shown {
    frame: Frame,
    image: Option<Arc<String>>,
    /// Of the picture, to send it only once.
    image_seq: u64,
    tabs: Vec<Tab>,
    size: (u32, u32),
    recording: Option<Recording>,
}

pub struct Page {
    pub profile: String,
    /// Under which it hears about the tabs of the browser.
    key: String,
    chrome: Arc<Chrome>,
    shown: Mutex<Shown>,
    changed: Condvar,
    /// When the address and title were last asked for.
    asked: Mutex<Option<Instant>>,
}

impl Page {
    pub fn open(chrome: Arc<Chrome>, profile: &str, size: (u32, u32)) -> Result<Arc<Page>> {
        let page = Arc::new(Page {
            profile: profile.into(),
            key: format!("{WHOLE}{}", uuid::Uuid::new_v4()),
            chrome: chrome.clone(),
            shown: Mutex::new(Shown {
                size: sane(size),
                ..Default::default()
            }),
            changed: Condvar::new(),
            asked: Mutex::default(),
        });
        page.listen(&page.key);
        let created = chrome.call(
            "",
            "Target.createTarget",
            json!({ "url": "about:blank", "newWindow": true }),
        )?;
        let target = created["targetId"].as_str().context("no page")?;
        page.attach(target)?;
        Ok(page)
    }

    fn listen(self: &Arc<Self>, key: &str) {
        let (weak, id) = (Arc::downgrade(self), key.to_string());
        self.chrome.listen(
            key,
            Box::new(move |method, params| {
                if let Some(page) = weak.upgrade() {
                    page.event(&id, method, params);
                }
            }),
        );
    }

    /// Shows a tab from now on.
    fn attach(self: &Arc<Self>, target: &str) -> Result<()> {
        let attached = self.chrome.call(
            "",
            "Target.attachToTarget",
            json!({ "targetId": target, "flatten": true }),
        )?;
        let session = attached["sessionId"].as_str().context("no session")?;
        self.listen(session);
        self.chrome.call(session, "Page.enable", json!({}))?;
        self.shown.lock().unwrap().tabs.push(Tab {
            target: target.into(),
            session: session.into(),
        });
        self.start_cast(session)
    }

    fn start_cast(&self, session: &str) -> Result<()> {
        let (width, height) = self.shown.lock().unwrap().size;
        let metrics =
            json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false });
        self.chrome
            .call(session, "Emulation.setDeviceMetricsOverride", metrics)?;
        let cast =
            json!({ "format": "jpeg", "quality": QUALITY, "maxWidth": width, "maxHeight": height });
        self.chrome.call(session, "Page.startScreencast", cast)?;
        Ok(())
    }

    fn current(&self) -> Result<Tab> {
        let shown = self.shown.lock().unwrap();
        shown.tabs.last().cloned().context("the page is closed")
    }

    fn call(&self, method: &str, params: Value) -> Result<Value> {
        self.chrome.call(&self.current()?.session, method, params)
    }

    fn change(&self, change: impl FnOnce(&mut Shown)) {
        let mut shown = self.shown.lock().unwrap();
        change(&mut shown);
        shown.frame.seq += 1;
        self.changed.notify_all();
    }

    /// On the thread that reads from the browser, so nothing here waits for it.
    fn event(self: &Arc<Self>, session: &str, method: &str, params: &Value) {
        if method == "Orpheus.closed" {
            return self.change(|s| s.frame.closed = true);
        }
        let on_top = |s: &Shown| s.tabs.last().is_some_and(|t| t.session == session);
        match method {
            "Page.screencastFrame" => {
                let ack = json!({ "sessionId": params["sessionId"] });
                let _ = self.chrome.send(session, "Page.screencastFrameAck", ack);
                let Some(data) = params["data"].as_str() else {
                    return;
                };
                let image = Arc::new(data.to_string());
                self.change(|s| {
                    if !on_top(s) {
                        return;
                    }
                    if let Some(r) = &s.recording {
                        r.add(&image);
                    }
                    s.image = Some(image);
                    s.image_seq = s.frame.seq + 1;
                });
            }
            "Page.frameStartedLoading" | "Page.frameStoppedLoading" => {
                let loading = method == "Page.frameStartedLoading";
                self.change(|s| {
                    if on_top(s) {
                        s.frame.loading = loading;
                    }
                });
            }
            // A question of the page would stop it, and has no place in the picture.
            "Page.javascriptDialogOpening" => {
                let accept = params["type"] == "alert" || params["type"] == "beforeunload";
                let _ = self.chrome.send(
                    session,
                    "Page.handleJavaScriptDialog",
                    json!({ "accept": accept }),
                );
            }
            "Target.targetInfoChanged" | "Target.targetCreated" => {
                let info = &params["targetInfo"];
                let (id, opener) = (info["targetId"].as_str(), info["openerId"].as_str());
                let (Some(id), true) = (id, info["type"] == "page") else {
                    return;
                };
                let shown = self.shown.lock().unwrap();
                let known = shown.tabs.iter().any(|t| t.target == id);
                let ours = opener.is_some_and(|o| shown.tabs.iter().any(|t| t.target == o));
                let top = shown.tabs.last().is_some_and(|t| t.target == id);
                drop(shown);
                if top {
                    let text = |k: &str| info[k].as_str().unwrap_or_default().to_string();
                    self.change(|s| {
                        s.frame.url = text("url");
                        s.frame.title = text("title");
                    });
                } else if ours && !known && method == "Target.targetCreated" {
                    self.later(id.into(), |page, id| {
                        let _ = page.attach(&id);
                        page.refresh_address();
                    });
                }
            }
            "Target.targetDestroyed" => {
                let gone = params["targetId"].as_str().unwrap_or_default();
                let known = {
                    let shown = self.shown.lock().unwrap();
                    shown.tabs.iter().any(|t| t.target == gone)
                };
                if known {
                    self.later(gone.into(), |page, id| page.dropped(&id));
                }
            }
            _ => {}
        }
    }

    /// What has to wait for the browser, off the thread that reads from it.
    fn later(self: &Arc<Self>, id: String, work: fn(&Arc<Page>, String)) {
        let weak: Weak<Page> = Arc::downgrade(self);
        std::thread::spawn(move || {
            if let Some(page) = weak.upgrade() {
                work(&page, id);
            }
        });
    }

    /// A tab closed: what was under it shows again.
    fn dropped(self: &Arc<Self>, target: &str) {
        let (session, next) = {
            let mut shown = self.shown.lock().unwrap();
            let Some(at) = shown.tabs.iter().position(|t| t.target == target) else {
                return;
            };
            let tab = shown.tabs.remove(at);
            (tab.session, shown.tabs.last().cloned())
        };
        self.chrome.forget(&session);
        match next {
            Some(tab) => {
                let _ = self.start_cast(&tab.session);
                self.refresh_address();
            }
            None => self.change(|s| s.frame.closed = true),
        }
    }

    fn refresh_address(&self) {
        let Ok(tab) = self.current() else { return };
        let info = json!({ "targetId": tab.target });
        let Ok(reply) = self.chrome.call("", "Target.getTargetInfo", info) else {
            return;
        };
        let text = |k: &str| {
            let value = reply["targetInfo"][k].as_str();
            value.unwrap_or_default().to_string()
        };
        let (url, title) = (text("url"), text("title"));
        let same = {
            let shown = self.shown.lock().unwrap();
            shown.frame.url == url && shown.frame.title == title
        };
        if !same {
            self.change(|s| (s.frame.url, s.frame.title) = (url, title));
        }
    }

    pub fn forgotten(&self) -> bool {
        let asked = self.asked.lock().unwrap();
        asked.is_some_and(|at| at.elapsed() > IDLE)
            && self.shown.lock().unwrap().recording.is_none()
    }

    pub fn alive(&self) -> bool {
        self.chrome.alive() && !self.shown.lock().unwrap().frame.closed
    }

    pub fn frame(&self, after: u64, wait: Duration) -> Frame {
        // The browser doesn't tell about a title that a script changes.
        let stale = {
            let mut asked = self.asked.lock().unwrap();
            let stale = asked.is_none_or(|at| at.elapsed() > Duration::from_millis(700));
            if stale {
                *asked = Some(Instant::now());
            }
            stale
        };
        if stale {
            self.refresh_address();
        }
        let until = Instant::now() + wait;
        let mut shown = self.shown.lock().unwrap();
        // A page that was opened again counts from the start.
        let after = if after > shown.frame.seq { 0 } else { after };
        while shown.frame.seq == after && !shown.frame.closed {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            shown = self.changed.wait_timeout(shown, left).unwrap().0;
        }
        let mut frame = shown.frame.clone();
        (frame.width, frame.height) = shown.size;
        frame.recording = shown.recording.is_some();
        if shown.image_seq > after {
            frame.image = shown.image.as_deref().cloned();
        }
        frame
    }

    pub fn go(&self, url: &str) -> Result<()> {
        let reply = self.call("Page.navigate", json!({ "url": url }))?;
        match reply["errorText"].as_str() {
            // The user went elsewhere before it loaded.
            Some(e) if e != "net::ERR_ABORTED" => bail!("could not open {url}: {e}"),
            _ => Ok(()),
        }
    }

    pub fn act(&self, action: &str) -> Result<()> {
        match action {
            "reload" => self.call("Page.reload", json!({}))?,
            "stop" => self.call("Page.stopLoading", json!({}))?,
            "back" | "forward" => {
                let history = self.call("Page.getNavigationHistory", json!({}))?;
                let at = history["currentIndex"].as_i64().unwrap_or(0);
                let to = if action == "back" { at - 1 } else { at + 1 };
                let entry = usize::try_from(to)
                    .ok()
                    .and_then(|i| history["entries"].get(i))
                    .and_then(|e| e["id"].as_i64());
                match entry {
                    Some(id) => {
                        self.call("Page.navigateToHistoryEntry", json!({ "entryId": id }))?
                    }
                    // Nothing before it: a window the page opened closes instead.
                    None if action == "back" && self.shown.lock().unwrap().tabs.len() > 1 => {
                        let target = json!({ "targetId": self.current()?.target });
                        self.chrome.call("", "Target.closeTarget", target)?
                    }
                    None => Value::Null,
                }
            }
            other => bail!("unknown action: {other}"),
        };
        Ok(())
    }

    pub fn resize(&self, size: (u32, u32)) -> Result<()> {
        let size = sane(size);
        {
            let mut shown = self.shown.lock().unwrap();
            if shown.size == size {
                return Ok(());
            }
            shown.size = size;
        }
        self.start_cast(&self.current()?.session)
    }

    pub fn input(&self, event: Input) -> Result<()> {
        let (method, params) = match event {
            Input::Mouse {
                action,
                x,
                y,
                button,
                buttons,
                clicks,
                modifiers,
            } => (
                "Input.dispatchMouseEvent",
                json!({ "type": action, "x": x, "y": y, "button": button, "buttons": buttons, "clickCount": clicks, "modifiers": modifiers }),
            ),
            Input::Wheel { x, y, dx, dy } => (
                "Input.dispatchMouseEvent",
                json!({ "type": "mouseWheel", "x": x, "y": y, "deltaX": dx, "deltaY": dy }),
            ),
            Input::Key {
                down,
                key,
                code,
                key_code,
                text,
                modifiers,
            } => {
                let kind = match (down, &text) {
                    (true, Some(_)) => "keyDown",
                    (true, None) => "rawKeyDown",
                    _ => "keyUp",
                };
                let mut params = json!({ "type": kind, "key": key, "code": code, "windowsVirtualKeyCode": key_code, "modifiers": modifiers });
                if let Some(text) = text.filter(|_| down) {
                    params["text"] = json!(text);
                }
                ("Input.dispatchKeyEvent", params)
            }
            Input::Text { text } => ("Input.insertText", json!({ "text": text })),
        };
        // The order is kept and the answer says nothing useful.
        self.chrome.send(&self.current()?.session, method, params)
    }

    pub fn evaluate(&self, script: &str) -> Result<Value> {
        let mut reply = self.call("Runtime.evaluate", evaluation(script))?;
        if let Some(e) = thrown(&reply) {
            bail!("{e}");
        }
        Ok(reply["result"]["value"].take())
    }

    pub fn screenshot(&self) -> Result<Vec<u8>> {
        let reply = self.call("Page.captureScreenshot", json!({ "format": "png" }))?;
        let data = reply["data"].as_str().context("no picture")?;
        Ok(base64::engine::general_purpose::STANDARD.decode(data)?)
    }

    pub fn record(&self) -> Result<()> {
        let (size, image) = {
            let shown = self.shown.lock().unwrap();
            ensure!(shown.recording.is_none(), "already recording");
            (shown.size, shown.image.clone())
        };
        let recording = Recording::start(self.chrome.clone(), size, image)?;
        self.change(|s| s.recording = Some(recording));
        Ok(())
    }

    pub fn end_recording(&self, path: &Path) -> Result<()> {
        let recording = self.shown.lock().unwrap().recording.take();
        self.change(|_| {});
        recording.context("nothing is being recorded")?.finish(path)
    }

    pub fn close(&self) {
        self.chrome.forget(&self.key);
        let tabs = std::mem::take(&mut self.shown.lock().unwrap().tabs);
        for tab in tabs {
            self.chrome.forget(&tab.session);
            let target = json!({ "targetId": tab.target });
            let _ = self.chrome.send("", "Target.closeTarget", target);
        }
        self.change(|s| s.frame.closed = true);
    }
}

fn sane((width, height): (u32, u32)) -> (u32, u32) {
    // Even, as video encoders want.
    (width.clamp(200, 2560) & !1, height.clamp(200, 1600) & !1)
}
