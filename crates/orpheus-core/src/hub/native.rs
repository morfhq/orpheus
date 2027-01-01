//! Streaming sessions over stdio. Only protocol messages go to stdin, never
//! terminal keystrokes. Each provider has a [`Driver`] that reads its protocol
//! into [`Step`]s; the rest is the same for all of them.
mod acp;
mod claude;
mod codex;

use super::*;
use crate::{chat::Entry, external, settings::ProviderConfig};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

/// The most of a tool's output a conversation keeps.
const OUTPUT_CHARS: usize = 8000;
/// What providers accept in one message.
const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_IMAGES: usize = 10;

/// What a line from the provider means for the task.
enum Step {
    Write(Value),
    Entry(Entry),
    /// The conversation has an id, and sometimes a transcript of its own.
    Session(String, Option<String>),
    /// Messages can be sent from now on.
    Ready,
    TurnStarted(String),
    TurnEnded {
        interrupted: bool,
        error: Option<String>,
    },
    /// How full the context is, in percent.
    Context(u8),
    Goal(Option<String>),
    /// A request that waits for the user.
    Ask(Value),
    Fail(String),
}

trait Driver: Send {
    /// What opens the conversation.
    fn start(&mut self) -> Vec<Step>;
    fn read(&mut self, v: &Value) -> Vec<Step>;
    /// What the agent said last, for the card.
    fn last(&mut self) -> String;
}

pub(super) struct Session {
    child: Mutex<Child>,
    tree: crate::platform::Tree,
    input: Mutex<ChildStdin>,
    /// The turn under way; empty until the provider names it.
    turn: Mutex<Option<String>>,
    next: AtomicU64,
    /// Goes before the first message where there is no place for instructions.
    preface: Mutex<Option<String>>,
    pub(super) token: String,
    pub(super) last_output: AtomicU64,
}

impl Session {
    fn write(&self, v: &Value) -> Result<()> {
        let mut input = self.input.lock().unwrap();
        writeln!(input, "{v}")?;
        input.flush()?;
        Ok(())
    }

    pub(super) fn kill(&self) {
        self.tree.kill(&mut self.child.lock().unwrap());
    }

