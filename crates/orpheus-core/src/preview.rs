//! Local loopback preview proxy, DOM bridge injection, and headless screenshot capture.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Response, Server, StatusCode};

use crate::now_ms;
use crate::platform;

const BRIDGE_MARKER: &str = "data-orpheus-preview-bridge";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PreviewElement {
    pub selector: String,
    pub tag: String,
    pub text: String,
    pub html: String,
    pub rect: Option<[f64; 4]>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PreviewSnapshot {
    pub url: String,
    pub title: String,
    pub text: String,
    pub elements: Vec<PreviewElement>,
    pub console_errors: Vec<String>,
    pub captured_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewCommand {
    pub id: String,
    pub kind: String,
    pub selector: Option<String>,
    pub value: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PreviewState {
    pub target_url: Option<String>,
    pub proxy_url: Option<String>,
    pub selected: Option<PreviewElement>,
    pub snapshot: Option<PreviewSnapshot>,
}

/// Validates that `raw` is an HTTP URL targeting `127.0.0.1` or `localhost`.
pub fn validate_local_url(raw: &str) -> Result<(String, u16, String)> {
    let trimmed = raw.trim();
    ensure!(!trimmed.is_empty(), "Enter a local preview URL");
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let rest = with_scheme
        .strip_prefix("http://")
        .ok_or_else(|| anyhow::anyhow!("Local preview proxy supports http:// loopback URLs"))?;
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().context("Invalid port in preview URL")?),
        None => (authority, 80),
    };
    ensure!(
        host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1",
        "Only localhost / 127.0.0.1 preview targets are allowed"
    );
    Ok((host.to_string(), port, path.to_string()))
}

const BRIDGE_SCRIPT: &str = r##"<script data-orpheus-preview-bridge>
(() => {
  if (window.__orpheusPreviewInstalled) return;
  window.__orpheusPreviewInstalled = true;
  let inspecting = false;
  let box = null;
  const errors = [];
  let session;
  const report = (type, data) => {
    if (session != null) window.parent.postMessage({ type: "orpheus-preview-" + type, session,
      path: location.pathname + location.search + location.hash, ...data }, "*");
  };
  let page = location.href;
  const checkLocation = () => {
    if (page === location.href) return;
    page = location.href;
    inspecting = false;
    if (box) box.style.display = "none";
    errors.length = 0;
    report("page");
  };
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function(...args) {
      const result = original.apply(this, args);
      checkLocation();
      return result;
    };
  }
  window.addEventListener("hashchange", checkLocation);
  window.addEventListener("popstate", checkLocation);
  window.addEventListener("error", (e) => errors.push(String(e.message || "Script error")));
  window.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason || "Unhandled rejection")));

  const cssPath = (el) => {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.classList && cur.classList.length) {
        part += "." + Array.from(cur.classList).slice(0, 2).map((c) => CSS.escape(c)).join(".");
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  };

  const describe = (el) => {
    const r = el.getBoundingClientRect();
    return {
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.textContent || "").trim().slice(0, 160),
      html: (el.outerHTML || "").slice(0, 500),
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
    };
  };

  const ensureBox = () => {
    if (box) return box;
    box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed", pointerEvents: "none", zIndex: "2147483647",
      border: "2px solid #f59e0b", background: "rgba(245, 158, 11, 0.14)",
      borderRadius: "4px", display: "none",
    });
    document.documentElement.appendChild(box);
    return box;
  };

  const snapshot = () => ({
    url: location.href,
    title: document.title || "",
    text: (document.body?.innerText || "").trim().slice(0, 4000),
    elements: Array.from(document.querySelectorAll("a,button,input,textarea,select,[role=button]"))
      .slice(0, 60)
      .map(describe),
    console_errors: errors.slice(-20),
    captured_at: Date.now(),
  });

  document.addEventListener("mousemove", (e) => {
    if (!inspecting) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === box) return;
    const r = el.getBoundingClientRect();
    const b = ensureBox();
    Object.assign(b.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  }, true);

  document.addEventListener("click", (e) => {
    if (!inspecting) return;
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    inspecting = false;
    if (box) box.style.display = "none";
    if (el) report("element", { element: describe(el) });
  }, true);

  window.addEventListener("message", (e) => {
    const msg = e.data;
    if (e.source !== window.parent || !msg || msg.type !== "orpheus-preview-cmd") return;
    if (msg.kind === "connect") {
      session = msg.session;
      report("page");
      return;
    }
    if (msg.session !== session) return;
    if (msg.kind === "inspect") {
      inspecting = !!msg.enabled;
      if (!inspecting && box) box.style.display = "none";
    } else if (msg.kind === "snapshot") {
      report("snapshot", { snapshot: snapshot(), request: msg.request });
    } else if (msg.kind === "click" && msg.selector) {
      const el = document.querySelector(msg.selector);
      if (el) { el.click(); report("snapshot", { snapshot: snapshot(), request: msg.request }); }
    } else if (msg.kind === "fill" && msg.selector) {
      const el = document.querySelector(msg.selector);
      if (el && "value" in el) {
        el.value = String(msg.value ?? "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  });
})();
</script>"##;

pub fn inject_bridge(html: &str) -> String {
    if html.contains(BRIDGE_MARKER) {
        return html.to_string();
    }
    if let Some(idx) = html.rfind("</body>") {
        let mut out = String::with_capacity(html.len() + BRIDGE_SCRIPT.len());
        out.push_str(&html[..idx]);
        out.push_str(BRIDGE_SCRIPT);
        out.push_str(&html[idx..]);
        out
    } else {
        format!("{html}{BRIDGE_SCRIPT}")
    }
}

pub(crate) struct PreviewProxy {
    pub proxy_url: String,
    target: Arc<Mutex<Option<(String, u16)>>>,
}

impl PreviewProxy {
    pub fn start() -> Result<Self> {
        let server =
            Server::http("127.0.0.1:0").map_err(|e| anyhow::anyhow!("preview proxy: {e}"))?;
        let addr = server
            .server_addr()
            .to_ip()
            .context("preview proxy has no IP")?;
        let proxy_url = format!("http://{addr}");
        let target: Arc<Mutex<Option<(String, u16)>>> = Arc::new(Mutex::new(None));
        let shared = target.clone();
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                let current = shared.lock().unwrap().clone();
                std::thread::spawn(move || forward(req, current));
            }
        });
        Ok(PreviewProxy { proxy_url, target })
    }

    pub fn set_target(&self, raw_url: &str) -> Result<String> {
        let (host, port, path) = validate_local_url(raw_url)?;
        *self.target.lock().unwrap() = Some((host, port));
        Ok(format!("{}{}", self.proxy_url, path))
    }
}

