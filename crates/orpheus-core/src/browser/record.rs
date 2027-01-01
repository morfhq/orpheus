//! Turns the pictures of a page into a video, with the browser's own encoder:
//! nothing else has to be installed.
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine;
use serde_json::json;

use super::cdp::Chrome;
use super::{evaluation, thrown};

const LIMIT: Duration = Duration::from_secs(10 * 60);
/// A still page is drawn again this often, so the video keeps its length.
const STILL: Duration = Duration::from_millis(500);

const SCRIPT: &str = r#"(w, h) => {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
  const parts = [];
  const recorder = new MediaRecorder(stream, { mimeType: "video/webm", videoBitsPerSecond: 2500000 });
  recorder.ondataavailable = (e) => parts.push(e.data);
  recorder.start(1000);
  let video;
  window.draw = async (data) => {
    if (data) { const i = new Image(); i.src = "data:image/jpeg;base64," + data; await i.decode(); ctx.drawImage(i, 0, 0, w, h); }
    track.requestFrame();
  };
  window.finish = () => new Promise((done) => { recorder.onstop = () => { video = new Blob(parts); done(video.size); }; recorder.stop(); });
  window.part = (at, size) => new Promise((done, fail) => {
    const r = new FileReader(); r.onerror = fail; r.onload = () => done(r.result.split(",")[1] ?? ""); r.readAsDataURL(video.slice(at, at + size));
  });
}"#;

pub struct Recording {
    frames: mpsc::SyncSender<Arc<String>>,
    worker: JoinHandle<Result<Studio>>,
}

/// The hidden page that encodes.
struct Studio {
    chrome: Arc<Chrome>,
    target: String,
    session: String,
}

impl Studio {
    fn open(chrome: Arc<Chrome>, size: (u32, u32)) -> Result<Studio> {
        // A tab in the background doesn't draw, so it gets a window.
        let created = chrome.call(
            "",
            "Target.createTarget",
            json!({ "url": "about:blank", "newWindow": true }),
        )?;
        let target = created["targetId"]
            .as_str()
            .context("no recording page")?
            .to_string();
        let attached = chrome.call(
            "",
            "Target.attachToTarget",
            json!({ "targetId": target, "flatten": true }),
        )?;
        let session = attached["sessionId"]
            .as_str()
            .context("no recording session")?
            .to_string();
        let studio = Studio {
            chrome,
            target,
            session,
        };
        studio.run(&format!("({SCRIPT})({},{})", size.0, size.1))?;
        Ok(studio)
    }

    fn run(&self, script: &str) -> Result<serde_json::Value> {
        let mut reply = self
            .chrome
            .call(&self.session, "Runtime.evaluate", evaluation(script))?;
        if let Some(e) = thrown(&reply) {
            bail!("recording: {e}");
        }
        Ok(reply["result"]["value"].take())
    }

    fn save(&self, path: &Path) -> Result<()> {
        const PART: u64 = 3 * 1024 * 1024;
        let size = self.run("finish()")?.as_u64().context("no video")?;
        let mut file = std::fs::File::create(path)?;
        for at in (0..size).step_by(PART as usize) {
            let part = self.run(&format!("part({at},{PART})"))?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(part.as_str().unwrap_or_default())?;
            file.write_all(&bytes)?;
        }
        Ok(())
    }
}

impl Drop for Studio {
    fn drop(&mut self) {
        let target = json!({ "targetId": self.target });
        let _ = self.chrome.send("", "Target.closeTarget", target);
    }
}

impl Recording {
    pub fn start(
        chrome: Arc<Chrome>,
        size: (u32, u32),
        first: Option<Arc<String>>,
    ) -> Result<Recording> {
        let studio = Studio::open(chrome, size)?;
        // Short: when the encoder is behind, pictures are skipped.
        let (frames, next) = mpsc::sync_channel::<Arc<String>>(2);
        let worker = std::thread::spawn(move || {
            let start = Instant::now();
            let mut picture = first;
            loop {
                if start.elapsed() < LIMIT {
                    let data = picture.take().map(|p| json!(*p).to_string());
                    studio.run(&format!("draw({})", data.unwrap_or_default()))?;
                }
                picture = match next.recv_timeout(STILL) {
                    Ok(p) => Some(p),
                    Err(mpsc::RecvTimeoutError::Timeout) => None,
                    Err(_) => return Ok(studio),
                };
            }
        });
        Ok(Recording { frames, worker })
    }

    pub fn add(&self, picture: &Arc<String>) {
        let _ = self.frames.try_send(picture.clone());
    }

    pub fn finish(self, path: &Path) -> Result<()> {
        drop(self.frames);
        let studio = self
            .worker
            .join()
            .map_err(|_| anyhow!("the recording failed"))??;
        studio.save(path)
    }
}