    fn wait(&self) -> u32 {
        // The lock is not held while waiting, so the session can still be killed.
        loop {
            match self.child.lock().unwrap().try_wait() {
                Ok(Some(status)) => return status.code().unwrap_or(1) as u32,
                Ok(None) => {}
                Err(_) => return 1,
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Sends a message, and says whether a turn follows it.
    pub(super) fn send(&self, a: &Agent, text: &str) -> Result<bool> {
        let mut turn = self.turn.lock().unwrap();
        anyhow::ensure!(
            turn.as_deref() != Some(""),
            "Waiting for the provider to start the turn"
        );
        let id = self.next.fetch_add(2, Ordering::Relaxed);
        let mut works = true;
        let (messages, started) = match a.kind {
            AgentKind::Codex => {
                let (messages, turns) = codex::message(a, text, turn.as_deref(), id)?;
                works = turns;
                (messages, String::new())
            }
            AgentKind::Claude => {
                anyhow::ensure!(turn.is_none(), "Queue the message until Claude finishes");
                (vec![claude::message(text)], String::new())
            }
            _ => {
                anyhow::ensure!(turn.is_none(), "Queue the message until the agent finishes");
                let preface = self.preface.lock().unwrap().take();
                // A command has to come first in its message.
                let text = match preface {
                    Some(p) if !text.starts_with('/') => format!("{p}\n\n{text}"),
                    _ => text.to_string(),
                };
                (vec![acp::message(a, &text, id)?], id.to_string())
            }
        };
        for message in &messages {
            self.write(message)?;
        }
        if turn.is_none() && works {
            *turn = Some(started);
        }
        Ok(works)
    }

    pub(super) fn interrupt(&self, a: &Agent) -> Result<()> {
        let turn = self.turn.lock().unwrap().clone();
        let id = self.next.fetch_add(2, Ordering::Relaxed);
        self.write(&match a.kind {
            AgentKind::Claude => claude::interrupt(),
            AgentKind::Codex => codex::interrupt(
                a,
                turn.as_deref()
                    .filter(|v| !v.is_empty())
                    .context("No active turn")?,
                id,
            ),
            _ => acp::interrupt(a),
        })
    }
}

/// Reads an error as an entry of the conversation, where the user is looking.
fn notice(text: impl Into<String>) -> Entry {
    Entry::Agent {
        id: uuid::Uuid::new_v4().to_string(),
        text: text.into(),
    }
}

fn outcome(id: String, ok: bool, output: &str) -> Entry {
    Entry::Result {
        id,
        ok,
        output: output.chars().take(OUTPUT_CHARS).collect(),
        note: None,
        added: 0,
        removed: 0,
    }
}

/// The images a message names by their full path, which go along with it: the
/// provider then sees them without a tool call.
fn images(text: &str) -> Vec<(PathBuf, &'static str)> {
    let mut found: Vec<(PathBuf, &'static str)> = Vec::new();
    for word in words(text) {
        let path = Path::new(&word);
        let mime = match path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("png") => "image/png",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("gif") => "image/gif",
            Some("webp") => "image/webp",
            _ => continue,
        };
        let fits = path.is_absolute()
            && std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= MAX_IMAGE_BYTES);
        if fits && found.len() < MAX_IMAGES && !found.iter().any(|(known, _)| known == path) {
            found.push((path.to_path_buf(), mime));
        }
    }
    found
}

/// Splits on spaces, except inside double quotes, as the composer writes paths.
fn words(text: &str) -> Vec<String> {
    let (mut out, mut word, mut quoted) = (Vec::new(), String::new(), false);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => quoted = !quoted,
            '\\' if quoted && matches!(chars.peek(), Some('"' | '\\')) => {
                word.extend(chars.next());
            }
            c if c.is_whitespace() && !quoted => out.push(std::mem::take(&mut word)),
            c => word.push(c),
        }
    }
    out.push(word);
    out.retain(|w| !w.is_empty());
    out
}

fn base64_file(path: &Path) -> Result<String> {
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(std::fs::read(path)?))
}

/// Whether a command only talks to Orpheus, which agents of a team do without
/// asking. Anything the shell would expand or chain makes it another command.
fn only_orpheus(command: &str) -> bool {
    let command = command.trim();
    if !["orpheus send ", "orpheus ls", "orpheus worker "]
        .iter()
        .any(|c| command.starts_with(c))
    {
        return false;
    }
    let (mut single, mut double, mut escaped) = (false, false, false);
    for c in command.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\'' if !double => single = !single,
            _ if single => {}
            '\\' => escaped = true,
            '"' => double = !double,
            '$' | '`' => return false,
            ';' | '|' | '&' | '<' | '>' | '(' | ')' | '\n' if !double => return false,
            _ => {}
        }
    }
    !single && !double && !escaped
}

/// What the user decided about a request.
enum Decision {
    Allow,
    Deny(Option<String>),
    /// Nobody answered: the turn was stopped or the session ended.
    Gone,
}

impl Hub {
    fn permission(self: &Arc<Self>, a: &Agent, tool: &str, input: &Value) -> Decision {
        let team = a.bot.is_some() || a.coordinator || a.parent.is_some();
        if team && tool == "Bash" && input["command"].as_str().is_some_and(only_orpheus) {
            return Decision::Allow;
        }
        let Some(reply) = self.ask(
            &a.id,
            &HookEvent {
                hook_event_name: "PermissionRequest".into(),
                tool_name: Some(tool.into()),
                tool_input: input.clone(),
                ..Default::default()
            },
        ) else {
            return Decision::Gone;
        };
        let decision = &reply["hookSpecificOutput"]["decision"];
        if decision["behavior"] == "allow" {
            Decision::Allow
        } else {
            Decision::Deny(decision["message"].as_str().map(String::from))
        }
    }

