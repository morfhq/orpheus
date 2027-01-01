//! Native stdio sessions. Only protocol messages go to stdin, never terminal keystrokes.
use super::*;
use crate::{chat::Entry, settings::ProviderConfig};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Stdio};

pub(super) struct Session {
    child: Mutex<Child>,
    input: Mutex<ChildStdin>,
    turn: Mutex<Option<String>>,
    next: AtomicU64,
}

fn request(id: u64, method: &str, params: Value) -> Value {
    json!({"id":id,"method":method,"params":params})
}

fn thread_request(a: &Agent, guide: Option<String>) -> Value {
    let (sandbox, approval) = match a.permission_mode.as_deref() {
        Some("auto") => ("workspace-write", "never"),
        Some("accept-edits") => ("workspace-write", "on-request"),
        _ => ("read-only", "on-request"),
    };
    let mut params = json!({"cwd":a.cwd,"model":a.model,"sandbox":sandbox,
        "approvalPolicy":approval,"developerInstructions":guide});
    if let Some(thread) = &a.session_id {
        params["threadId"] = json!(thread);
        request(2, "thread/resume", params)
    } else {
        request(2, "thread/start", params)
    }
}

fn message(a: &Agent, text: &str, turn: Option<&str>, id: u64) -> Result<Value> {
    if a.kind == AgentKind::Claude {
        anyhow::ensure!(turn.is_none(), "Queue the message until Claude finishes");
        return Ok(json!({"type":"user","message":{"role":"user","content":text}}));
    }
    let thread = a
        .session_id
        .as_ref()
        .context("Waiting for the Codex session")?;
    let input = json!([{"type":"text","text":text,"text_elements":[]}]);
    Ok(match turn {
        Some(turn) => request(
            id,
            "turn/steer",
            json!({"threadId":thread,"expectedTurnId":turn,"input":input}),
        ),
        None => request(
            id,
            "turn/start",
            json!({"threadId":thread,"input":input,"effort":a.effort}),
        ),
    })
}

impl Session {
    fn write(&self, v: Value) -> Result<()> {
        let mut input = self.input.lock().unwrap();
        writeln!(input, "{v}")?;
        input.flush()?;
        Ok(())
    }
    pub(super) fn kill(&self) {
        let _ = self.child.lock().unwrap().kill();
    }
    pub(super) fn send(&self, a: &Agent, text: &str) -> Result<()> {
        let mut turn = self.turn.lock().unwrap();
        anyhow::ensure!(
            turn.as_deref() != Some(""),
            "Waiting for the provider to start the turn"
        );
        self.write(message(
            a,
            text,
            turn.as_deref(),
            self.next.fetch_add(1, Ordering::Relaxed),
        )?)?;
        if turn.is_none() {
            *turn = Some(String::new());
        }
        Ok(())
    }
    pub(super) fn interrupt(&self, a: &Agent) -> Result<()> {
        if a.kind == AgentKind::Claude {
            return self.write(json!({"type":"control_request","request_id":uuid::Uuid::new_v4().to_string(),"request":{"subtype":"interrupt"}}));
        }
        let turn = self.turn.lock().unwrap();
        let id = turn
            .as_deref()
            .filter(|v| !v.is_empty())
            .context("No active turn")?;
        self.write(request(
            self.next.fetch_add(1, Ordering::Relaxed),
            "turn/interrupt",
            json!({"threadId":a.session_id,"turnId":id}),
        ))
    }
}