fn forward(mut req: tiny_http::Request, current: Option<(String, u16)>) {
    let Some((host, port)) = current else {
        let _ = req.respond(Response::from_string("Preview target not set").with_status_code(400));
        return;
    };
    let mut body = Vec::new();
    let _ = req.as_reader().take(2 * 1024 * 1024).read_to_end(&mut body);
    let method = match req.method() {
        Method::Get => "GET",
        Method::Post => "POST",
        Method::Put => "PUT",
        Method::Delete => "DELETE",
        Method::Patch => "PATCH",
        Method::Head => "HEAD",
        Method::Options => "OPTIONS",
        _ => "GET",
    };
    let url = req.url().to_string();
    let mut wire = format!(
        "{method} {url} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\nAccept-Encoding: identity\r\n"
    );
    for h in req.headers() {
        let name = h.field.as_str().as_str();
        if matches!(
            name.to_ascii_lowercase().as_str(),
            "host" | "connection" | "accept-encoding" | "content-length"
        ) {
            continue;
        }
        wire.push_str(&format!("{name}: {}\r\n", h.value.as_str()));
    }
    if !body.is_empty() {
        wire.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    wire.push_str("\r\n");

    let Ok(mut stream) = TcpStream::connect((host.as_str(), port)) else {
        let _ = req.respond(
            Response::from_string("Dev server is not reachable on this port").with_status_code(502),
        );
        return;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    if stream.write_all(wire.as_bytes()).is_err() || stream.write_all(&body).is_err() {
        let _ = req.respond(Response::from_string("Proxy write failed").with_status_code(502));
        return;
    }

    let mut raw = Vec::new();
    let _ = stream.take(16 * 1024 * 1024).read_to_end(&mut raw);
    let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        let _ =
            req.respond(Response::from_string("Invalid upstream response").with_status_code(502));
        return;
    };
    let head = String::from_utf8_lossy(&raw[..split]);
    let mut lines = head.split("\r\n");
    let status_code = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(200);
    let mut is_html = false;
    let mut resp_headers = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if kl == "content-type" && val.to_ascii_lowercase().contains("text/html") {
                is_html = true;
            }
            if matches!(
                kl.as_str(),
                "transfer-encoding"
                    | "content-length"
                    | "content-security-policy"
                    | "x-frame-options"
            ) {
                continue;
            }
            if let Ok(header) = Header::from_bytes(k.trim().as_bytes(), val.as_bytes()) {
                resp_headers.push(header);
            }
        }
    }
    let payload = &raw[split + 4..];
    let final_body = if is_html {
        inject_bridge(&String::from_utf8_lossy(payload)).into_bytes()
    } else {
        payload.to_vec()
    };
    let mut response = Response::from_data(final_body).with_status_code(StatusCode(status_code));
    for h in resp_headers {
        response.add_header(h);
    }
    let _ = req.respond(response);
}