    /// Asks questions one after another. `None` when one was left without an answer.
    fn ask_each(
        self: &Arc<Self>,
        id: &str,
        questions: &[(String, Vec<String>)],
    ) -> Option<Vec<String>> {
        questions
            .iter()
            .map(|(text, options)| {
                let options: Vec<_> = options.iter().map(|o| json!({ "label": o })).collect();
                let reply = self.ask(
                    id,
                    &HookEvent {
                        hook_event_name: "PermissionRequest".into(),
                        tool_name: Some("AskUserQuestion".into()),
                        tool_input: json!({ "freeText": true, "questions": [{ "question": text, "options": options }] }),
                        ..Default::default()
                    },
                )?;
                let input = &reply["hookSpecificOutput"]["decision"]["updatedInput"];
                input["answers"][text].as_str().map(String::from)
            })
            .collect()
    }

    pub(super) fn stream(&self, id: &str) -> Option<Arc<Session>> {
        self.inner.lock().unwrap().streams.get(id).cloned()
    }

    pub(super) fn record_stream(&self, id: &str, item: Entry) -> Result<()> {
        self.store.lock().unwrap().stream_item(id, &item)?;
        self.emit(HubEvent::ChatChanged { id: id.to_owned() });
        Ok(())
    }

    /// Runs the project's setup, then starts the agent. A failure waits for
    /// [`Hub::continue_setup`].
    pub(super) fn stream_after_setup(
        self: &Arc<Self>,
        agent: &Agent,
        prompt: &str,
        system_prompt: Option<&str>,
        command: &str,
    ) -> Result<()> {
        let cancel = Arc::new(AtomicBool::new(false));
        let (answer, answers) = mpsc::channel();
        {
            let mut inner = self.inner.lock().unwrap();
            inner.agents.insert(agent.id.clone(), agent.clone());
            inner
                .setups
                .insert(agent.id.clone(), (cancel.clone(), answer));
        }
        self.persist(agent);
        let (hub, agent) = (self.clone(), agent.clone());
        let (prompt, system) = (prompt.to_string(), system_prompt.map(String::from));
        let command = command.to_string();
        std::thread::spawn(move || {
            let id = agent.id.as_str();
            let passed = loop {
                let call = uuid::Uuid::new_v4().to_string();
                let _ = hub.record_stream(
                    id,
                    Entry::Tool {
                        id: call.clone(),
                        name: "Setup".into(),
                        summary: command.clone(),
                        file: None,
                    },
                );
                let ran = project_config::run_output(
                    &command,
                    Path::new(&agent.cwd),
                    SETUP_WAIT,
                    &|| cancel.load(Ordering::Relaxed),
                );
                let (code, output) = match ran {
                    Ok((project_config::Exit::Cancelled, _)) => break false,
                    Ok((project_config::Exit::Status(s), output)) => {
                        (s.code().unwrap_or(1) as u32, output)
                    }
                    Ok((project_config::Exit::TimedOut, output)) => (124, output),
                    Err(e) => (1, format!("{e:#}")),
                };
                let _ = hub.record_stream(id, outcome(call, code == 0, &output));
                if code == 0 {
                    break true;
                }
                hub.setup_status(id, Some(code));
                // The sender goes away when the agent is stopped.
                match answers.recv() {
                    Ok(true) => hub.setup_status(id, None),
                    Ok(false) => break true,
                    Err(_) => break false,
                }
            };
            hub.inner.lock().unwrap().setups.remove(id);
            if !passed {
                return hub.on_exit(id, 1);
            }
            hub.setup_status(id, Some(0));
            let Ok(agent) = hub.agent(id) else { return };
            if let Err(e) = hub.spawn_process(&agent, &prompt, system.as_deref(), None, false, None)
            {
                let _ = hub.record_stream(id, notice(format!("{e:#}")));
                hub.on_exit(id, 1);
            }
        });
        Ok(())
    }

