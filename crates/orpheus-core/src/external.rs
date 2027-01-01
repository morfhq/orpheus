//! Claude Code sessions the user opened outside Orpheus, read from the files
//! Claude Code keeps about them.
//!
//! The format is not a public contract: what is missing or invalid is skipped.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent::AgentKind;
use crate::ai_info::Homes;
use crate::chat::{self, Head};
use crate::platform;

/// How long an ended session stays listed.
const RECENT_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const MAX_RECENT: usize = 50;

fn default_claude() -> AgentKind {
    AgentKind::Claude
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    /// Provider session id.
    pub id: String,
    #[serde(default = "default_claude")]
    pub kind: AgentKind,
    pub cwd: String,
    /// Empty when nothing was said yet.
    pub title: String,
    /// Its process still runs.
    pub open: bool,
    pub busy: bool,
    pub updated_at: u64,
}

/// What belongs to Orpheus and is not listed.
#[derive(Debug, Default)]
pub struct Own {
    pub ids: HashSet<String>,
    /// Processes of the agents: after `/clear` their session id is another.
    pub pids: HashSet<u32>,
}

/// One `sessions/<pid>.json` whose process is alive.
struct Running {
    pid: u32,
    id: String,
    value: Value,
}

pub struct Finder {
    /// Claude Code's configuration folder.
    home: PathBuf,
    codex_home: Option<PathBuf>,
    antigravity_home: Option<PathBuf>,
    /// The start of each transcript already read, with its length then.
    heads: HashMap<String, (u64, Head)>,
}

/// Where Claude Code keeps a conversation of a folder.
pub(crate) fn claude_transcript(home: &Path, cwd: &str, id: &str) -> Option<PathBuf> {
    let projects = home.join("projects");
    let file = format!("{id}.jsonl");
    let folder: String = cwd
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let usual = projects.join(folder).join(&file);
    if usual.is_file() {
        return Some(usual);
    }
    // The folder's name is lossy and long ones are cut.
    folders(&projects)
        .map(|dir| dir.join(&file))
        .find(|path| path.is_file())
}

/// Ids name files, so nothing that could leave a folder is one.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

impl Finder {
    pub fn new(home: PathBuf) -> Self {
        Finder {
            home,
            codex_home: None,
            antigravity_home: None,
            heads: HashMap::new(),
        }
    }

    pub fn from_homes(claude_home: PathBuf, homes: &Homes) -> Self {
        Finder {
            home: claude_home,
            codex_home: Some(homes.codex.clone()),
            antigravity_home: Some(homes.antigravity.clone()),
            heads: HashMap::new(),
        }
    }

    fn running(&self) -> Vec<Running> {
        let Ok(files) = fs::read_dir(self.home.join("sessions")) else {
            return Vec::new();
        };
        files
            .flatten()
            .map(|file| file.path())
            // Only these: the keys kept beside them are never opened.
            .filter(|path| path.extension().is_some_and(|e| e == "json"))
            .filter_map(|path| {
                let value: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
                let pid = u32::try_from(value["pid"].as_u64()?).ok()?;
                let id = value["sessionId"].as_str()?.to_string();
                let started = value["procStart"].as_str();
                (valid_id(&id) && platform::process_alive(pid, started)).then_some(Running {
                    pid,
                    id,
                    value,
                })
            })
            .collect()
    }

    /// Only Claude supplies an ownership record that we can check here.
    pub fn ownership(&self, kind: AgentKind, id: &str) -> Option<bool> {
        (kind == AgentKind::Claude).then(|| self.running().iter().any(|r| r.id == id))
    }

