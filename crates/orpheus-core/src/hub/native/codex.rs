//! Codex's `app-server`.
use super::*;

fn request(id: u64, method: &str, params: Value) -> Value {
    json!({ "id": id, "method": method, "params": params })
}

pub(super) fn program(programs: &Programs) -> Command {
    let mut c = crate::platform::command(&programs.codex);
    c.arg("app-server");
    c
}

/// A message, or a goal: Codex keeps working towards one on its own, so it is
/// set on the conversation instead of being said. Also whether a turn follows.
pub(super) fn message(
    a: &Agent,
    text: &str,
    turn: Option<&str>,
    id: u64,
) -> Result<(Vec<Value>, bool)> {
    let thread = a
        .session_id
        .as_ref()
        .context("Waiting for the Codex session")?;
    let goal = text.trim().strip_prefix("/goal ").map(str::trim);
    let set = |params: Value| {
        let mut params = params;
        params["threadId"] = json!(thread);
        params["origin"] = json!("user");
        request(id + 1, "thread/goal/set", params)
    };
    if text.trim() == super::context::COMPACT {
        let compact = request(id, "thread/compact/start", json!({ "threadId": thread }));
        return Ok((vec![compact], false));
    }
    match goal {
        Some("clear") => {
            let clear = request(id + 1, "thread/goal/clear", json!({ "threadId": thread }));
            return Ok((vec![clear], false));
        }
        Some("pause") => return Ok((vec![set(json!({ "status": "paused" }))], false)),
        Some("resume") => return Ok((vec![set(json!({ "status": "active" }))], false)),
        _ => {}
    }
    let said = goal.filter(|g| !g.is_empty()).unwrap_or(text);
    let mut input = vec![json!({ "type": "text", "text": said, "text_elements": [] })];
    for (path, _) in images(text) {
        input.push(json!({ "type": "localImage", "path": path }));
    }
    let say = match turn {
        Some(turn) => request(
            id,
            "turn/steer",
            json!({ "threadId": thread, "expectedTurnId": turn, "input": input }),
        ),
        None => request(
            id,
            "turn/start",
            json!({ "threadId": thread, "input": input, "effort": a.effort }),
        ),
    };
    let messages = match goal {
        Some(goal) if !goal.is_empty() => {
            vec![set(json!({ "objective": goal, "status": "active" })), say]
        }
        _ => vec![say],
    };
    Ok((messages, true))
}

pub(super) fn interrupt(a: &Agent, turn: &str, id: u64) -> Value {
    request(
        id,
        "turn/interrupt",
        json!({ "threadId": a.session_id, "turnId": turn }),
    )
}

pub(super) fn answer(hub: &Arc<Hub>, a: &Agent, v: &Value) -> Value {
    let params = &v["params"];
    let reply = |result: Value| json!({ "id": v["id"], "result": result });
    match v["method"].as_str().unwrap_or_default() {
        "item/commandExecution/requestApproval" => {
            let input = match params["command"].as_str() {
                Some(command) => json!({ "command": unwrapped(command) }),
                None => params.clone(),
            };
            decided(hub.permission(a, "Bash", &input), &reply)
        }
        "item/fileChange/requestApproval" => {
            decided(hub.permission(a, "the file changes", params), &reply)
        }
        "item/permissions/requestApproval" => {
            let asked = json!({ "reason": params["reason"], "permissions": params["permissions"] });
            let granted = match hub.permission(a, "more access", &asked) {
                Decision::Allow => params["permissions"].clone(),
                _ => json!({}),
            };
            reply(json!({ "permissions": granted, "scope": "turn" }))
        }
        "item/tool/requestUserInput" => {
            let questions: Vec<_> = params["questions"].as_array().cloned().unwrap_or_default();
            let asked: Vec<(String, Vec<String>)> = questions
                .iter()
                .map(|q| {
                    let options = q["options"].as_array().into_iter().flatten();
                    (
                        q["question"].as_str().unwrap_or_default().to_string(),
                        options
                            .filter_map(|o| o["label"].as_str().map(String::from))
                            .collect(),
                    )
                })
                .collect();
            let answers: serde_json::Map<String, Value> = hub
                .ask_each(&a.id, &asked)
                .unwrap_or_default()
                .into_iter()
                .zip(&questions)
                .filter_map(|(answer, q)| {
                    Some((q["id"].as_str()?.into(), json!({ "answers": [answer] })))
                })
                .collect();
            reply(json!({ "answers": answers }))
        }
        // How an MCP server asks, and how Codex asks to call one of its tools.
        "mcpServer/elicitation/request" => {
            let fields = params["requestedSchema"]["properties"]
                .as_object()
                .is_some_and(|p| !p.is_empty());
            let action = if fields || params["mode"] == "url" {
                "decline"
            } else {
                let asked = json!({ "server": params["serverName"], "message": params["message"] });
                match hub.permission(a, "an MCP tool", &asked) {
                    Decision::Allow => "accept",
                    Decision::Deny(_) => "decline",
                    Decision::Gone => "cancel",
                }
            };
            reply(
                json!({ "action": action, "content": if action == "accept" { json!({}) } else { Value::Null }, "_meta": null }),
            )
        }
        _ => {
            json!({ "id": v["id"], "error": { "code": -32601, "message": "Unsupported request" } })
        }
    }
}