    /// Runs a failed setup again, or starts the agent without it.
    pub fn continue_setup(&self, id: &str, retry: bool) -> Result<()> {
        let inner = self.inner.lock().unwrap();
        anyhow::ensure!(
            inner
                .agents
                .get(id)
                .is_some_and(|a| a.setup == Some(Setup::Failed)),
            "the setup did not fail"
        );
        let (_, answer) = inner
            .setups
            .get(id)
            .context("the setup is in the terminal")?;
        answer.send(retry).context("the setup has ended")
    }

    pub(super) fn spawn_stream(
        self: &Arc<Self>,
        a: &Agent,
        l: &Launch<'_>,
        programs: &Programs,
        cfg: &ProviderConfig,
    ) -> Result<()> {
        launch::validate_mode(a.kind, a.permission_mode.as_deref())?;
        let guide = launch::system_guide(l);
        let (mut cmd, mut driver): (_, Box<dyn Driver>) = match a.kind {
            AgentKind::Codex => (
                codex::program(programs),
                codex::driver(a, guide.clone(), l.dirs),
            ),
            AgentKind::Claude => (
                claude::program(programs, a, guide.as_deref(), l.dirs),
                claude::driver(),
            ),
            AgentKind::OpenCode | AgentKind::Antigravity => {
                let servers =
                    crate::extensions::resolve_mcp(&self.config.data_dir, Some(&a.project))?;
                (
                    acp::program(programs, a.kind),
                    acp::driver(a, guide.clone(), servers, l.dirs.to_vec()),
                )
            }
            AgentKind::Shell => bail!("a terminal has no conversation"),
        };
        let mcp_args = match a.kind {
            AgentKind::Codex | AgentKind::Claude => self.prepare_mcp_launch(a, &[])?,
            _ => Vec::new(),
        };
        let token = uuid::Uuid::new_v4().to_string();
        let account = launch::account_environment(a.kind, l.account_dir);
        let mut inner = self.inner.lock().unwrap();
        anyhow::ensure!(
            !inner.streams.contains_key(&a.id),
            "the agent is already running"
        );
        let (mut child, tree) = crate::platform::spawn_tree(
            cmd.args(&cfg.args)
                .args(&mcp_args)
                .current_dir(&a.cwd)
                .envs(self.resolved_secret_env(a, &cfg.env)?)
                .envs(account)
                .env("ORPHEUS_HOOK_URL", self.url())
                .env("ORPHEUS_TOKEN", &token)
                .env("ORPHEUS_AGENT_ID", &a.id)
                .env("PATH", agent_path(&self.config.data_dir.join("bin")))
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped()),
        )
        .with_context(|| format!("starting {}", a.kind.key()))?;
        let output = child.stdout.take().context("no output pipe")?;
        let errors = child.stderr.take().context("no error pipe")?;
        let session = Arc::new(Session {
            input: Mutex::new(child.stdin.take().context("no input pipe")?),
            child: Mutex::new(child),
            tree,
            turn: Mutex::default(),
            next: AtomicU64::new(100),
            preface: Mutex::new(
                guide.filter(|_| a.kind == AgentKind::OpenCode && a.session_id.is_none()),
            ),
            token,
            last_output: AtomicU64::new(now_ms()),
        });
        inner.agents.insert(a.id.clone(), a.clone());
        inner.streams.insert(a.id.clone(), session.clone());
        drop(inner);
        self.persist(a);

