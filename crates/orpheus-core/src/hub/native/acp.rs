//! The Agent Client Protocol, which Antigravity and OpenCode speak.
use super::*;
use crate::extensions::McpServerDef;

fn request(id: u64, method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
}

pub(super) fn program(programs: &Programs, kind: AgentKind) -> Command {
    let mut c = crate::platform::command(match kind {
        AgentKind::OpenCode => &programs.opencode,
        _ => &programs.antigravity,
    });
    c.arg("acp");
    c
}

pub(super) fn message(a: &Agent, text: &str, id: u64) -> Result<Value> {
    let session = a
        .session_id
        .as_ref()
        .context("Waiting for the agent's session")?;
    let mut prompt = vec![json!({ "type": "text", "text": text })];
    for (path, mime) in images(text) {
        if let Ok(data) = base64_file(&path) {
            prompt.push(json!({ "type": "image", "mimeType": mime, "data": data }));
        }
    }
    Ok(request(
        id,
        "session/prompt",
        json!({ "sessionId": session, "prompt": prompt }),
    ))
}

pub(super) fn interrupt(a: &Agent) -> Value {
    json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": a.session_id } })
}

pub(super) fn answer(hub: &Arc<Hub>, a: &Agent, v: &Value) -> Value {
    let reply = |result: Value| json!({ "jsonrpc": "2.0", "id": v["id"], "result": result });
    if v["method"] != "session/request_permission" {
        return json!({ "jsonrpc": "2.0", "id": v["id"], "error": { "code": -32601, "message": "Unsupported request" } });
    }
    let call = &v["params"]["toolCall"];
    let options: Vec<Value> = v["params"]["options"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let of = |kind: &str| options.iter().find(|o| o["kind"] == kind);
    let allowing = options.iter().filter(|o| o["kind"] == "allow_once").count();
    let chosen = if allowing > 1 || of("reject_once").or(of("reject_always")).is_none() {
        // More than yes or no: the names of the options say what each one does.
        let names: Vec<String> = options
            .iter()
            .filter_map(|o| o["name"].as_str().map(String::from))
            .collect();
        let text = call["title"].as_str().unwrap_or("What should I do?");
        let answer = hub.ask_each(&a.id, &[(text.to_string(), names)]);
        answer
            .and_then(|a| a.into_iter().next())
            .and_then(|a| options.iter().find(|o| o["name"] == a.as_str()))
    } else {
        let (tool, input) = permission(call);
        // OpenCode has no mode that stops asking, so its "auto" is answered here.
        let auto = a.kind == AgentKind::OpenCode && a.permission_mode.as_deref() == Some("auto");
        let decision = if auto {
            Decision::Allow
        } else {
            hub.permission(a, &tool, &input)
        };
        match decision {
            Decision::Allow => of("allow_once").or(of("allow_always")),
            Decision::Deny(why) => {
                // The protocol has no room for a reason: it goes as the next message.
                if let Some(why) = why.filter(|w| w != "The user denied it.") {
                    let _ = hub.outbox(&a.id, "queue", None, Some(why));
                }
                of("reject_once").or(of("reject_always"))
            }
            Decision::Gone => None,
        }
    };
    reply(json!({ "outcome": match chosen {
        Some(option) => json!({ "outcome": "selected", "optionId": option["optionId"] }),
        None => json!({ "outcome": "cancelled" }),
    } }))
}

/// What a call is named, and what it is asked about with.
fn permission(call: &Value) -> (String, Value) {
    match command(call) {
        Some(command) => ("Bash".into(), json!({ "command": command })),
        None => {
            let title = call["title"].as_str().unwrap_or("a tool").to_string();
            let input = call
                .get("rawInput")
                .filter(|v| !v.is_null())
                .unwrap_or(&call["content"]);
            (title, input.clone())
        }
    }
}

fn command(call: &Value) -> Option<&str> {
    let input = &call["rawInput"];
    input["command"]
        .as_str()
        .or_else(|| input["CommandLine"].as_str())
        .or_else(|| call["title"].as_str().filter(|_| call["kind"] == "execute"))
}

/// A choice of the session, such as its model.
#[derive(Clone, Copy, PartialEq)]
enum Setting {
    Model,
    Effort,
    Mode,
}

impl Setting {
    fn category(self) -> &'static str {
        match self {
            Setting::Model => "model",
            Setting::Effort => "thought_level",
            Setting::Mode => "mode",
        }
    }
}

