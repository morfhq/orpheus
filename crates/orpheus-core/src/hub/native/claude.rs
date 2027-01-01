//! Claude Code's `stream-json`.
use super::*;

pub(super) fn program(
    programs: &Programs,
    a: &Agent,
    guide: Option<&str>,
    dirs: &[String],
) -> Command {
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
    for (flag, value) in [
        ("--resume", a.session_id.as_deref()),
        ("--model", a.model.as_deref()),
        ("--effort", a.effort.as_deref()),
        ("--append-system-prompt", guide),
    ] {
        if let Some(value) = value {
            c.args([flag, value]);
        }
    }
    for dir in dirs {
        c.args(["--add-dir", dir]);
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
}

pub(super) fn message(text: &str) -> Value {
    let mut content = vec![json!({ "type": "text", "text": text })];
    for (path, mime) in images(text) {
        if let Ok(data) = base64_file(&path) {
            content.push(json!({ "type": "image", "source": { "type": "base64", "media_type": mime, "data": data } }));
        }
    }
    let content = if content.len() == 1 {
        json!(text)
    } else {
        json!(content)
    };
    json!({ "type": "user", "message": { "role": "user", "content": content } })
}

pub(super) fn interrupt() -> Value {
    json!({
        "type": "control_request",
        "request_id": uuid::Uuid::new_v4().to_string(),
        "request": { "subtype": "interrupt" },
    })
}

pub(super) fn answer(hub: &Arc<Hub>, a: &Agent, v: &Value) -> Value {
    let request = &v["request"];
    let tool = request["tool_name"].as_str().unwrap_or("Unknown");
    let input = &request["input"];
    let response = if tool == "AskUserQuestion" {
        let questions: Vec<(String, Vec<String>)> = input["questions"]
            .as_array()
            .into_iter()
            .flatten()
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
        match hub.ask_each(&a.id, &questions) {
            Some(answers) => {
                let mut updated = input.clone();
                updated["answers"] = questions
                    .iter()
                    .map(|(q, _)| q.clone())
                    .zip(answers.into_iter().map(Value::from))
                    .collect::<serde_json::Map<_, _>>()
                    .into();
                json!({ "behavior": "allow", "updatedInput": updated })
            }
            None => json!({ "behavior": "deny", "message": "No answer" }),
        }
    } else {
        match hub.permission(a, tool, input) {
            Decision::Allow => json!({ "behavior": "allow", "updatedInput": input }),
            Decision::Deny(why) => {
                json!({ "behavior": "deny", "message": why.unwrap_or_else(|| "The user denied it.".into()) })
            }
            Decision::Gone => json!({ "behavior": "deny", "message": "No approval" }),
        }
    };
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": v["request_id"], "response": response },
    })
}

#[derive(Default)]
struct Claude {
    session: Option<String>,
    last: String,
    message: String,
    parts: HashMap<String, String>,
    /// What the last answer had read, which is how full the context is.
    context: u64,
}

pub(super) fn driver() -> Box<dyn Driver> {
    Box::<Claude>::default()
}

impl Claude {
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

    fn content(&mut self, v: &Value, out: &mut Vec<Step>) {
        // What a subagent says belongs to it, not to this conversation.
        if v["parent_tool_use_id"].is_string() {
            return;
        }
        for (index, part) in v["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let entry = match part["type"].as_str() {
                Some("text") if v["type"] == "assistant" => {
                    let key = v["message"]["id"].as_str().unwrap_or(&self.message);
                    self.text(
                        format!("{key}:{index}"),
                        part["text"].as_str().unwrap_or_default(),
                        false,
                    )
                }
                Some("tool_use") => {
                    let input = &part["input"];
                    let summary = ["command", "description", "pattern", "url", "query"]
                        .iter()
                        .find_map(|k| input[k].as_str())
                        .map_or_else(|| input.to_string(), String::from);
                    Entry::Tool {
                        id: part["id"].as_str().unwrap_or_default().into(),
                        name: part["name"].as_str().unwrap_or("tool").into(),
                        summary: status::first_line(&summary, 300),
                        file: input["file_path"].as_str().map(String::from),
                    }
                }
                Some("tool_result") => outcome(
                    part["tool_use_id"].as_str().unwrap_or_default().into(),
                    part["is_error"] != true,
                    &part["content"].as_str().map_or_else(
                        || {
                            let blocks = part["content"].as_array().into_iter().flatten();
                            blocks
                                .filter_map(|b| b["text"].as_str())
                                .collect::<Vec<_>>()
                                .join("\n")
                        },
                        String::from,
                    ),
                ),
                _ => continue,
            };
            out.push(Step::Entry(entry));
        }
    }
}