impl Hub {
    pub(super) fn stream(&self, id: &str) -> Option<Arc<Session>> {
        self.inner.lock().unwrap().streams.get(id).cloned()
    }
    pub(super) fn record_stream(&self, id: &str, item: Entry) -> Result<()> {
        self.store.lock().unwrap().stream_item(id, &item)?;
        self.emit(HubEvent::ChatChanged { id: id.to_owned() });
        Ok(())
    }
    pub(super) fn spawn_stream(
        self: &Arc<Self>,
        a: &Agent,
        l: &Launch<'_>,
        programs: &Programs,
        cfg: &ProviderConfig,
    ) -> Result<()> {
        let codex = a.kind == AgentKind::Codex;
        let guide = launch::system_guide(l);
        let mut cmd = if codex {
            let mut c = crate::platform::command(&programs.codex);
            c.arg("app-server");
            c
        } else {
            let mut c = crate::platform::command(&programs.claude);
            c.args([
                "-p",
                "--verbose",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--permission-prompt-tool",
                "stdio",
            ]);
            if let Some(v) = &a.session_id {
                c.args(["--resume", v]);
            }
            if let Some(v) = &a.model {
                c.args(["--model", v]);
            }
            if let Some(v) = &a.effort {
                c.args(["--effort", v]);
            }
            if let Some(v) = &guide {
                c.args(["--append-system-prompt", v]);
            }
            c.args([
                "--permission-mode",
                match a.permission_mode.as_deref() {
                    Some("auto") => "bypassPermissions",
                    Some("accept-edits") => "acceptEdits",
                    Some("plan") => "plan",
                    _ => "default",
                },
            ]);
            c
        };
        let mut inner = self.inner.lock().unwrap();
        anyhow::ensure!(
            !inner.streams.contains_key(&a.id)
                && inner
                    .agents
                    .get(&a.id)
                    .is_none_or(|v| v.state == AgentState::Exited),
            "Task already running"
        );
        let mcp_args = self.prepare_mcp_launch(a, &[])?;
        let secret_env = self.resolved_secret_env(a, &cfg.env)?;
        let mut child = cmd
            .args(&cfg.args)
            .args(&mcp_args)
            .current_dir(&a.cwd)
            .envs(secret_env)
            .envs(launch::account_environment(a.kind, l.account_dir))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .context("Starting native CLI")?;
        let output = child.stdout.take().unwrap();
        let session = Arc::new(Session {
            input: Mutex::new(child.stdin.take().unwrap()),
            child: Mutex::new(child),
            turn: Mutex::default(),
            next: AtomicU64::new(3),
        });
        let prompt = l.prompt.to_owned();
        let started = if codex {
            session.write(request(
                1,
                "initialize",
                json!({"clientInfo":{"name":"orpheus","version":env!("CARGO_PKG_VERSION")}}),
            ))
        } else if prompt.is_empty() {
            Ok(())
        } else {
            session.send(a, &prompt)
        };
        if let Err(e) = started {
            session.kill();
            let _ = session.child.lock().unwrap().wait();
            return Err(e);
        }
        inner.agents.insert(a.id.clone(), a.clone());
        inner.streams.insert(a.id.clone(), session.clone());
        drop(inner);
        self.persist(a);
        let hub = Arc::downgrade(self);
        let agent = a.clone();
        let id = a.id.clone();
        std::thread::spawn(move || {
            let run = || -> Result<()> {
                let mut parser = Parser::default();
                if !prompt.is_empty() {
                    hub.upgrade().context("Daemon closed")?.record_stream(
                        &id,
                        Entry::User {
                            id: uuid::Uuid::new_v4().to_string(),
                            text: prompt.clone(),
                        },
                    )?;
                }
                for line in BufReader::new(output).lines() {
                    let line = line?;
                    let Ok(v) = serde_json::from_str::<Value>(&line) else {
                        continue;
                    };
                    let h = hub.upgrade().context("Daemon closed")?;
                    if codex && v.get("method").is_none() {
                        if let Some(err) = v["error"]["message"].as_str() {
                            anyhow::bail!("Codex request failed: {err}");
                        }
                        match v["id"].as_u64() {
                            Some(1) => {
                                session.write(json!({"method":"initialized","params":{}}))?;
                                session.write(thread_request(&agent, guide.clone()))?;
                            }
                            Some(2) => {
                                let sid = v["result"]["thread"]["id"]
                                    .as_str()
                                    .context("Missing thread ID")?;
                                h.update(&id, |a| {
                                    a.session_id = Some(sid.into());
                                    a.state = if prompt.is_empty() {
                                        AgentState::Idle
                                    } else {
                                        AgentState::Working
                                    };
                                });
                                if !prompt.is_empty() {
                                    session.send(&h.agent(&id)?, &prompt)?;
                                }
                            }
                            _ => {}
                        }
                        continue;
                    }
                    if !codex
                        && let Some(sid) = v["session_id"].as_str()
                        && parser.session.as_deref() != Some(sid)
                    {
                        parser.session = Some(sid.into());
                        h.update(&id, |a| {
                            a.session_id = Some(sid.into());
                            if a.state == AgentState::Starting {
                                a.state = if prompt.is_empty() {
                                    AgentState::Idle
                                } else {
                                    AgentState::Working
                                };
                            }
                        });
                    }
                    let method = v["method"].as_str().unwrap_or_default();
                    if codex && method == "turn/started" {
                        *session.turn.lock().unwrap() =
                            v["params"]["turn"]["id"].as_str().map(String::from);
                    }
                    if (codex && v.get("id").is_some()) || v["type"] == "control_request" {
                        let h = h.clone();
                        let id = id.clone();
                        let session = session.clone();
                        std::thread::spawn(move || {
                            let _ = session.write(permission(&h, &id, &v, codex));
                        });
                        continue;
                    }
                    for entry in parser.entries(&v) {
                        h.record_stream(&id, entry)?;
                    }
                    if method == "turn/completed" || v["type"] == "result" {
                        *session.turn.lock().unwrap() = None;
                        if let Some(error) = v["params"]["turn"]["error"]["message"]
                            .as_str()
                            .or_else(|| v["result"].as_str().filter(|_| v["is_error"] == true))
                        {
                            h.record_stream(
                                &id,
                                Entry::Agent {
                                    id: uuid::Uuid::new_v4().to_string(),
                                    text: error.into(),
                                },
                            )?;
                        }
                        h.handle_hook(
                            &id,
                            &HookEvent {
                                hook_event_name:
                                    if v["params"]["turn"]["status"] == "interrupted" {
                                        "Interrupt"
                                    } else {
                                        "Stop"
                                    }
                                    .into(),
                                last_assistant_message: Some(std::mem::take(&mut parser.last)),
                                ..Default::default()
                            },
                        );
                    }
                }
                Ok(())
            };
            let result = run();
            if result.is_err() {
                session.kill();
            }
            let status = session
                .child
                .lock()
                .unwrap()
                .wait()
                .ok()
                .and_then(|s| s.code())
                .unwrap_or(1) as u32;
            if let Some(h) = hub.upgrade() {
                if let Err(err) = result {
                    let _ = h.record_stream(
                        &id,
                        Entry::Agent {
                            id: uuid::Uuid::new_v4().to_string(),
                            text: err.to_string(),
                        },
                    );
                }
                h.inner.lock().unwrap().streams.remove(&id);
                h.on_exit(&id, status);
            }
        });
        Ok(())
    }
}