const INITIALIZE: u64 = 1;
const OPEN: u64 = 2;
/// Of the choices made before the first message.
const SETUP: u64 = 10;
/// Our own messages come after these.
const FIRST_MESSAGE: u64 = 100;

struct Acp {
    cwd: String,
    guide: Option<String>,
    resume: Option<String>,
    servers: Vec<McpServerDef>,
    dirs: Vec<String>,
    session: Option<String>,
    /// Still to be set, last first.
    wanted: Vec<(Setting, String)>,
    setting: u64,
    options: Value,
    ready: bool,
    /// Calls seen so far: an update only says what changed.
    calls: HashMap<String, Value>,
    /// Text since the last call, when messages have no id.
    chunk: Option<String>,
    parts: HashMap<String, String>,
    last: String,
}

pub(super) fn driver(
    a: &Agent,
    guide: Option<String>,
    servers: Vec<McpServerDef>,
    dirs: Vec<String>,
) -> Box<dyn Driver> {
    let (model, effort) = match a.model.as_deref() {
        // Saved when Antigravity's models were listed once per level.
        Some(m) if a.kind == AgentKind::Antigravity => match crate::models::split_effort(m) {
            Some((base, level)) => (Some(base.to_string()), Some(level.to_string())),
            None => (Some(m.to_string()), a.effort.clone()),
        },
        m => (m.map(String::from), a.effort.clone()),
    };
    let mode = a
        .permission_mode
        .clone()
        .filter(|m| a.kind == AgentKind::Antigravity && m != "default");
    let wanted = [
        (Setting::Mode, mode),
        (Setting::Effort, effort),
        (Setting::Model, model),
    ];
    Box::new(Acp {
        cwd: a.cwd.clone(),
        guide,
        resume: a.session_id.clone(),
        servers,
        dirs,
        session: None,
        wanted: wanted
            .into_iter()
            .filter_map(|(s, v)| Some((s, v?)))
            .collect(),
        setting: SETUP,
        options: Value::Null,
        ready: false,
        calls: HashMap::new(),
        chunk: None,
        parts: HashMap::new(),
        last: String::new(),
    })
}

impl Acp {
    fn open(&self, caps: &Value) -> Value {
        let pairs = |map: &std::collections::BTreeMap<String, String>| {
            map.iter()
                .map(|(k, v)| json!({ "name": k, "value": v }))
                .collect::<Vec<_>>()
        };
        let http = caps["mcpCapabilities"]["http"] == true;
        let servers: Vec<Value> = self
            .servers
            .iter()
            .filter(|s| s.transport != "http" || http)
            .map(|s| {
                if s.transport == "http" {
                    json!({ "type": "http", "name": s.name, "url": s.url, "headers": pairs(&s.headers) })
                } else {
                    json!({ "name": s.name, "command": s.command, "args": s.args, "env": pairs(&s.env) })
                }
            })
            .collect();
        let mut params = json!({ "cwd": self.cwd, "mcpServers": servers });
        if let Some(guide) = &self.guide
            && caps["_meta"]["antigravity"]["systemPrompt"]["append"] == true
        {
            params["_meta"] = json!({ "antigravity": { "systemPrompt": { "append": guide } } });
        }
        if !self.dirs.is_empty() && caps["sessionCapabilities"]["additionalDirectories"].is_object()
        {
            params["additionalDirectories"] = json!(self.dirs);
        }
        let Some(session) = &self.resume else {
            return request(OPEN, "session/new", params);
        };
        params["sessionId"] = json!(session);
        // Loading repeats the whole conversation, which is already here.
        let resumes = caps["sessionCapabilities"]["resume"].is_object();
        request(
            OPEN,
            if resumes {
                "session/resume"
            } else {
                "session/load"
            },
            params,
        )
    }