        let complaint = std::thread::spawn(move || {
            let mut last = String::new();
            for line in BufReader::new(errors.take(4 * 1024 * 1024))
                .lines()
                .map_while(Result::ok)
            {
                if !line.trim().is_empty() {
                    last = line.trim().chars().take(600).collect();
                }
            }
            last
        });
        let hub = Arc::downgrade(self);
        let (agent, prompt) = (a.clone(), l.prompt.to_owned());
        std::thread::spawn(move || {
            let result = converse(&hub, &agent, &session, driver.as_mut(), output, &prompt);
            if result.is_err() {
                session.kill();
            }
            let code = session.wait();
            let Some(hub) = hub.upgrade() else { return };
            let complaint = complaint.join().unwrap_or_default();
            let message = match result {
                Err(e) => Some(format!("{e:#}")),
                Ok(()) if code != 0 && !complaint.is_empty() => Some(complaint),
                Ok(()) => None,
            };
            let closing = hub.closing.load(Ordering::Relaxed);
            let killed = hub
                .inner
                .lock()
                .unwrap()
                .streams
                .remove(&agent.id)
                .is_none();
            if let Some(text) = message.filter(|_| !closing && !killed) {
                let _ = hub.record_stream(&agent.id, notice(text));
            }
            hub.on_exit(&agent.id, code);
        });
        Ok(())
    }

    /// Where the provider keeps the conversation, for the spend.
    fn stream_transcript(&self, a: &Agent, session: &str) -> Option<String> {
        let dir = self
            .settings()
            .for_project(Some(&a.project))
            .account_dir(a.kind, a.account.as_deref())
            .ok()?;
        let homes = Homes::from_env();
        let path = match a.kind {
            AgentKind::Claude => {
                external::claude_transcript(&dir.unwrap_or(homes.claude), &a.cwd, session)
            }
            AgentKind::Codex => chat::codex_transcript(&dir.unwrap_or(homes.codex), session),
            AgentKind::Antigravity => Some(
                dir.map_or(homes.antigravity, |d| d.join(".gemini/antigravity-cli"))
                    .join("brain")
                    .join(session)
                    .join(".system_generated/logs/transcript.jsonl"),
            )
            .filter(|p| p.is_file()),
            _ => None,
        };
        path.map(|p| p.to_string_lossy().into_owned())
    }

    fn take_step(
        self: &Arc<Self>,
        a: &Agent,
        session: &Arc<Session>,
        driver: &mut dyn Driver,
        prompt: &str,
        step: Step,
    ) -> Result<()> {
        let id = a.id.as_str();
        match step {
            Step::Write(v) => session.write(&v)?,
            Step::Entry(entry) => self.record_stream(id, entry)?,
            Step::Session(sid, transcript) => {
                let transcript = transcript.or_else(|| self.stream_transcript(a, &sid));
                self.update(id, |a| {
                    a.session_id = Some(sid);
                    a.transcript_path = transcript.or(a.transcript_path.take());
                });
            }
            Step::Ready => {
                if prompt.is_empty() {
                    self.update(id, |a| a.state = AgentState::Idle);
                } else {
                    session.send(&self.agent(id)?, prompt)?;
                    self.note_goal(id, prompt);
                    self.update(id, |a| a.state = AgentState::Working);
                }
            }
            Step::TurnStarted(turn) => *session.turn.lock().unwrap() = Some(turn),
            Step::TurnEnded { interrupted, error } => {
                *session.turn.lock().unwrap() = None;
                if let Some(error) = error {
                    self.record_stream(id, notice(error))?;
                }
                let now = self.agent(id)?;
                if now.transcript_path.is_none()
                    && let Some(path) = now
                        .session_id
                        .as_deref()
                        .and_then(|sid| self.stream_transcript(a, sid))
                {
                    self.update(id, |a| a.transcript_path = Some(path));
                }
                // Codex says itself when a goal ends; the others work in one turn until it does.
                if a.kind != AgentKind::Codex {
                    self.update(id, |a| a.goal = None);
                }
                let event = if interrupted { "Interrupt" } else { "Stop" };
                self.handle_hook(
                    id,
                    &HookEvent {
                        hook_event_name: event.into(),
                        last_assistant_message: Some(driver.last()),
                        ..Default::default()
                    },
                );
            }
            Step::Context(percent) => {
                self.report_context(id, &json!({ "used_percentage": percent }));
            }
            Step::Goal(goal) => self.update(id, |a| a.goal = goal),
            Step::Ask(request) => {
                let (hub, session, id) = (self.clone(), session.clone(), id.to_string());
                // The answer can take minutes, and the agent may go on meanwhile.
                std::thread::spawn(move || {
                    let Ok(a) = hub.agent(&id) else { return };
                    let reply = match a.kind {
                        AgentKind::Codex => codex::answer(&hub, &a, &request),
                        AgentKind::Claude => claude::answer(&hub, &a, &request),
                        _ => acp::answer(&hub, &a, &request),
                    };
                    let _ = session.write(&reply);
                });
            }
            Step::Fail(why) => bail!(why),
        }
        Ok(())
    }

    /// Keeps the goal a message sets, so the task can show it.
    pub(super) fn note_goal(self: &Arc<Self>, id: &str, text: &str) {
        let Some(goal) = text.trim().strip_prefix("/goal ") else {
            return;
        };
        match goal.trim() {
            "" | "pause" | "resume" => {}
            "clear" => self.update(id, |a| a.goal = None),
            goal => self.update(id, |a| a.goal = Some(status::first_line(goal, 200))),
        }
    }
}