fn window_size(width: u32, height: u32) -> Result<String> {
    ensure!(
        (1..=8192).contains(&width) && (1..=8192).contains(&height),
        "Invalid preview dimensions"
    );
    Ok(format!("--window-size={width},{height}"))
}

/// Attempts to capture a PNG screenshot of `url` into `out_dir` using an installed headless Chromium binary.
pub fn capture_screenshot(
    url: &str,
    out_dir: &Path,
    width: u32,
    height: u32,
) -> Result<Option<PathBuf>> {
    validate_local_url(url)?;
    let size = window_size(width, height)?;
    let browser = ["google-chrome", "chromium", "chromium-browser"]
        .into_iter()
        .find_map(platform::resolve_program);
    let Some(browser) = browser else {
        return Ok(None);
    };
    std::fs::create_dir_all(out_dir)?;
    let dest = out_dir.join(format!("preview-{}.png", now_ms()));
    let arg_shot = format!("--screenshot={}", dest.display());
    let status = platform::command(&browser)
        .args(["--headless=new", "--disable-gpu", &size, &arg_shot, url])
        .status()
        .context("running headless browser screenshot")?;
    if status.success() && dest.exists() {
        Ok(Some(dest))
    } else {
        bail!("Browser exited without writing a screenshot")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_window_size_uses_the_embedded_viewport() {
        assert_eq!(window_size(390, 612).unwrap(), "--window-size=390,612");
        assert!(window_size(0, 612).is_err());
        assert!(window_size(390, 8193).is_err());
    }

    #[test]
    fn validates_only_loopback_urls() {
        assert!(validate_local_url("http://127.0.0.1:5173/app").is_ok());
        assert!(validate_local_url("localhost:3000").is_ok());
        assert!(validate_local_url("https://example.com").is_err());
        assert!(validate_local_url("http://169.254.169.254/latest").is_err());
    }

    #[test]
    fn preview_proxy_injects_bridge_into_html_and_passes_through_assets() {
        let upstream = Server::http("127.0.0.1:0").unwrap();
        let up_addr = upstream.server_addr().to_ip().unwrap();
        std::thread::spawn(move || {
            for req in upstream.incoming_requests().take(2) {
                if req.url() == "/app.js" {
                    let h = Header::from_bytes("Content-Type", "application/javascript").unwrap();
                    let _ = req.respond(Response::from_string("console.log(1);").with_header(h));
                } else {
                    let h = Header::from_bytes("Content-Type", "text/html").unwrap();
                    let _ = req.respond(
                        Response::from_string("<html><body><h1>Hi</h1></body></html>")
                            .with_header(h),
                    );
                }
            }
        });

        let proxy = PreviewProxy::start().unwrap();
        let proxied_html = proxy
            .set_target(&format!("http://{up_addr}/index.html"))
            .unwrap();
        let addr = proxied_html
            .strip_prefix("http://")
            .unwrap()
            .split('/')
            .next()
            .unwrap();

        let mut stream = TcpStream::connect(addr).unwrap();
        stream
            .write_all(b"GET /index.html HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        assert!(resp.contains("data-orpheus-preview-bridge"));
        assert!(resp.contains("<h1>Hi</h1>"));

        let mut js_stream = TcpStream::connect(addr).unwrap();
        js_stream
            .write_all(b"GET /app.js HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .unwrap();
        let mut js_resp = String::new();
        js_stream.read_to_string(&mut js_resp).unwrap();
        assert!(js_resp.contains("console.log(1);"));
        assert!(!js_resp.contains("data-orpheus-preview-bridge"));
    }
}