    /// Sets the next choice that differs, and says when none is left.
    fn next_setting(&mut self) -> Vec<Step> {
        while let Some((setting, value)) = self.wanted.pop() {
            let option = self
                .options
                .as_array()
                .and_then(|options| options.iter().find(|o| o["category"] == setting.category()));
            let Some(option) = option else { continue };
            if option["currentValue"] == value.as_str() {
                continue;
            }
            // Options can come in groups.
            let offered = option["options"].as_array().into_iter().flatten().any(|o| {
                o["value"] == value.as_str()
                    || o["options"]
                        .as_array()
                        .is_some_and(|g| g.iter().any(|o| o["value"] == value.as_str()))
            });
            if !offered {
                if setting == Setting::Model {
                    return vec![Step::Fail(format!(
                        "The model {value} is not available. Pick another one to go on."
                    ))];
                }
                continue;
            }
            self.setting += 1;
            return vec![Step::Write(request(
                self.setting,
                "session/set_config_option",
                json!({ "sessionId": self.session, "configId": option["id"], "value": value }),
            ))];
        }
        self.ready = true;
        vec![Step::Ready]
    }

    fn response(&mut self, v: &Value) -> Vec<Step> {
        let id = v["id"].as_u64().unwrap_or_default();
        if v["error"].is_object() {
            let error = &v["error"];
            let details = error["data"]["details"]
                .as_str()
                .or_else(|| error["data"]["message"].as_str());
            let message = error["message"].as_str().unwrap_or("the request failed");
            let text = match details.filter(|d| *d != message) {
                Some(details) => format!("{message}: {details}"),
                None => message.to_string(),
            };
            if id >= FIRST_MESSAGE {
                return vec![Step::TurnEnded {
                    interrupted: false,
                    error: Some(text),
                }];
            }
            // -32000 is how the protocol asks to sign in.
            let hint = if error["code"] == -32000 {
                " Sign in under Settings → Providers."
            } else {
                ""
            };
            return vec![Step::Fail(format!("{text}.{hint}"))];
        }
        let result = &v["result"];
        match id {
            INITIALIZE => vec![Step::Write(self.open(&result["agentCapabilities"]))],
            OPEN => {
                let Some(session) = result["sessionId"]
                    .as_str()
                    .map(String::from)
                    .or_else(|| self.resume.clone())
                else {
                    return vec![Step::Fail("The agent did not open a session".into())];
                };
                self.options = result["configOptions"].clone();
                self.session = Some(session.clone());
                let mut steps = vec![Step::Session(session, None)];
                steps.extend(self.next_setting());
                steps
            }
            id if id >= FIRST_MESSAGE => {
                self.chunk = None;
                self.parts.clear();
                let error = match result["stopReason"].as_str() {
                    Some("max_tokens") => Some("The answer reached the length limit."),
                    Some("max_turn_requests") => Some("The agent reached its limit of steps."),
                    Some("refusal") => Some("The model declined to go on."),
                    _ => None,
                };
                vec![Step::TurnEnded {
                    interrupted: result["stopReason"] == "cancelled",
                    error: error.map(String::from),
                }]
            }
            _ => {
                if result["configOptions"].is_array() {
                    self.options = result["configOptions"].clone();
                }
                self.next_setting()
            }
        }
    }

    fn call(&mut self, update: &Value) -> Vec<Step> {
        let Some(id) = update["toolCallId"].as_str().map(String::from) else {
            return Vec::new();
        };
        self.chunk = None;
        let known = self.calls.entry(id.clone()).or_insert_with(|| json!({}));
        let before = entry(&id, known);
        for key in [
            "title",
            "kind",
            "name",
            "locations",
            "rawInput",
            "content",
            "rawOutput",
        ] {
            if let Some(value) = update.get(key).filter(|v| !v.is_null()) {
                known[key] = value.clone();
            }
        }
        let now = entry(&id, known);
        let mut steps = Vec::new();
        if before != now {
            steps.push(Step::Entry(now));
        }
        let status = update["status"].as_str();
        if matches!(status, Some("completed" | "failed")) {
            let call = self.calls.remove(&id).unwrap_or_default();
            steps.push(Step::Entry(finished(
                id,
                &call,
                status == Some("completed"),
            )));
        }
        steps
    }
}