fn decided(decision: Decision, reply: &dyn Fn(Value) -> Value) -> Value {
    reply(json!({ "decision": match decision {
        Decision::Allow => "accept",
        Decision::Deny(_) => "decline",
        Decision::Gone => "cancel",
    } }))
}

/// Codex shows a command inside the shell that runs it: `/bin/bash -lc 'ls'`.
fn unwrapped(command: &str) -> &str {
    ["-lc ", "-c "]
        .iter()
        .find_map(|flag| {
            let (shell, rest) = command.split_once(flag)?;
            let inner = rest.trim();
            let bare = inner
                .strip_prefix('\'')
                .and_then(|i| i.strip_suffix('\''))
                .filter(|i| !i.contains('\''))?;
            (!shell.trim().contains(' ') && shell.trim_end().ends_with("sh")).then_some(bare)
        })
        .unwrap_or(command)
}

struct Codex {
    open: Value,
    ready: bool,
    last: String,
    parts: HashMap<String, String>,
}

pub(super) fn driver(a: &Agent, guide: Option<String>, dirs: &[String]) -> Box<dyn Driver> {
    let (sandbox, approval) = match a.permission_mode.as_deref() {
        Some("auto") => ("workspace-write", "never"),
        Some("accept-edits") => ("workspace-write", "on-request"),
        _ => ("read-only", "on-request"),
    };
    let mut params = json!({
        "cwd": a.cwd,
        "model": a.model,
        "sandbox": sandbox,
        "approvalPolicy": approval,
        "developerInstructions": guide,
    });
    if !dirs.is_empty() {
        params["config"] = json!({ "sandbox_workspace_write": { "writable_roots": dirs } });
    }
    let open = match &a.session_id {
        Some(thread) => {
            params["threadId"] = json!(thread);
            request(2, "thread/resume", params)
        }
        None => request(2, "thread/start", params),
    };
    Box::new(Codex {
        open,
        ready: false,
        last: String::new(),
        parts: HashMap::new(),
    })
}

impl Codex {
    fn text(&mut self, id: &str, text: &str, delta: bool) -> Step {
        let whole = self.parts.entry(id.into()).or_default();
        if !delta {
            whole.clear();
        }
        whole.push_str(text);
        self.last.clone_from(whole);
        Step::Entry(Entry::Agent {
            id: id.into(),
            text: whole.clone(),
        })
    }

    fn item(&mut self, item: &Value, ended: bool) -> Option<Step> {
        let id = item["id"].as_str()?;
        let kind = item["type"].as_str()?;
        if kind == "agentMessage" {
            return ended.then(|| self.text(id, item["text"].as_str().unwrap_or_default(), false));
        }
        let changes = item["changes"].as_array();
        let (name, summary, file) = match kind {
            "commandExecution" => (
                "Bash".to_string(),
                unwrapped(item["command"].as_str().unwrap_or_default()).to_string(),
                None,
            ),
            "fileChange" => {
                let paths: Vec<&str> = changes
                    .into_iter()
                    .flatten()
                    .filter_map(|c| c["path"].as_str())
                    .collect();
                let one = (paths.len() == 1).then(|| paths[0].to_string());
                ("Edit".into(), paths.join(", "), one)
            }
            "mcpToolCall" => (
                format!(
                    "mcp__{}__{}",
                    item["server"].as_str().unwrap_or_default(),
                    item["tool"].as_str().unwrap_or_default()
                ),
                String::new(),
                None,
            ),
            "webSearch" => (
                "WebSearch".into(),
                item["query"].as_str().unwrap_or_default().into(),
                None,
            ),
            "dynamicToolCall" => (
                item["tool"].as_str().unwrap_or(kind).into(),
                String::new(),
                None,
            ),
            _ => return None,
        };
        if !ended {
            return Some(Step::Entry(Entry::Tool {
                id: id.into(),
                name,
                summary: status::first_line(&summary, 300),
                file,
            }));
        }
        let output = item["aggregatedOutput"]
            .as_str()
            .map(String::from)
            .or_else(|| {
                let diffs = changes?.iter().filter_map(|c| c["diff"].as_str());
                Some(diffs.collect::<Vec<_>>().join("\n"))
            })
            .or_else(|| {
                let blocks = item["result"]["content"].as_array()?.iter();
                let texts = blocks.filter_map(|b| b["text"].as_str());
                Some(texts.collect::<Vec<_>>().join("\n"))
            })
            .or_else(|| item["error"]["message"].as_str().map(String::from))
            .unwrap_or_default();
        let mut entry = outcome(id.into(), item["status"] != "failed", &output);
        if let Entry::Result {
            added,
            removed,
            note,
            ok,
            ..
        } = &mut entry
        {
            if item["status"] == "declined" {
                *ok = false;
            }
            if kind == "fileChange" {
                let count = |sign: char| {
                    output
                        .lines()
                        .filter(|l| {
                            l.starts_with(sign) && !l.starts_with(&sign.to_string().repeat(3))
                        })
                        .count() as u32
                };
                (*added, *removed) = (count('+'), count('-'));
            }
            *note = item["exitCode"]
                .as_i64()
                .filter(|c| *c != 0)
                .map(|c| format!("exit {c}"));
        }
        Some(Step::Entry(entry))
    }
}