    /// The interactive sessions open outside Orpheus, the newest first.
    pub fn live(&mut self, own: &Own) -> Vec<Session> {
        let mut found: Vec<(u64, Session)> = Vec::new();
        for r in self.running() {
            let v = &r.value;
            let scripted = v["entrypoint"]
                .as_str()
                .is_some_and(|e| e.starts_with("sdk"));
            if v["kind"] != "interactive"
                || scripted
                || own.ids.contains(&r.id)
                || own.pids.contains(&r.pid)
            {
                continue;
            }
            let Some(cwd) = v["cwd"].as_str() else {
                continue;
            };
            let title = match v["name"].as_str().filter(|n| useful_name(n, cwd)) {
                Some(name) => name.to_string(),
                None => self
                    .transcript(cwd, &r.id)
                    .and_then(|path| self.head(&r.id, &path))
                    .map_or_else(String::new, |head| head.title),
            };
            let started = v["startedAt"].as_u64().unwrap_or_default();
            found.push((
                started,
                Session {
                    id: r.id,
                    kind: AgentKind::Claude,
                    cwd: cwd.to_string(),
                    title,
                    open: true,
                    busy: v["status"] == "busy",
                    updated_at: v["statusUpdatedAt"]
                        .as_u64()
                        .or(v["updatedAt"].as_u64())
                        .unwrap_or(started),
                },
            ));
        }
        // By start, so rows don't move when a state changes.
        found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
        let mut seen = HashSet::new();
        found
            .into_iter()
            .map(|(_, s)| s)
            .filter(|s| seen.insert(s.id.clone()))
            .collect()
    }

    /// The sessions that ended in the last week, the newest first. Those run in
    /// a folder under `ours` are Orpheus's.
    pub fn recent(&mut self, own: &Own, ours: &[PathBuf], now: u64) -> Vec<Session> {
        let open: HashSet<String> = self.running().into_iter().map(|r| r.id).collect();
        let mut files: Vec<(u64, String, PathBuf)> = Vec::new();
        for project in folders(&self.home.join("projects")) {
            // Subagents file theirs a folder further down.
            let Ok(entries) = fs::read_dir(project) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let Some(id) = session_of(&path) else {
                    continue;
                };
                if own.ids.contains(&id) || open.contains(&id) {
                    continue;
                }
                let changed = entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64);
                if now.saturating_sub(changed) <= RECENT_MS {
                    files.push((changed, id, path));
                }
            }
        }
        files.sort_by_key(|f| std::cmp::Reverse(f.0));
        let mut results: Vec<Session> = files
            .into_iter()
            .filter_map(|(changed, id, path)| {
                let head = self.head(&id, &path)?;
                let skip = head.scripted
                    || head.cwd.is_empty()
                    || head.title.is_empty()
                    || ours.iter().any(|dir| Path::new(&head.cwd).starts_with(dir));
                (!skip).then_some(Session {
                    id,
                    kind: AgentKind::Claude,
                    cwd: head.cwd,
                    title: head.title,
                    open: false,
                    busy: false,
                    updated_at: changed,
                })
            })
            .take(MAX_RECENT)
            .collect();

        if let Some(codex_home) = self.codex_home.clone() {
            results.extend(recent_codex(&codex_home, own, ours, now));
        }
        if let Some(ag_home) = self.antigravity_home.clone() {
            results.extend(recent_antigravity(&ag_home, own, ours, now));
        }
        results.sort_by_key(|s| std::cmp::Reverse(s.updated_at));
        results.truncate(MAX_RECENT);
        results
    }

    /// The transcript of a session, if it has one yet.
    pub fn transcript(&self, cwd: &str, id: &str) -> Option<PathBuf> {
        if !valid_id(id) {
            return None;
        }
        if let Some(found) = claude_transcript(&self.home, cwd, id) {
            return Some(found);
        }
        if let Some(codex) = &self.codex_home
            && let Some(found) = chat::codex_transcript(codex, id)
        {
            return Some(found);
        }
        if let Some(ag) = &self.antigravity_home {
            let candidate = ag
                .join("brain")
                .join(id)
                .join(".system_generated/logs/transcript.jsonl");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        None
    }

    /// Read once: again only while there is no message yet and the file grows.
    fn head(&mut self, id: &str, path: &Path) -> Option<Head> {
        if let Some((_, head)) = self.heads.get(id).filter(|(_, h)| !h.title.is_empty()) {
            return Some(head.clone());
        }
        let length = fs::metadata(path).ok()?.len().min(chat::HEAD_BYTES);
        if let Some((_, head)) = self.heads.get(id).filter(|(read, _)| *read == length) {
            return Some(head.clone());
        }
        let head = chat::head(path).ok()?;
        self.heads.insert(id.to_string(), (length, head.clone()));
        Some(head)
    }
}