fn entry(id: &str, call: &Value) -> Entry {
    let kind = call["kind"].as_str().unwrap_or_default();
    let title = call["title"].as_str().unwrap_or_default();
    let name = match kind {
        "execute" => "Bash",
        "read" => "Read",
        "edit" | "delete" | "move" => "Edit",
        "search" => "Grep",
        "fetch" => "WebFetch",
        _ => call["name"]
            .as_str()
            .filter(|n| !n.is_empty())
            .unwrap_or(title),
    };
    let summary = command(call).unwrap_or(title);
    Entry::Tool {
        id: id.into(),
        name: name.into(),
        summary: status::first_line(summary, 300),
        file: matches!(kind, "read" | "edit" | "delete" | "move")
            .then(|| call["locations"][0]["path"].as_str().map(String::from))
            .flatten(),
    }
}

fn finished(id: String, call: &Value, ok: bool) -> Entry {
    let (mut output, mut more, mut less) = (Vec::new(), 0, 0);
    for part in call["content"].as_array().into_iter().flatten() {
        if let Some(text) = part["content"]["text"].as_str() {
            output.push(text.to_string());
        } else if part["type"] == "diff" {
            let (old, new) = (
                part["oldText"].as_str().unwrap_or_default(),
                part["newText"].as_str().unwrap_or_default(),
            );
            let (added, removed) = crate::git_diff::changed_lines(old, new);
            more += added;
            less += removed;
        }
    }
    let mut result = outcome(id, ok, &output.join("\n"));
    if let Entry::Result { added, removed, .. } = &mut result {
        (*added, *removed) = (more, less);
    }
    result
}