impl Driver for Codex {
    fn start(&mut self) -> Vec<Step> {
        vec![Step::Write(request(
            1,
            "initialize",
            json!({
                "clientInfo": { "name": "orpheus", "version": env!("CARGO_PKG_VERSION") },
                "capabilities": { "experimentalApi": true },
            }),
        ))]
    }

    fn read(&mut self, v: &Value) -> Vec<Step> {
        let Some(method) = v["method"].as_str() else {
            if let Some(error) = v["error"]["message"].as_str() {
                // Before the conversation is open there is nothing to go on with.
                return vec![if self.ready {
                    Step::TurnEnded {
                        interrupted: false,
                        error: Some(format!("Codex: {error}")),
                    }
                } else {
                    Step::Fail(format!("Codex: {error}"))
                }];
            }
            return match v["id"].as_u64() {
                Some(1) => vec![
                    Step::Write(json!({ "method": "initialized", "params": {} })),
                    Step::Write(self.open.clone()),
                ],
                Some(2) => {
                    let thread = &v["result"]["thread"];
                    let Some(id) = thread["id"].as_str() else {
                        return vec![Step::Fail("Codex did not name the conversation".into())];
                    };
                    self.ready = true;
                    let path = thread["path"].as_str().map(String::from);
                    vec![Step::Session(id.into(), path), Step::Ready]
                }
                _ => Vec::new(),
            };
        };
        if v.get("id").is_some() {
            return vec![Step::Ask(v.clone())];
        }
        let p = &v["params"];
        match method {
            "item/agentMessage/delta" => match (p["itemId"].as_str(), p["delta"].as_str()) {
                (Some(id), Some(s)) => vec![self.text(id, s, true)],
                _ => Vec::new(),
            },
            "item/started" => self.item(&p["item"], false).into_iter().collect(),
            "item/completed" => self.item(&p["item"], true).into_iter().collect(),
            "turn/started" => p["turn"]["id"]
                .as_str()
                .map(|id| Step::TurnStarted(id.into()))
                .into_iter()
                .collect(),
            "turn/completed" => {
                self.parts.clear();
                vec![Step::TurnEnded {
                    interrupted: p["turn"]["status"] == "interrupted",
                    error: p["turn"]["error"]["message"].as_str().map(String::from),
                }]
            }
            "thread/tokenUsage/updated" => {
                let usage = &p["tokenUsage"];
                let used = usage["last"]["totalTokens"].as_u64();
                let window = usage["modelContextWindow"].as_u64().filter(|w| *w > 0);
                used.zip(window)
                    .map(|(used, window)| Step::Context((used * 100 / window).min(100) as u8))
                    .into_iter()
                    .collect()
            }
            "thread/goal/updated" => {
                let goal = &p["goal"];
                let going = matches!(goal["status"].as_str(), Some("active" | "paused"));
                let text = goal["objective"].as_str().filter(|_| going);
                vec![Step::Goal(text.map(|g| status::first_line(g, 200)))]
            }
            "thread/goal/cleared" => vec![Step::Goal(None)],
            _ => Vec::new(),
        }
    }

    fn last(&mut self) -> String {
        std::mem::take(&mut self.last)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_shown_without_the_shell_that_runs_it() {
        assert_eq!(unwrapped("/bin/bash -lc 'ls -la'"), "ls -la");
        assert_eq!(unwrapped("python -c 'print(1)'"), "python -c 'print(1)'");
        assert_eq!(
            unwrapped("bash -lc 'echo '\\''x'\\'''"),
            "bash -lc 'echo '\\''x'\\'''"
        );
        assert_eq!(unwrapped("git status"), "git status");
    }

    #[test]
    fn edits_count_their_lines_and_goals_follow_the_server() {
        let mut codex = driver(
            &serde_json::from_value(crate::test_support::agent_json("codex")).unwrap(),
            None,
            &[],
        );
        let steps = codex.read(&json!({"method":"item/completed","params":{"item":{
            "id":"e","type":"fileChange","status":"completed",
            "changes":[{"path":"a.rs","diff":"--- a\n+++ b\n-old\n+new\n+more"}]}}}));
        assert!(matches!(
            &steps[0],
            Step::Entry(Entry::Result {
                added: 2,
                removed: 1,
                ok: true,
                ..
            })
        ));
        let goal = |status: &str| json!({"method":"thread/goal/updated","params":{"goal":{"objective":"ship it","status":status}}});
        assert!(matches!(&codex.read(&goal("active"))[0], Step::Goal(Some(g)) if g == "ship it"));
        assert!(matches!(
            &codex.read(&goal("complete"))[0],
            Step::Goal(None)
        ));
    }
}