fn folders(dir: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
}

/// The session a file in a project folder is the transcript of.
fn session_of(path: &Path) -> Option<String> {
    if path.extension()? != "jsonl" {
        return None;
    }
    let id = path.file_stem()?.to_str()?;
    (valid_id(id) && !id.starts_with("agent-")).then(|| id.to_string())
}

/// Not the placeholder made of the folder's name and a few hex digits.
fn useful_name(name: &str, cwd: &str) -> bool {
    let folder = Path::new(cwd)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    let placeholder = name
        .strip_prefix(folder)
        .and_then(|rest| rest.strip_prefix('-'))
        .is_some_and(|hex| !hex.is_empty() && hex.chars().all(|c| c.is_ascii_hexdigit()));
    !name.trim().is_empty() && !placeholder
}

fn recent_codex(codex_home: &Path, own: &Own, ours: &[PathBuf], now: u64) -> Vec<Session> {
    use std::io::{BufRead, BufReader};
    let mut stack = vec![codex_home.join("sessions")];
    let mut out = Vec::new();
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            if path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            let changed = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            if now.saturating_sub(changed) > RECENT_MS {
                continue;
            }
            let Ok(file) = fs::File::open(&path) else {
                continue;
            };
            let mut id = String::new();
            let mut cwd = String::new();
            let mut title = String::new();
            for line in BufReader::new(file).lines().take(80).map_while(Result::ok) {
                let Ok(v) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if v["type"] == "session_meta" {
                    if let Some(sid) = v["payload"]["id"].as_str() {
                        id = sid.to_string();
                    }
                    if let Some(c) = v["payload"]["cwd"].as_str() {
                        cwd = c.to_string();
                    }
                } else if v["type"] == "response_item"
                    && v["payload"]["type"] == "message"
                    && v["payload"]["role"] == "user"
                    && title.is_empty()
                    && let Some(arr) = v["payload"]["content"].as_array()
                {
                    let text: String = arr
                        .iter()
                        .filter(|b| b["type"] == "input_text")
                        .filter_map(|b| b["text"].as_str())
                        .collect::<Vec<_>>()
                        .join(" ");
                    let t = text.trim();
                    if !t.is_empty()
                        && !t.starts_with("<environment_context>")
                        && !t.starts_with("<permissions instructions>")
                    {
                        title = t.lines().next().unwrap_or(t).chars().take(80).collect();
                    }
                }
                if !id.is_empty() && !cwd.is_empty() && !title.is_empty() {
                    break;
                }
            }
            if !valid_id(&id)
                || own.ids.contains(&id)
                || cwd.is_empty()
                || title.is_empty()
                || ours.iter().any(|d| Path::new(&cwd).starts_with(d))
            {
                continue;
            }
            out.push(Session {
                id,
                kind: AgentKind::Codex,
                cwd,
                title,
                open: false,
                busy: false,
                updated_at: changed,
            });
        }
    }
    out
}