impl Driver for Claude {
    fn start(&mut self) -> Vec<Step> {
        vec![Step::Ready]
    }

    fn read(&mut self, v: &Value) -> Vec<Step> {
        let mut out = Vec::new();
        if let Some(sid) = v["session_id"].as_str()
            && self.session.as_deref() != Some(sid)
        {
            self.session = Some(sid.into());
            out.push(Step::Session(sid.into(), None));
        }
        let event = &v["event"];
        if v["parent_tool_use_id"].is_null() {
            if event["type"] == "message_start" {
                self.message = event["message"]["id"].as_str().unwrap_or_default().into();
            }
            if event["type"] == "content_block_delta"
                && let Some(s) = event["delta"]["text"].as_str()
            {
                let id = format!("{}:{}", self.message, event["index"]);
                out.push(Step::Entry(self.text(id, s, true)));
            }
        }
        match v["type"].as_str() {
            Some("control_request") => out.push(Step::Ask(v.clone())),
            Some("result") => {
                let window = v["modelUsage"]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter_map(|(_, m)| m["contextWindow"].as_u64())
                    .max();
                if let Some(window) = window.filter(|w| *w > 0 && self.context > 0) {
                    out.push(Step::Context((self.context * 100 / window).min(100) as u8));
                }
                let error = v["result"].as_str().filter(|_| v["is_error"] == true);
                out.push(Step::TurnEnded {
                    interrupted: false,
                    error: error.map(String::from),
                });
            }
            Some("assistant" | "user") => {
                let usage = &v["message"]["usage"];
                let used: u64 = [
                    "input_tokens",
                    "cache_read_input_tokens",
                    "cache_creation_input_tokens",
                    "output_tokens",
                ]
                .iter()
                .filter_map(|k| usage[k].as_u64())
                .sum();
                if used > 0 && v["parent_tool_use_id"].is_null() {
                    self.context = used;
                }
                self.content(v, &mut out);
            }
            _ => {}
        }
        out
    }

    fn last(&mut self) -> String {
        std::mem::take(&mut self.last)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_share_their_final_message_identity() {
        let mut claude = Claude::default();
        claude.read(&json!({"event":{"type":"message_start","message":{"id":"m"}}}));
        for delta in ["hel", "lo"] {
            claude.read(
                &json!({"event":{"type":"content_block_delta","index":0,"delta":{"text":delta}}}),
            );
        }
        assert_eq!(claude.last, "hello");
        let steps = claude.read(&json!({"type":"assistant","message":{"id":"m","content":[
            {"type":"text","text":"hello"},
            {"type":"tool_use","id":"t","name":"Bash","input":{"command":"ls -la"}}]}}));
        assert!(matches!(&steps[0], Step::Entry(Entry::Agent { id, .. }) if id == "m:0"));
        assert!(
            matches!(&steps[1], Step::Entry(Entry::Tool { id, summary, .. }) if id == "t" && summary == "ls -la")
        );
        // A subagent's answer stays out of the conversation.
        assert!(
            claude
                .read(&json!({"type":"assistant","parent_tool_use_id":"t","message":{"id":"s","content":[{"type":"text","text":"inner"}]}}))
                .is_empty()
        );
    }

    #[test]
    fn a_result_says_how_full_the_context_is() {
        let mut claude = Claude::default();
        claude.read(&json!({"type":"assistant","message":{"id":"m","content":[],"usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":0}}}));
        let steps = claude.read(&json!({"type":"result","modelUsage":{"x":{"contextWindow":400}}}));
        assert!(matches!(steps[0], Step::Context(25)));
        assert!(matches!(steps[1], Step::TurnEnded { error: None, .. }));
    }
}