fn permission(h: &Arc<Hub>, id: &str, v: &Value, codex: bool) -> Value {
    let (name, input) = if codex {
        match v["method"].as_str() {
            Some("item/commandExecution/requestApproval")
            | Some("item/fileChange/requestApproval") => {
                (v["method"].as_str().unwrap(), v["params"].clone())
            }
            _ => {
                return json!({"id":v["id"],"error":{"code":-32601,"message":"Unsupported request"}});
            }
        }
    } else {
        (
            v["request"]["tool_name"].as_str().unwrap_or("Unknown"),
            v["request"]["input"].clone(),
        )
    };
    let reply = h
        .ask(
            id,
            &HookEvent {
                hook_event_name: "PermissionRequest".into(),
                tool_name: Some(name.into()),
                tool_input: input.clone(),
                ..Default::default()
            },
        )
        .unwrap_or_default();
    let mut decision = reply["hookSpecificOutput"]["decision"].clone();
    let allow = decision["behavior"] == "allow";
    if codex {
        json!({"id":v["id"],"result":{"decision":if allow {"accept"} else {"decline"}}})
    } else {
        if decision.is_null() {
            decision = json!({"behavior":"deny","message":"No approval"})
        }
        if allow && decision["updatedInput"].is_null() {
            decision["updatedInput"] = input;
        }
        json!({"type":"control_response","response":{"subtype":"success","request_id":v["request_id"],"response":decision}})
    }
}

#[derive(Default)]
struct Parser {
    session: Option<String>,
    last: String,
    message: String,
    parts: HashMap<String, String>,
}