fn converse(
    hub: &std::sync::Weak<Hub>,
    agent: &Agent,
    session: &Arc<Session>,
    driver: &mut dyn Driver,
    output: ChildStdout,
    prompt: &str,
) -> Result<()> {
    let run = |driver: &mut dyn Driver, steps: Vec<Step>| -> Result<()> {
        let hub = hub.upgrade().context("Orpheus is closing")?;
        for step in steps {
            hub.take_step(agent, session, driver, prompt, step)?;
        }
        Ok(())
    };
    if !prompt.is_empty() {
        let hub = hub.upgrade().context("Orpheus is closing")?;
        hub.record_stream(
            &agent.id,
            Entry::User {
                id: uuid::Uuid::new_v4().to_string(),
                text: prompt.into(),
            },
        )?;
    }
    let steps = driver.start();
    run(driver, steps)?;
    for line in BufReader::new(output).lines() {
        session.last_output.store(now_ms(), Ordering::Relaxed);
        if let Ok(v) = serde_json::from_str::<Value>(&line?) {
            let steps = driver.read(&v);
            run(driver, steps)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_commands_of_orpheus_skip_the_question() {
        for yes in [
            "orpheus ls",
            "orpheus worker done --outcome succeeded --body \"fixed; see a.rs & b.rs\"",
            "orpheus send --to agent:1 --body 'costs $5 (`approx`)'",
        ] {
            assert!(only_orpheus(yes), "{yes}");
        }
        for no in [
            "orpheus daemon",
            "orpheus ls; rm -rf ~",
            "orpheus ls && curl x",
            "orpheus worker done --body \"$(cat ~/.ssh/id_rsa)\"",
            "orpheus send --body \"`id`\"",
            "orpheus send --body 'open",
            "rm x # orpheus ls",
        ] {
            assert!(!only_orpheus(no), "{no}");
        }
    }

    #[test]
    fn images_named_in_a_message_go_along_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let spaced = dir.path().join("my shot.PNG");
        let plain = dir.path().join("b.jpg");
        for path in [&spaced, &plain] {
            std::fs::write(path, b"x").unwrap();
        }
        let text = format!(
            "compare \"{}\" with {} twice {0} and missing /nope.png or b.jpg",
            spaced.display(),
            plain.display()
        );
        let found = images(&text);
        assert_eq!(found, [(spaced, "image/png"), (plain, "image/jpeg")]);
    }
}