fn recent_antigravity(ag_home: &Path, own: &Own, ours: &[PathBuf], now: u64) -> Vec<Session> {
    use std::io::{BufRead, BufReader};
    let mut out = Vec::new();
    for dir in folders(&ag_home.join("brain")) {
        let Some(id) = dir.file_name().and_then(|n| n.to_str()).map(String::from) else {
            continue;
        };
        if !valid_id(&id) || own.ids.contains(&id) {
            continue;
        }
        let transcript = dir.join(".system_generated/logs/transcript.jsonl");
        let Ok(meta) = fs::metadata(&transcript) else {
            continue;
        };
        let changed = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);
        if now.saturating_sub(changed) > RECENT_MS {
            continue;
        }
        let Ok(file) = fs::File::open(&transcript) else {
            continue;
        };
        let mut cwd = String::new();
        let mut title = String::new();
        for line in BufReader::new(file).lines().take(40).map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v["type"] == "USER_INPUT" && title.is_empty() {
                let raw = v["content"].as_str().unwrap_or_default();
                let extracted = if let Some(s) = raw.find("<USER_REQUEST>") {
                    let rest = &raw[s + "<USER_REQUEST>".len()..];
                    rest.find("</USER_REQUEST>").map_or(rest, |e| &rest[..e])
                } else {
                    raw
                };
                title = extracted
                    .trim()
                    .lines()
                    .next()
                    .unwrap_or("")
                    .chars()
                    .take(80)
                    .collect();
            }
            if cwd.is_empty()
                && let Some(ws) = v["workspace"].as_str().or_else(|| v["cwd"].as_str())
            {
                cwd = ws.to_string();
            }
            if !title.is_empty() && !cwd.is_empty() {
                break;
            }
        }
        if title.is_empty() || cwd.is_empty() || ours.iter().any(|d| Path::new(&cwd).starts_with(d))
        {
            continue;
        }
        out.push(Session {
            id,
            kind: AgentKind::Antigravity,
            cwd,
            title,
            open: false,
            busy: false,
            updated_at: changed,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Home {
        dir: tempfile::TempDir,
    }

    impl Home {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir_all(dir.path().join("sessions")).unwrap();
            Home { dir }
        }

        fn finder(&self) -> Finder {
            Finder::new(self.dir.path().to_path_buf())
        }

        fn file(&self, name: &str, content: &str) {
            let path = self.dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }

        /// A session file of this test's process, which is alive.
        fn session(&self, file: &str, id: &str, change: impl FnOnce(&mut Value)) {
            let pid = std::process::id();
            let mut v = json!({"pid": pid, "sessionId": id, "cwd": "/work/app.x",
                "kind": "interactive", "status": "busy", "name": "Fix it"});
            #[cfg(target_os = "linux")]
            {
                v["procStart"] = platform::stat(pid).unwrap().1.into();
            }
            change(&mut v);
            self.file(&format!("sessions/{file}.json"), &v.to_string());
        }

        fn transcript(&self, path: &str, cwd: &str, said: &str, entrypoint: &str) {
            let line = json!({"type": "user", "uuid": "u", "cwd": cwd,
                "entrypoint": entrypoint, "message": {"content": said}});
            self.file(&format!("projects/{path}.jsonl"), &format!("{line}\n"));
        }
    }

    fn ids(sessions: &[Session]) -> Vec<&str> {
        sessions.iter().map(|s| s.id.as_str()).collect()
    }

    #[test]
    fn ownership_requires_a_provider_record() {
        let home = Home::new();
        home.session("1", "aaa", |_| {});
        let finder = home.finder();
        assert_eq!(finder.ownership(AgentKind::Claude, "aaa"), Some(true));
        for kind in [AgentKind::Codex, AgentKind::Antigravity] {
            assert_eq!(finder.ownership(kind, "aaa"), None);
        }
        std::fs::remove_dir_all(home.dir.path().join("sessions")).unwrap();
        assert_eq!(finder.ownership(AgentKind::Claude, "aaa"), Some(false));
        assert_eq!(finder.ownership(AgentKind::Codex, "aaa"), None);
    }

    #[test]
    fn an_open_session_is_listed() {
        let home = Home::new();
        home.session("1", "aaa", |_| {});
        let found = home.finder().live(&Own::default());
        assert_eq!(ids(&found), ["aaa"]);
        assert!(found[0].open && found[0].busy);
        assert_eq!(found[0].title, "Fix it");
    }

    #[test]
    fn a_dead_or_reused_pid_does_not_count() {
        let home = Home::new();
        home.session("1", "dead", |v| v["pid"] = (i32::MAX - 1).into());
        home.session("2", "group", |v| v["pid"] = 0.into());
        #[cfg(target_os = "linux")]
        home.session("3", "reused", |v| v["procStart"] = "1".into());
        assert!(home.finder().live(&Own::default()).is_empty());
        assert_eq!(
            home.finder().ownership(AgentKind::Claude, "dead"),
            Some(false)
        );
    }

    #[test]
    fn what_is_invalid_or_incomplete_is_skipped() {
        let home = Home::new();
        home.file("sessions/broken.json", "{not json");
        home.file("sessions/1.key", "secret");
        for field in ["pid", "sessionId", "cwd", "kind"] {
            home.session(field, field, |v| {
                v.as_object_mut().unwrap().remove(field);
            });
        }
        home.session("bg", "bg", |v| v["kind"] = "bg".into());
        home.session("sdk", "sdk", |v| v["entrypoint"] = "sdk-cli".into());
        home.session("path", "../x", |_| {});
        home.session("bare", "bare", |v| {
            for field in ["procStart", "status", "name"] {
                v.as_object_mut().unwrap().remove(field);
            }
        });
        let found = home.finder().live(&Own::default());
        assert_eq!(ids(&found), ["bare"]);
        assert!(!found[0].busy && found[0].title.is_empty());
    }

    #[test]
    fn orpheus_sessions_are_left_out() {
        let home = Home::new();
        home.session("1", "aaa", |_| {});
        let by_id = Own {
            ids: ["aaa".to_string()].into(),
            ..Own::default()
        };
        assert!(home.finder().live(&by_id).is_empty());
        let by_pid = Own {
            pids: [std::process::id()].into(),
            ..Own::default()
        };
        assert!(home.finder().live(&by_pid).is_empty());
    }

    #[test]
    fn the_transcript_is_found_by_folder_and_else_by_id() {
        let home = Home::new();
        home.transcript("-work-app-x/aaa", "/work/app.x", "one", "cli");
        home.transcript("cut-short-1a2b/bbb", "/work/app.x", "two", "cli");
        let finder = home.finder();
        assert!(finder.transcript("/work/app.x", "aaa").is_some());
        assert!(finder.transcript("/work/app.x", "bbb").is_some());
        assert!(finder.transcript("/work/app.x", "ccc").is_none());
        assert!(finder.transcript("/work/app.x", "../aaa").is_none());
    }

    #[test]
    fn the_title_comes_from_the_first_message_without_a_useful_name() {
        let home = Home::new();
        home.session("1", "aaa", |v| v["name"] = "app.x-3f".into());
        home.transcript(
            "-work-app-x/aaa",
            "/work/app.x",
            "\nAdd login\nplease",
            "cli",
        );
        let mut finder = home.finder();
        assert_eq!(finder.live(&Own::default())[0].title, "Add login");
        // Known by now: not read again.
        home.transcript("-work-app-x/aaa", "/work/app.x", "Other", "cli");
        assert_eq!(finder.live(&Own::default())[0].title, "Add login");
    }

    #[test]
    fn ended_sessions_of_the_week_are_listed() {
        let home = Home::new();
        home.transcript("p/ended", "/work/a", "Ended", "cli");
        home.transcript("p/open", "/work/a", "Open", "cli");
        home.transcript("p/mine", "/work/a", "Mine", "cli");
        home.transcript("p/scripted", "/work/a", "Scripted", "sdk-cli");
        home.transcript("p/tree", "/trees/a/x", "A task before /clear", "cli");
        home.transcript("p/agent-1", "/work/a", "Sub", "cli");
        home.transcript("p/ended/subagents/sub", "/work/a", "Sub", "cli");
        home.file("p/empty.jsonl", "");
        home.session("1", "open", |_| {});
        let own = Own {
            ids: ["mine".to_string()].into(),
            ..Own::default()
        };
        let trees = [PathBuf::from("/trees")];
        let now = crate::now_ms();
        let found = home.finder().recent(&own, &trees, now);
        assert_eq!(ids(&found), ["ended"]);
        assert_eq!((found[0].title.as_str(), found[0].open), ("Ended", false));
        let later = now + RECENT_MS + 60_000;
        assert!(home.finder().recent(&own, &trees, later).is_empty());
    }

    #[test]
    fn path_like_ids_are_refused() {
        for id in ["", "..", "../a", "a/b", "a\\b", "a.jsonl"] {
            assert!(!valid_id(id), "{id}");
        }
        assert!(valid_id("550e8400-e29b-41d4-a716-446655440000"));
    }
}