fn result(id: String, ok: bool, output: &str) -> Entry {
    Entry::Result {
        id,
        ok,
        output: output.chars().take(8000).collect(),
        note: None,
        added: 0,
        removed: 0,
    }
}
impl Parser {
    fn text(&mut self, id: String, text: &str, delta: bool) -> Entry {
        let text = if delta {
            let buffer = self.parts.entry(id.clone()).or_default();
            buffer.push_str(text);
            buffer.clone()
        } else {
            self.parts.remove(&id);
            text.to_owned()
        };
        self.last.clone_from(&text);
        Entry::Agent { id, text }
    }
    fn entries(&mut self, v: &Value) -> Vec<Entry> {
        let mut out = vec![];
        let p = &v["params"];
        match v["method"].as_str() {
            Some("item/agentMessage/delta") => {
                if let (Some(id), Some(s)) = (p["itemId"].as_str(), p["delta"].as_str()) {
                    out.push(self.text(id.into(), s, true));
                }
            }
            Some(method @ ("item/started" | "item/completed")) => {
                let item = &p["item"];
                let Some(id) = item["id"].as_str() else {
                    return out;
                };
                let typ = item["type"].as_str().unwrap_or_default();
                if typ == "agentMessage" && method == "item/completed" {
                    out.push(self.text(
                        id.into(),
                        item["text"].as_str().unwrap_or_default(),
                        false,
                    ));
                } else if matches!(
                    typ,
                    "commandExecution"
                        | "fileChange"
                        | "mcpToolCall"
                        | "webSearch"
                        | "dynamicToolCall"
                ) {
                    if method == "item/started" {
                        out.push(Entry::Tool {
                            id: id.into(),
                            name: typ.into(),
                            summary: item["command"]
                                .as_str()
                                .or_else(|| item["tool"].as_str())
                                .unwrap_or(typ)
                                .into(),
                            file: item["changes"][0]["path"].as_str().map(String::from),
                        });
                    } else {
                        out.push(result(
                            id.into(),
                            item["status"] == "completed",
                            item["aggregatedOutput"]
                                .as_str()
                                .unwrap_or_else(|| item["status"].as_str().unwrap_or_default()),
                        ));
                    }
                }
            }
            _ => {}
        }
        let e = &v["event"];
        if e["type"] == "message_start" {
            self.message = e["message"]["id"].as_str().unwrap_or_default().into();
        }
        if e["type"] == "content_block_delta"
            && let Some(s) = e["delta"]["text"].as_str()
        {
            out.push(self.text(format!("{}:{}", self.message, e["index"]), s, true));
        }
        if let Some(parts) = v["message"]["content"].as_array() {
            for (index, part) in parts.iter().enumerate() {
                match part["type"].as_str() {
                    Some("text") if v["type"] == "assistant" => {
                        let key = v["message"]["id"].as_str().unwrap_or(&self.message);
                        out.push(self.text(
                            format!("{key}:{index}"),
                            part["text"].as_str().unwrap_or_default(),
                            false,
                        ));
                    }
                    Some("tool_use") => out.push(Entry::Tool {
                        id: part["id"].as_str().unwrap_or_default().into(),
                        name: part["name"].as_str().unwrap_or("tool").into(),
                        summary: part["input"].to_string().chars().take(300).collect(),
                        file: part["input"]["file_path"].as_str().map(String::from),
                    }),
                    Some("tool_result") => out.push(result(
                        part["tool_use_id"].as_str().unwrap_or_default().into(),
                        part["is_error"] != true,
                        part["content"]
                            .as_str()
                            .unwrap_or(&part["content"].to_string()),
                    )),
                    _ => {}
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_claude_blocks_share_their_final_message_identity() {
        let mut parser = Parser::default();
        parser.entries(&json!({"event":{"type":"message_start","message":{"id":"m"}}}));
        for delta in ["hel", "lo"] {
            parser.entries(
                &json!({"event":{"type":"content_block_delta","index":0,"delta":{"text":delta}}}),
            );
        }
        assert_eq!(parser.last, "hello");
        let items=parser.entries(&json!({"type":"assistant","message":{"id":"m","content":[{"type":"text","text":"hello"},{"type":"tool_use","id":"t","name":"Read","input":{}}]}}));
        assert!(matches!(&items[0],Entry::Agent{id,..} if id=="m:0"));
        assert!(matches!(&items[1],Entry::Tool{id,..} if id=="t"));
    }
}