impl Driver for Acp {
    fn start(&mut self) -> Vec<Step> {
        vec![Step::Write(request(
            INITIALIZE,
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                "clientInfo": { "name": "orpheus", "version": env!("CARGO_PKG_VERSION") },
            }),
        ))]
    }

    fn read(&mut self, v: &Value) -> Vec<Step> {
        let Some(method) = v["method"].as_str() else {
            return self.response(v);
        };
        if v.get("id").is_some() {
            return vec![Step::Ask(v.clone())];
        }
        // A session that is loaded tells its past again first.
        if method != "session/update" || !self.ready {
            return Vec::new();
        }
        let update = &v["params"]["update"];
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                let Some(text) = update["content"]["text"].as_str() else {
                    return Vec::new();
                };
                let id = update["messageId"].as_str().map_or_else(
                    || {
                        self.chunk
                            .get_or_insert_with(|| uuid::Uuid::new_v4().to_string())
                            .clone()
                    },
                    String::from,
                );
                let whole = self.parts.entry(id.clone()).or_default();
                whole.push_str(text);
                self.last.clone_from(whole);
                let text = whole.clone();
                vec![Step::Entry(Entry::Agent { id, text })]
            }
            Some("tool_call" | "tool_call_update") => self.call(update),
            Some("usage_update") => {
                let (used, size) = (update["used"].as_u64(), update["size"].as_u64());
                used.zip(size.filter(|s| *s > 0))
                    .filter(|(used, _)| *used > 0)
                    .map(|(used, size)| Step::Context((used * 100 / size).min(100) as u8))
                    .into_iter()
                    .collect()
            }
            Some("config_option_update") => {
                self.options = update["configOptions"].clone();
                Vec::new()
            }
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

    fn agent(kind: &str, change: Value) -> Agent {
        let mut json = crate::test_support::agent_json(kind);
        for (key, value) in change.as_object().unwrap() {
            json[key] = value.clone();
        }
        serde_json::from_value(json).unwrap()
    }

    fn written(steps: &[Step]) -> Vec<&Value> {
        steps
            .iter()
            .filter_map(|s| match s {
                Step::Write(v) => Some(v),
                _ => None,
            })
            .collect()
    }

    fn option(category: &str, current: &str, values: &[&str]) -> Value {
        let options: Vec<_> = values.iter().map(|v| json!({ "value": v })).collect();
        json!({ "id": category, "category": category, "currentValue": current, "options": options })
    }

    #[test]
    fn a_session_opens_with_the_model_its_level_and_the_mode() {
        let a = agent(
            "antigravity",
            json!({ "model": "gemini-helium-low", "permission_mode": "plan" }),
        );
        let mut acp = driver(&a, Some("guide".into()), Vec::new(), Vec::new());
        assert_eq!(written(&acp.start())[0]["method"], "initialize");
        let caps = json!({ "_meta": { "antigravity": { "systemPrompt": { "append": true } } } });
        let steps = acp.read(&json!({ "id": 1, "result": { "agentCapabilities": caps } }));
        let open = written(&steps)[0];
        assert_eq!(open["method"], "session/new");
        assert_eq!(
            open["params"]["_meta"]["antigravity"]["systemPrompt"]["append"],
            "guide"
        );
        let options = |model: &str, level: &str| {
            json!([
                option("model", model, &["gemini-helium", "gemini-4-hydrogen"]),
                option("thought_level", level, &["low", "high"]),
                option("mode", "default", &["default", "plan"]),
            ])
        };
        let steps = acp.read(
            &json!({ "id": 2, "result": { "sessionId": "s", "configOptions": options("gemini-4-hydrogen", "high") } }),
        );
        assert!(matches!(&steps[0], Step::Session(s, None) if s == "s"));
        let mut set = vec![written(&steps)[0]["params"]["value"].clone()];
        let mut steps = acp.read(
            &json!({ "id": 11, "result": { "configOptions": options("gemini-helium", "high") } }),
        );
        while let Some(v) = written(&steps).first() {
            set.push(v["params"]["value"].clone());
            let id = v["id"].clone();
            steps = acp.read(&json!({ "id": id, "result": {} }));
        }
        assert_eq!(set, ["gemini-helium", "low", "plan"]);
        assert!(matches!(steps[0], Step::Ready));
    }

    #[test]
    fn a_model_that_is_gone_stops_the_start_instead_of_running_another() {
        let a = agent("opencode", json!({ "model": "x/gone" }));
        let mut acp = driver(&a, None, Vec::new(), Vec::new());
        let steps = acp.read(
            &json!({ "id": 2, "result": { "sessionId": "s", "configOptions": [option("model", "x/free", &["x/free"])] } }),
        );
        assert!(matches!(&steps[1], Step::Fail(why) if why.contains("x/gone")));
    }

    #[test]
    fn calls_and_text_become_entries_in_order() {
        let mut acp = driver(
            &agent("antigravity", json!({})),
            None,
            Vec::new(),
            Vec::new(),
        );
        acp.read(&json!({ "id": 2, "result": { "sessionId": "s" } }));
        let mut update = |u: Value| {
            acp.read(&json!({ "method": "session/update", "params": { "update": u } }))
                .into_iter()
                .filter_map(|s| match s {
                    Step::Entry(e) => Some(e),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        let say = |t: &str| json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": t } });
        let first = update(say("Look"));
        let same = update(say("ing"));
        let (Entry::Agent { id: a, .. }, Entry::Agent { id: b, text }) = (&first[0], &same[0])
        else {
            panic!()
        };
        assert!(a == b && text == "Looking");
        let started = update(
            json!({ "sessionUpdate": "tool_call", "toolCallId": "c", "title": "ls", "kind": "execute", "status": "in_progress", "rawInput": { "CommandLine": "ls -la" } }),
        );
        assert!(
            matches!(&started[0], Entry::Tool { name, summary, .. } if name == "Bash" && summary == "ls -la")
        );
        // Nothing new to show.
        assert!(
            update(json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "pending" }))
                .is_empty()
        );
        let ended = update(
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c", "status": "completed",
            "content": [{ "type": "content", "content": { "type": "text", "text": "a.rs" } },
                        { "type": "diff", "path": "a.rs", "oldText": "1\n2\n", "newText": "1\n3\n4\n" }] }),
        );
        assert!(
            matches!(&ended[0], Entry::Result { output, ok: true, added: 2, removed: 1, .. } if output == "a.rs")
        );
        let after = update(say("Done"));
        assert!(matches!(&after[0], Entry::Agent { id, text } if id != a && text == "Done"));
    }
}
