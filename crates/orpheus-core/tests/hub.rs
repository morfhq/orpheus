//! End-to-end hub with fake agents (a script in place of claude).

#[path = "support/credentials.rs"]
mod credentials;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use orpheus_core::agent::{CheckState, IssueRef};
use orpheus_core::automations::{Automation, RunStatus};
use orpheus_core::bots::BotSpec;
use orpheus_core::client::Client;
use orpheus_core::daemon;
use orpheus_core::launch::Programs;
use orpheus_core::merge::{Blocker, Method};
use orpheus_core::messages::{MessageKind, SendRequest};
use orpheus_core::platform::canonical;
use orpheus_core::question::Answer;
use orpheus_core::settings::Settings;
use orpheus_core::status::HookEvent;
use orpheus_core::test_support::{script, sh_path, shell, true_program};
use orpheus_core::{
    Agent, AgentState, Config, CreateAgent, Hub, HubEvent, RaceRequest, Runner, WorkerRequest,
    worktree,
};
use serde_json::json;

struct Fixture {
    dir: tempfile::TempDir,
    hub: Arc<Hub>,
    repo: PathBuf,
}

fn fixture() -> Fixture {
    fixture_with(|_| {})
}

/// `seed` writes into the data folder before the hub starts.
fn fixture_with(seed: impl FnOnce(&std::path::Path)) -> Fixture {
    credentials::install();
    let dir = tempfile::tempdir().unwrap();
    let root = canonical(dir.path()).unwrap();
    std::fs::create_dir_all(root.join("data")).unwrap();
    seed(&root.join("data"));
    let repo = root.join("repo");
    std::fs::create_dir(&repo).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test"],
        &["config", "commit.gpgsign", "false"],
        // A global `core.autocrlf` would rewrite the files these tests compare.
        &["config", "core.autocrlf", "false"],
    ] {
        worktree::git(&repo, args).unwrap();
    }
    std::fs::write(repo.join("a.txt"), "one\n").unwrap();
    worktree::git(&repo, &["add", "."]).unwrap();
    worktree::git(&repo, &["commit", "-q", "-m", "init"]).unwrap();

    // The fake agent echoes whatever it receives.
    let fake = root.join("fake-claude");
    script(&fake, "#!/bin/sh\nstty -echo\nexec cat\n");

    for name in ["dev", "reviewer"] {
        let bot = root.join("bots").join(name);
        std::fs::create_dir_all(&bot).unwrap();
        std::fs::write(bot.join("bot.json"), r#"{"agent":"claude"}"#).unwrap();
        std::fs::write(bot.join("SOUL.md"), format!("# {name}")).unwrap();
    }

    let hub = Hub::start(test_config(&root)).unwrap();
    Fixture { dir, hub, repo }
}

fn test_config(root: &Path) -> Config {
    Config {
        claude_home: root.join("claude"),
        data_dir: root.join("data"),
        bots_dir: root.join("bots"),
        worktrees_dir: root.join("worktrees"),
        cli_command: vec!["true".into()],
        programs: Programs {
            claude: root.join("fake-claude").to_string_lossy().into_owned(),
            codex: true_program(),
            shell: shell(),
            gh: root.join("gh").to_string_lossy().into_owned(),
            ..Programs::default()
        },
    }
}

fn event(name: &str) -> HookEvent {
    HookEvent {
        hook_event_name: name.into(),
        ..Default::default()
    }
}

fn terminal(hub: &Hub, id: &str) -> Arc<Mutex<Vec<u8>>> {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    hub.attach(
        id,
        Box::new(move |d| sink.lock().unwrap().extend_from_slice(d)),
    )
    .unwrap();
    seen
}

fn wait_for(what: &str, mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "waiting for {what}"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn contains(buf: &Mutex<Vec<u8>>, needle: &str) -> bool {
    String::from_utf8_lossy(&buf.lock().unwrap()).contains(needle)
}

fn new_dev(f: &Fixture, tree: bool) -> orpheus_core::Agent {
    f.hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            bot: Some("dev".into()),
            prompt: "Fix the login".into(),
            worktree: tree,
            ..Default::default()
        })
        .unwrap()
}

#[test]
fn worktree_and_diff() {
    let f = fixture();
    // A user setting that renames the prefixes the interface relies on.
    worktree::git(&f.repo, &["config", "diff.mnemonicPrefix", "true"]).unwrap();
    let a = new_dev(&f, true);
    assert_eq!(a.branch.as_deref(), Some("fix-login"));
    let tree = Path::new(a.worktree.as_deref().unwrap());
    assert!(tree.starts_with(canonical(f.dir.path()).unwrap().join("worktrees")));

    std::fs::write(tree.join("a.txt"), "two\n").unwrap();
    std::fs::write(tree.join("new.txt"), "x\ny\n").unwrap();
    let files = f.hub.diff_stats(&a.id).unwrap();
    assert_eq!(files.iter().map(|s| s.added).sum::<u32>(), 3);
    assert_eq!(files.iter().map(|s| s.removed).sum::<u32>(), 1);
    let patch = f.hub.diff_patch(&a.id).unwrap();
    assert!(patch.contains("diff --git a/a.txt b/a.txt"), "{patch}");

    // With uncommitted changes the worktree is not removed.
    assert!(f.hub.archive_agent(&a.id, true, false).is_err());
    assert!(tree.join("new.txt").exists());

    // A second agent with the same title gets another branch.
    let b = new_dev(&f, true);
    assert_eq!(b.branch.as_deref(), Some("fix-login-2"));
    f.hub.shutdown();
}

#[test]
fn question_and_reply_between_bots() {
    let f = fixture();
    let dev = new_dev(&f, false);
    f.hub.handle_hook(&dev.id, &event("UserPromptSubmit"));

    let question = f
        .hub
        .send(
            &dev.id,
            SendRequest {
                to: "bot:reviewer".into(),
                kind: MessageKind::Question,
                subject: "Review round 1".into(),
                body: "/tmp/x".into(),
                worktree: None,
            },
        )
        .unwrap();
    let reviewer = f.hub.agent(&question.to_agent).unwrap();
    assert_eq!(reviewer.bot.as_deref(), Some("reviewer"));
    assert_eq!(reviewer.title, "Review round 1");
    assert_eq!(
        f.hub.agent(&dev.id).unwrap().waiting_on.as_deref(),
        Some("bot:reviewer")
    );

    let dev_screen = terminal(&f.hub, &dev.id);
    f.hub.handle_hook(&reviewer.id, &event("UserPromptSubmit"));
    let reply = SendRequest {
        kind: MessageKind::Reply,
        body: "APPROVED".into(),
        ..Default::default()
    };
    f.hub.send(&reviewer.id, reply).unwrap();

    // The dev is still working: the reply waits for the end of the turn.
    std::thread::sleep(Duration::from_millis(200));
    assert!(!contains(&dev_screen, "APPROVED"));
    f.hub.handle_hook(&dev.id, &event("Stop"));
    wait_for("the reply in the dev terminal", || {
        contains(&dev_screen, "APPROVED")
    });
    let dev_now = f.hub.agent(&dev.id).unwrap();
    assert_eq!(dev_now.state, AgentState::Working);
    assert_eq!(dev_now.waiting_on, None);

    // The second round reuses the same reviewer session.
    let again = f
        .hub
        .send(
            &dev.id,
            SendRequest {
                to: "bot:reviewer".into(),
                kind: MessageKind::Question,
                body: "round 2".into(),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(again.to_agent, reviewer.id);
    assert_eq!(again.thread, question.thread);
    f.hub.shutdown();
}

#[test]
fn rejects_bad_requests() {
    let f = fixture();
    let dev = new_dev(&f, false);
    let send = |to: &str, kind, body: &str| {
        f.hub.send(
            &dev.id,
            SendRequest {
                to: to.into(),
                kind,
                body: body.into(),
                ..Default::default()
            },
        )
    };
    assert!(send("bot:../x", MessageKind::Question, "hi").is_err());
    assert!(send("bot:reviewer", MessageKind::Reply, "hi").is_err());
    assert!(send("bot:reviewer", MessageKind::Question, "  ").is_err());
    assert!(send("someone", MessageKind::Note, "hi").is_err());
    f.hub.shutdown();
}

#[test]
fn hook_server_requires_the_token() {
    let f = fixture();
    let _ = new_dev(&f, false);
    let addr = f.hub.url().trim_start_matches("http://").to_string();
    let mut stream = std::net::TcpStream::connect(addr).unwrap();
    use std::io::{Read, Write};
    stream
        .write_all(b"GET /agents HTTP/1.1\r\nHost: x\r\nConnection: close\r\nAuthorization: Bearer wrong\r\n\r\n")
        .unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    assert!(response.starts_with("HTTP/1.1 401"), "{response}");
    f.hub.shutdown();
}

fn request(tool: &str, input: serde_json::Value) -> HookEvent {
    HookEvent {
        tool_name: Some(tool.into()),
        tool_input: input,
        ..event("PermissionRequest")
    }
}

#[test]
fn permission_is_answered_through_the_hook() {
    let f = fixture();
    let a = new_dev(&f, false);
    let hub = f.hub.clone();
    let id = a.id.clone();
    let hook = std::thread::spawn(move || {
        hub.ask(
            &id,
            &request("Bash", serde_json::json!({ "command": "make deploy" })),
        )
    });
    wait_for("the question", || {
        f.hub.agent(&a.id).unwrap().question.is_some()
    });
    let now = f.hub.agent(&a.id).unwrap();
    assert_eq!(now.state, AgentState::NeedsYou);
    let q = now.question.unwrap();
    assert_eq!(q.detail, "make deploy");
    // Old clients requested a notification. It must not be delivered as a reply.
    f.hub
        .provide_secret(&a.id, "DEMO", "fixture", "", true)
        .unwrap();
    let pending = f.hub.agent(&a.id).unwrap();
    assert_eq!(pending.state, AgentState::NeedsYou);
    assert_eq!(pending.question.unwrap().id, q.id);

    let answer = |id: &str| Answer {
        question_id: id.into(),
        allow: Some(true),
        ..Default::default()
    };
    assert!(f.hub.answer(&a.id, answer("other")).is_err());
    f.hub.answer(&a.id, answer(&q.id)).unwrap();
    let decision = hook.join().unwrap().unwrap();
    assert_eq!(
        decision["hookSpecificOutput"]["decision"]["behavior"],
        "allow"
    );
    assert_eq!(f.hub.agent(&a.id).unwrap().state, AgentState::Working);
    f.hub.shutdown();
}

#[test]
fn answering_in_the_terminal_releases_the_hook() {
    let f = fixture();
    let a = new_dev(&f, false);
    let hub = f.hub.clone();
    let id = a.id.clone();
    let hook = std::thread::spawn(move || {
        hub.ask(
            &id,
            &request("Bash", serde_json::json!({ "command": "ls" })),
        )
    });
    wait_for("the question", || {
        f.hub.agent(&a.id).unwrap().question.is_some()
    });
    f.hub.input(&a.id, "1").unwrap();
    assert!(hook.join().unwrap().is_none());
    assert!(f.hub.agent(&a.id).unwrap().question.is_none());
    f.hub.shutdown();
}

#[test]
fn a_plan_takes_free_text_as_changes_and_can_be_left_to_the_terminal() {
    let f = fixture();
    let a = new_dev(&f, false);
    let ask = || {
        let (hub, id) = (f.hub.clone(), a.id.clone());
        let input = serde_json::json!({ "plan": "1. Do it" });
        let hook = std::thread::spawn(move || hub.ask(&id, &request("ExitPlanMode", input)));
        wait_for("the plan", || {
            f.hub.agent(&a.id).unwrap().question.is_some()
        });
        hook
    };

    let hook = ask();
    f.hub.instruct(&a.id, "yes, go ahead").unwrap();
    let decision = hook.join().unwrap().unwrap();
    assert_eq!(
        decision["hookSpecificOutput"]["decision"]["behavior"],
        "deny"
    );

    let hook = ask();
    let release = Answer {
        question_id: f.hub.agent(&a.id).unwrap().question.unwrap().id,
        release: true,
        ..Default::default()
    };
    f.hub.answer(&a.id, release).unwrap();
    assert!(hook.join().unwrap().is_none());
    assert_eq!(f.hub.agent(&a.id).unwrap().state, AgentState::NeedsYou);
    f.hub.shutdown();
}

fn commit(dir: &Path, file: &str, content: &str) {
    std::fs::write(dir.join(file), content).unwrap();
    worktree::git(dir, &["add", "."]).unwrap();
    worktree::git(dir, &["commit", "-q", "-m", file]).unwrap();
}

#[test]
fn local_merge_needs_a_clean_tree_and_aborts_on_conflict() {
    let f = fixture();
    let a = new_dev(&f, true);
    let tree = PathBuf::from(a.worktree.clone().unwrap());
    assert_eq!(
        f.hub.merge_plan(&a.id, None).unwrap().blocker,
        Some(Blocker::Empty)
    );
    std::fs::write(tree.join("b.txt"), "new\n").unwrap();
    assert_eq!(
        f.hub.merge_plan(&a.id, None).unwrap().blocker,
        Some(Blocker::Dirty)
    );

    commit(&tree, "a.txt", "from the agent\n");
    commit(&f.repo, "a.txt", "from the base\n");
    let plan = f.hub.merge_plan(&a.id, None).unwrap();
    assert_eq!(plan.blocker, None);
    let err = f
        .hub
        .merge(&a.id, None, None, &plan.head, Method::Merge)
        .unwrap_err();
    assert!(err.to_string().contains("conflict"), "{err}");
    assert_eq!(
        std::fs::read_to_string(f.repo.join("a.txt")).unwrap(),
        "from the base\n"
    );
    assert!(worktree::git(&f.repo, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_err());
    f.hub.shutdown();
}

#[test]
fn local_merge_brings_the_branch_in() {
    let f = fixture();
    let a = new_dev(&f, true);
    commit(Path::new(a.worktree.as_deref().unwrap()), "c.txt", "c\n");
    let plan = f.hub.merge_plan(&a.id, None).unwrap();
    assert!(
        f.hub
            .merge(&a.id, None, None, "other-commit", Method::Merge)
            .is_err()
    );
    f.hub
        .merge(&a.id, None, plan.pr, &plan.head, Method::Merge)
        .unwrap();
    assert!(f.repo.join("c.txt").exists());
    f.hub.shutdown();
}

#[test]
fn bots_are_created_edited_and_moved_to_trash() {
    let f = fixture();
    let spec = |name: &str| BotSpec {
        name: name.into(),
        role: "reviews texts".into(),
        agent: orpheus_core::AgentKind::Claude,
        model: Some("  ".into()),
        effort: None,
        avatar: Some("owl".into()),
    };
    assert!(f.hub.save_bot(&spec("../outside"), true).is_err());
    f.hub.save_bot(&spec("lia"), true).unwrap();
    assert!(f.hub.save_bot(&spec("lia"), true).is_err());
    f.hub.save_bot_doc("lia", "SOUL.md", "# lia\nnew").unwrap();
    assert!(f.hub.save_bot_doc("lia", "bot.json", "{}").is_err());
    f.hub.save_bot(&spec("lia"), false).unwrap();
    let lia = f.hub.bots().into_iter().find(|b| b.name == "lia").unwrap();
    assert_eq!(
        (lia.role.as_str(), lia.soul.as_str(), lia.model),
        ("reviews texts", "# lia\nnew", None)
    );
    f.hub.remove_bot("lia").unwrap();
    assert!(f.hub.bots().iter().all(|b| b.name != "lia"));
    assert!(
        f.dir
            .path()
            .join("deleted-bots")
            .read_dir()
            .unwrap()
            .next()
            .is_some()
    );
    f.hub.shutdown();
}

#[test]
fn the_daemon_runs_agents_for_its_clients() {
    let dir = tempfile::tempdir().unwrap();
    let root = canonical(dir.path()).unwrap();
    let fake = root.join("fake-claude");
    script(&fake, "#!/bin/sh\nstty -echo\necho ready\nexec cat\n");
    let config = Config {
        claude_home: root.join("claude"),
        data_dir: root.join("data"),
        bots_dir: root.join("bots"),
        worktrees_dir: root.join("worktrees"),
        cli_command: vec!["true".into()],
        programs: Programs {
            claude: fake.to_string_lossy().into_owned(),
            codex: true_program(),
            shell: shell(),
            gh: root.join("gh").to_string_lossy().into_owned(),
            ..Programs::default()
        },
    };
    let server =
        std::thread::spawn(move || daemon::serve(config, std::sync::Arc::new(|_| None)).unwrap());
    let client = Client::new(&root.join("data"));
    wait_for("the daemon", || client.call("hello", json!(null)).is_ok());

    let events = client.events().unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    std::thread::spawn(move || events.for_each(|e| sink.lock().unwrap().push(e)));

    let project = root.to_string_lossy().into_owned();
    let agent = client
        .call(
            "create_agent",
            json!({ "request": { "project": project, "prompt": "Hello" } }),
        )
        .unwrap();
    let id = agent["id"].as_str().unwrap().to_string();
    wait_for("the agent event", || {
        seen.lock()
            .unwrap()
            .iter()
            .any(|e| matches!(e, HubEvent::Agent { agent } if agent.id == id))
    });

    // Two clients watch the same terminal.
    let screen = || {
        let buffer = Arc::new(Mutex::new(Vec::new()));
        let sink = buffer.clone();
        let terminal = client
            .attach(&id, move |d| sink.lock().unwrap().extend(d))
            .unwrap();
        (terminal, buffer)
    };
    let (first, one) = screen();
    let (_second, two) = screen();
    wait_for("the prompt", || contains(&one, "ready"));
    client
        .call("pty_input", json!({ "id": id, "data": "typed\r" }))
        .unwrap();
    wait_for("the echo", || {
        contains(&one, "typed") && contains(&two, "typed")
    });

    // Closing one leaves the other, and the agent keeps running.
    drop(first);
    client
        .call("pty_input", json!({ "id": id, "data": "again\r" }))
        .unwrap();
    wait_for("the second echo", || contains(&two, "again"));
    assert_eq!(client.call("hello", json!(null)).unwrap()["running"], 1);
    assert!(client.call("nope", json!({})).is_err());

    // A project's terminal keeps the daemon alive like an agent does.
    client
        .call("open_terminal", json!({ "project": project }))
        .unwrap();
    assert_eq!(client.call("hello", json!(null)).unwrap()["running"], 2);
    let open = client.call("list_terminals", json!(null)).unwrap();
    assert_eq!(open[0]["name"], "Terminal 1");
    client
        .call("close_terminal", json!({ "id": open[0]["id"] }))
        .unwrap();
    assert_eq!(client.call("hello", json!(null)).unwrap()["running"], 1);

    // An interface from before templates saves settings without them.
    let mut settings = client.call("get_settings", json!(null)).unwrap();
    settings["templates"] = json!([{ "name": "bug", "text": "Fix it", "project": null }]);
    client
        .call("save_settings", json!({ "settings": settings }))
        .unwrap();
    settings.as_object_mut().unwrap().remove("templates");
    let kept = client
        .call("save_settings", json!({ "settings": settings }))
        .unwrap();
    assert_eq!(kept["templates"][0]["name"], "bug");

    client.call("shutdown", json!(null)).unwrap();
    server.join().unwrap();
    assert!(client.call("hello", json!(null)).is_err());
}

#[test]
fn an_exited_agent_resumes_its_conversation() {
    let f = fixture();
    // This fake also shows the arguments it received.
    let fake = canonical(f.dir.path()).unwrap().join("fake-claude");
    script(&fake, "#!/bin/sh\necho \"$*\"\nstty -echo\nexec cat\n");

    let a = new_dev(&f, false);
    assert!(f.hub.resume_agent(&a.id).is_err(), "still running");
    let started = HookEvent {
        session_id: Some("session-42".into()),
        ..event("SessionStart")
    };
    f.hub.handle_hook(&a.id, &started);
    f.hub.kill_agent(&a.id);
    wait_for("the exit", || {
        f.hub.agent(&a.id).unwrap().state == AgentState::Exited
    });

    let resumed = f.hub.resume_agent(&a.id).unwrap();
    assert_eq!(resumed.id, a.id);
    assert_eq!(resumed.state, AgentState::Starting);
    let screen = terminal(&f.hub, &a.id);
    wait_for("the resume argument", || {
        contains(&screen, "--resume=session-42")
    });
    assert!(!contains(&screen, "Fix the login"));
    f.hub.shutdown();
}

#[test]
fn the_chat_is_read_from_the_transcript_and_resumes_the_agent() {
    let f = fixture();
    // This fake also shows the arguments it received.
    let fake = canonical(f.dir.path()).unwrap().join("fake-claude");
    script(&fake, "#!/bin/sh\necho \"$*\"\nstty -echo\nexec cat\n");
    let a = new_dev(&f, false);
    let none = f.hub.chat(&a.id, None, None).unwrap();
    assert!(none.entries.is_empty() && none.cursor.is_none() && !none.reset);

    let transcript = f.dir.path().join("session.jsonl");
    let line = |text: &str| {
        let line = json!({"type": "user", "uuid": text, "message": {"content": text}});
        format!("{line}\n")
    };
    std::fs::write(&transcript, line("first")).unwrap();
    let hooked = |path: &Path| HookEvent {
        session_id: Some("session-42".into()),
        transcript_path: Some(path.to_string_lossy().into_owned()),
        ..event("SessionStart")
    };
    f.hub.handle_hook(&a.id, &hooked(&transcript));

    let all = f.hub.chat(&a.id, None, None).unwrap();
    assert_eq!(all.entries.len(), 1);
    let more = f.hub.chat(&a.id, all.cursor.clone(), None).unwrap();
    assert!(more.entries.is_empty() && !more.reset);

    // Rewritten shorter, then replaced by another session.
    std::fs::write(&transcript, line("new")).unwrap();
    let shorter = f.hub.chat(&a.id, all.cursor, None).unwrap();
    assert!(shorter.reset && shorter.entries.len() == 1);
    let other = f.dir.path().join("other.jsonl");
    std::fs::write(&other, line("elsewhere")).unwrap();
    f.hub.handle_hook(&a.id, &hooked(&other));
    let switched = f.hub.chat(&a.id, shorter.cursor, None).unwrap();
    assert!(switched.reset && switched.entries.len() == 1);
    assert!(f.hub.chat(&a.id, None, Some("../x")).is_err());

    // An exited agent keeps its conversation, and a message resumes it.
    f.hub.kill_agent(&a.id);
    wait_for("the exit", || {
        f.hub.agent(&a.id).unwrap().state == AgentState::Exited
    });
    assert_eq!(f.hub.chat(&a.id, None, None).unwrap().entries.len(), 1);
    f.hub.instruct(&a.id, "carry on").unwrap();
    assert_eq!(f.hub.agent(&a.id).unwrap().state, AgentState::Starting);
    let screen = terminal(&f.hub, &a.id);
    wait_for("the resume argument", || {
        contains(&screen, "--resume=session-42") && contains(&screen, "-- carry on")
    });
    f.hub.shutdown();
}

#[test]
fn archived_agents_can_be_listed_and_restored() {
    let f = fixture();
    let a = new_dev(&f, true);
    assert!(f.hub.archived().unwrap().is_empty());
    f.hub.archive_agent(&a.id, false, false).unwrap();
    let list = f.hub.archived().unwrap();
    assert_eq!(list.len(), 1);
    assert!(list[0].worktree_exists);
    f.hub.unarchive_agent(&a.id).unwrap();
    assert!(f.hub.archived().unwrap().is_empty());
    assert_eq!(f.hub.agent(&a.id).unwrap().state, AgentState::Exited);
    f.hub.shutdown();
}

#[test]
fn settings_are_saved_and_used_by_new_agents() {
    let f = fixture();
    let root = canonical(f.dir.path()).unwrap();
    assert_eq!(f.hub.settings(), Settings::default());

    let mut wanted = Settings {
        worktrees_dir: Some("relative/path".into()),
        ..Default::default()
    };
    assert!(f.hub.save_settings(wanted.clone()).is_err());
    wanted.worktrees_dir = Some(root.join("elsewhere").to_string_lossy().into_owned());
    wanted.claude.model = Some(" sonnet ".into());
    wanted.claude.effort = Some("".into());
    let saved = f.hub.save_settings(wanted).unwrap();
    assert_eq!(saved.claude.model.as_deref(), Some("sonnet"));
    assert_eq!(saved.claude.effort, None);
    assert_eq!(Settings::load(&root.join("data")), saved);

    let a = new_dev(&f, true);
    assert_eq!(a.model.as_deref(), Some("sonnet"));
    assert!(Path::new(a.worktree.as_deref().unwrap()).starts_with(root.join("elsewhere")));
    f.hub.shutdown();
}

#[test]
fn the_requested_model_wins_and_reaches_the_agent() {
    let f = fixture();
    let fake = canonical(f.dir.path()).unwrap().join("fake-claude");
    script(&fake, "#!/bin/sh\necho \"$*\"\nstty -echo\nexec cat\n");
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            bot: Some("dev".into()),
            prompt: "Fix the login".into(),
            model: Some("opus".into()),
            effort: Some("high".into()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(a.model.as_deref(), Some("opus"));
    let screen = terminal(&f.hub, &a.id);
    wait_for("the arguments", || {
        contains(&screen, "--model=opus") && contains(&screen, "--effort=high")
    });
    f.hub.shutdown();
}

#[test]
fn a_worktree_can_start_from_another_branch() {
    let f = fixture();
    worktree::git(&f.repo, &["checkout", "-q", "-b", "release"]).unwrap();
    commit(&f.repo, "release.txt", "r\n");
    worktree::git(&f.repo, &["checkout", "-q", "main"]).unwrap();
    assert!(
        f.hub
            .branches(&f.repo.to_string_lossy())
            .all
            .contains(&"release".to_string())
    );

    let create = |base: &str| {
        f.hub.create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "Patch it".into(),
            worktree: true,
            base_branch: Some(base.into()),
            ..Default::default()
        })
    };
    assert!(create("--force").is_err());
    let a = create("release").unwrap();
    assert_eq!(a.base_branch.as_deref(), Some("release"));
    assert!(
        Path::new(a.worktree.as_deref().unwrap())
            .join("release.txt")
            .exists()
    );
    f.hub.shutdown();
}

#[test]
fn a_pull_request_needs_commits_a_clean_tree_and_a_remote() {
    let f = fixture();
    let a = new_dev(&f, true);
    let tree = PathBuf::from(a.worktree.clone().unwrap());
    let open = || {
        f.hub
            .create_pr(&a.id, None, "Title", "", false)
            .unwrap_err()
            .to_string()
    };

    assert!(open().contains("no new commits"));
    std::fs::write(tree.join("b.txt"), "new\n").unwrap();
    assert!(open().contains("commit the changes"));
    commit(&tree, "b.txt", "new\n");
    assert!(open().contains("origin"));
    assert!(f.hub.create_pr(&a.id, None, "  ", "", false).is_err());

    let draft = f.hub.pr_draft(&a.id, None).unwrap();
    assert_eq!(draft.base, "main");
    // The agent's last message leads the body, and the startup timer can
    // replace it on a slow machine, so only the commit list is checked.
    assert!(draft.body.ends_with("- b.txt"), "{}", draft.body);
    f.hub.shutdown();
}

#[test]
fn a_codex_request_can_be_handed_to_the_terminal() {
    let f = fixture();
    let a = new_dev(&f, false);
    let hub = f.hub.clone();
    let id = a.id.clone();
    let hook =
        std::thread::spawn(move || hub.ask(&id, &request("Bash", json!({ "command": "ls" }))));
    wait_for("the question", || {
        f.hub.agent(&a.id).unwrap().question.is_some()
    });
    let q = f.hub.agent(&a.id).unwrap().question.unwrap();
    let release = Answer {
        question_id: q.id,
        release: true,
        ..Default::default()
    };
    f.hub.answer(&a.id, release).unwrap();
    assert!(hook.join().unwrap().is_none());
    let now = f.hub.agent(&a.id).unwrap();
    assert_eq!(now.state, AgentState::NeedsYou);
    assert!(now.question.is_none());
    f.hub.shutdown();
}

#[test]
fn a_late_codex_notify_does_not_end_a_new_turn() {
    let f = fixture();
    let a = new_dev(&f, false);
    f.hub.handle_hook(&a.id, &event("UserPromptSubmit"));
    f.hub.handle_hook(&a.id, &event("agent-turn-complete"));
    assert_eq!(f.hub.agent(&a.id).unwrap().state, AgentState::Working);
    f.hub.shutdown();
}

#[test]
fn spend_is_read_from_the_transcript_when_a_turn_ends() {
    let f = fixture();
    let a = new_dev(&f, false);
    let transcript = f.dir.path().join("session.jsonl");
    let answer = json!({"type": "assistant", "timestamp": "2026-12-14T10:00:00Z",
        "message": {"id": "m1", "model": "claude-opus-5-5", "usage": {"input_tokens": 1_000_000}}});
    std::fs::write(&transcript, format!("{answer}\n")).unwrap();
    f.hub.handle_hook(
        &a.id,
        &HookEvent {
            transcript_path: Some(transcript.to_string_lossy().into_owned()),
            ..event("Stop")
        },
    );
    wait_for("the spend", || f.hub.agent(&a.id).unwrap().total.usd == 4.0);

    // A price set by the user applies to what was already spent.
    let mut settings = f.hub.settings();
    let price = serde_json::from_value(json!({"input": 1.0, "output": 1.0})).unwrap();
    settings.prices.insert("claude-opus-5-5".into(), price);
    f.hub.save_settings(settings).unwrap();
    assert_eq!(f.hub.agent(&a.id).unwrap().total.usd, 1.0);
    let mut hidden = f.hub.settings();
    hidden
        .providers
        .entry("claude".into())
        .or_default()
        .show_in_usage = false;
    let visible = f.hub.settings();
    f.hub.save_settings(hidden.clone()).unwrap();
    assert!(f.hub.spend_report(None, None).unwrap().tasks.is_empty());
    f.hub.save_settings(visible).unwrap();

    f.hub.archive_agent(&a.id, false, false).unwrap();
    let report = f.hub.spend_report(None, None).unwrap();
    assert_eq!(report.total.usd, 1.0);
    assert_eq!(report.bots[0].name, "dev");
    assert!(report.tasks[0].archived);
    // The same spend, day by day: all on the 14th.
    assert_eq!(report.days.len(), 1);
    assert_eq!(report.days[0].name, "2026-12-14");
    assert_eq!(report.days[0].sum.usd, report.total.usd);
    let later = f.hub.spend_report(Some("2026-12-15T00"), None).unwrap();
    assert!(later.tasks.is_empty());
    assert!(later.days.is_empty());
    f.hub.save_settings(hidden).unwrap();
    assert!(f.hub.spend_report(None, None).unwrap().tasks.is_empty());
    f.hub.shutdown();
}

#[test]
fn token_saving_picks_cheaper_choices_and_tighter_limits() {
    let f = fixture();
    let task = |saving: Option<bool>, model: Option<&str>| {
        f.hub.create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            bot: Some("dev".into()),
            prompt: "Fix the login".into(),
            model: model.map(Into::into),
            saving,
            ..Default::default()
        })
    };
    let normal = task(None, None).unwrap();
    assert!(!normal.saving && normal.model.is_none());
    let saver = task(Some(true), None).unwrap();
    assert_eq!(saver.model.as_deref(), Some("haiku"));
    assert_eq!(saver.effort.as_deref(), Some("low"));
    // What was asked for this task still wins.
    let asked = task(Some(true), Some("opus")).unwrap();
    assert_eq!(asked.model.as_deref(), Some("opus"));

    let mut settings = f.hub.settings();
    settings.saving.enabled = true;
    settings.saving.max_live_agents = 4;
    settings.saving.max_thread_messages = 2;
    f.hub.save_settings(settings).unwrap();
    let on = task(None, None).unwrap();
    assert!(on.saving);
    assert!(
        task(None, None)
            .unwrap_err()
            .to_string()
            .contains("limit of 4")
    );

    let note = |to: &str| SendRequest {
        to: format!("agent:{to}"),
        body: "hi".into(),
        ..Default::default()
    };
    f.hub.send(&normal.id, note(&saver.id)).unwrap();
    f.hub.send(&normal.id, note(&saver.id)).unwrap();
    let refused = f.hub.send(&normal.id, note(&saver.id)).unwrap_err();
    assert!(refused.to_string().contains("exceeded 2 messages"));
    f.hub.shutdown();
}

#[test]
fn a_race_keeps_only_the_picked_runner() {
    let f = fixture();
    let race = |count: usize, saving: bool| {
        f.hub.create_race(RaceRequest {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "Fix the login".into(),
            saving: Some(saving),
            runners: (0..count)
                .map(|_| Runner {
                    bot: Some("dev".into()),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    };
    assert!(race(1, false).is_err());
    assert!(race(5, false).is_err());
    assert!(race(3, true).is_err());
    assert!(f.hub.agents().is_empty());

    let runners = race(3, false).unwrap();
    assert!(runners.iter().all(|a| a.race == runners[0].race));
    let branches: Vec<_> = runners.iter().map(|a| a.branch.clone().unwrap()).collect();
    assert_eq!(branches, [1, 2, 3].map(|n| format!("race/fix-login-{n}")));

    // A loser with work of its own is discarded all the same.
    let lost = PathBuf::from(runners[0].worktree.as_deref().unwrap());
    std::fs::write(lost.join("new.txt"), "x\n").unwrap();
    f.hub.pick_race(&runners[1].id).unwrap();
    let left = f.hub.agents();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, runners[1].id);
    assert!(!lost.exists());
    assert!(Path::new(runners[1].worktree.as_deref().unwrap()).exists());
    assert_eq!(f.hub.archived().unwrap().len(), 2);
    f.hub.shutdown();
}

fn coordinator(f: &Fixture, saving: bool) -> Agent {
    let lead = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "Ship the feature".into(),
            coordinator: true,
            saving: Some(saving),
            ..Default::default()
        })
        .unwrap();
    f.hub.handle_hook(&lead.id, &event("SessionStart"));
    lead
}

/// Starts a worker and returns it, as `orpheus worker start` would.
fn start_worker(f: &Fixture, lead: &str, new_worktree: bool) -> anyhow::Result<Agent> {
    let text = f.hub.worker(
        lead,
        WorkerRequest::Start {
            spec: "Write the tests".into(),
            agent: None,
            new_worktree,
            name: None,
            model: None,
            effort: None,
        },
    )?;
    let id = text.split_whitespace().next().unwrap();
    f.hub.agent(id.trim_start_matches("worker:"))
}

fn done(f: &Fixture, worker: &str) -> anyhow::Result<String> {
    let body = "Tests written".into();
    let outcome = "succeeded".parse().unwrap();
    f.hub.worker(worker, WorkerRequest::Done { outcome, body })
}

fn received(f: &Fixture, to: &str) -> Vec<MessageKind> {
    let messages = f.hub.messages().unwrap();
    let mine = messages.iter().filter(|m| m.to_agent == to);
    mine.map(|m| m.kind).collect()
}

#[test]
fn a_worker_report_wakes_its_coordinator() {
    let f = fixture();
    let lead = coordinator(&f, false);
    let screen = terminal(&f.hub, &lead.id);
    let worker = start_worker(&f, &lead.id, true).unwrap();
    assert_eq!(worker.parent.as_deref(), Some(lead.id.as_str()));
    assert_eq!(worker.title, "Write the tests");
    assert!(worker.worktree.is_some());
    assert_eq!(worker.base_branch.as_deref(), Some("main"));
    // A worker runs on its own default model, not the coordinator's.
    assert_eq!(worker.model.as_deref(), Some("sonnet"));
    assert_eq!(lead.model, None);
    let near = start_worker(&f, &lead.id, false).unwrap();
    assert_eq!((near.worktree, near.cwd), (None, lead.cwd.clone()));

    f.hub.handle_hook(&lead.id, &event("UserPromptSubmit"));
    done(&f, &worker.id).unwrap();
    assert!(done(&f, &worker.id).is_err(), "only once");
    assert!(done(&f, &lead.id).is_err(), "not a worker");
    // Queued while the coordinator is busy, delivered when its turn ends.
    assert!(!contains(&screen, "worker_done"));
    f.hub.handle_hook(&lead.id, &event("Stop"));
    wait_for("the report", || contains(&screen, "Tests written"));
    assert!(contains(&screen, "succeeded"));

    // More work opens the report again.
    let send = WorkerRequest::Send {
        id: worker.id.clone(),
        body: "One more case".into(),
    };
    f.hub.worker(&lead.id, send).unwrap();
    assert!(f.hub.agent(&worker.id).unwrap().report.is_none());
    done(&f, &worker.id).unwrap();

    let other = new_dev(&f, false);
    let diff = WorkerRequest::Diff {
        id: worker.id,
        full: false,
        paths: vec![],
    };
    assert!(f.hub.worker(&other.id, diff).is_err(), "not its worker");
    f.hub.shutdown();
}

#[test]
fn reports_that_piled_up_reach_the_coordinator_in_one_turn() {
    let f = fixture();
    let lead = coordinator(&f, false);
    let screen = terminal(&f.hub, &lead.id);
    let first = start_worker(&f, &lead.id, false).unwrap();
    let second = start_worker(&f, &lead.id, false).unwrap();
    for (worker, body) in [(&first, "First report"), (&second, "Second report")] {
        let request = WorkerRequest::Done {
            outcome: "succeeded".parse().unwrap(),
            body: body.into(),
        };
        f.hub.worker(&worker.id, request).unwrap();
    }
    // One Stop is one turn ending: both reports must be in what it delivers.
    f.hub.handle_hook(&lead.id, &event("Stop"));
    wait_for("both reports", || {
        contains(&screen, "First report") && contains(&screen, "Second report")
    });
    f.hub.shutdown();
}

#[test]
fn a_silent_worker_is_reminded_and_then_escalated() {
    let f = fixture();
    let lead = coordinator(&f, false);
    let worker = start_worker(&f, &lead.id, false).unwrap();
    let screen = terminal(&f.hub, &worker.id);
    f.hub.handle_hook(&worker.id, &event("SessionStart"));
    f.hub.handle_hook(&worker.id, &event("Stop"));
    wait_for("the reminder", || contains(&screen, "without reporting"));
    assert!(received(&f, &lead.id).is_empty());
    f.hub.handle_hook(&worker.id, &event("Stop"));
    assert_eq!(received(&f, &lead.id), [MessageKind::Escalation]);
    f.hub.handle_hook(&worker.id, &event("Stop"));
    assert_eq!(received(&f, &lead.id).len(), 1);
    f.hub.shutdown();
}

#[test]
fn an_exit_is_escalated_and_stopping_the_coordinator_stops_the_workers() {
    let f = fixture();
    let lead = coordinator(&f, false);
    let exited = |id: &str| f.hub.agent(id).unwrap().state == AgentState::Exited;
    let lost = start_worker(&f, &lead.id, false).unwrap();
    f.hub.kill_agent(&lost.id);
    wait_for("the escalation", || {
        received(&f, &lead.id) == [MessageKind::Escalation]
    });

    let other = start_worker(&f, &lead.id, false).unwrap();
    f.hub.kill_agent(&lead.id);
    wait_for("both exits", || exited(&lead.id) && exited(&other.id));
    assert_eq!(received(&f, &lead.id).len(), 1, "no news of its own stop");
    f.hub.shutdown();
}

#[test]
fn workers_are_limited_in_number_and_depth() {
    let f = fixture();
    let lead = coordinator(&f, false);
    let first = start_worker(&f, &lead.id, false).unwrap();
    let helper = start_worker(&f, &first.id, false).unwrap();
    assert!(start_worker(&f, &helper.id, false).is_err(), "too deep");
    for _ in 0..3 {
        start_worker(&f, &lead.id, false).unwrap();
    }
    assert!(start_worker(&f, &lead.id, false).is_err(), "four at work");
    // A report frees a place.
    done(&f, &first.id).unwrap();
    start_worker(&f, &lead.id, false).unwrap();
    f.hub.shutdown();

    let f = fixture();
    let lead = coordinator(&f, true);
    let first = start_worker(&f, &lead.id, false).unwrap();
    assert!(first.saving);
    assert!(start_worker(&f, &first.id, false).is_err(), "no helpers");
    start_worker(&f, &lead.id, false).unwrap();
    assert!(start_worker(&f, &lead.id, false).is_err(), "two at work");
    f.hub.shutdown();
}

fn until(what: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !what() {
        assert!(Instant::now() < deadline, "timed out");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_worktree_is_prepared_once_its_commands_are_trusted() {
    let f = fixture();
    std::fs::write(f.repo.join(".gitignore"), "deps/\n.env\n").unwrap();
    worktree::git(&f.repo, &["add", ".gitignore"]).unwrap();
    worktree::git(&f.repo, &["commit", "-q", "-m", "ignore"]).unwrap();
    std::fs::create_dir(f.repo.join("deps")).unwrap();
    std::fs::write(f.repo.join("deps/lib"), "lib").unwrap();
    std::fs::write(f.repo.join(".env"), "KEY=1").unwrap();
    let marker = f.dir.path().join("archived");
    std::fs::write(
        f.repo.join(".orpheus.toml"),
        format!(
            "setup = \"test -z $ORPHEUS_TOKEN && echo preparing && touch .env.done\"\narchive = \"touch {}\"\nshared = [\"deps\"]\ncopy = [\".env\"]\n",
            sh_path(&marker)
        ),
    )
    .unwrap();
    let project = f.repo.to_string_lossy().into_owned();
    let request = || CreateAgent {
        project: project.clone(),
        prompt: "do it".into(),
        worktree: true,
        ..Default::default()
    };

    let refused = f.hub.create_agent(request()).unwrap_err();
    assert!(refused.to_string().contains("not trusted"));
    assert!(f.hub.agents().is_empty());
    let asked = f.hub.project_setup(&project).unwrap();
    assert!(!asked.trusted);
    let mut stale = asked.commands.clone();
    stale.setup = Some("old setup".into());
    assert!(f.hub.trust_project(&project, &stale).is_err());
    assert!(!f.hub.project_setup(&project).unwrap().trusted);
    f.hub.trust_project(&project, &asked.commands).unwrap();

    let agent = f.hub.create_agent(request()).unwrap();
    let tree = PathBuf::from(&agent.cwd);
    assert_eq!(
        std::fs::read_to_string(tree.join("deps/lib")).unwrap(),
        "lib"
    );
    assert_eq!(std::fs::read_to_string(tree.join(".env")).unwrap(), "KEY=1");
    assert!(agent.setup.is_some());
    assert!(f.hub.instruct(&agent.id, "too early").is_err());
    let seen = terminal(&f.hub, &agent.id);
    until(|| String::from_utf8_lossy(&seen.lock().unwrap()).contains("preparing"));
    until(|| tree.join(".env.done").exists());
    f.hub.setup_status(&agent.id, Some(0));
    assert!(f.hub.agent(&agent.id).unwrap().setup.is_none());

    // The link is ignored even though the pattern names a folder.
    std::fs::remove_file(tree.join(".env.done")).unwrap();
    assert!(worktree::uncommitted(&tree).unwrap().is_empty());
    f.hub.archive_agent(&agent.id, true, false).unwrap();
    assert!(marker.exists() && !tree.exists());
    // Removing the worktree leaves the main checkout alone.
    assert!(f.repo.join("deps/lib").exists());
}

#[test]
fn a_failed_setup_shows_on_the_card_and_stops_with_the_agent() {
    let f = fixture();
    let child = f.dir.path().join("child");
    std::fs::write(
        f.repo.join(".orpheus.toml"),
        format!(
            "setup = \"sleep 30 & echo $! > {0}; wait\"\n",
            sh_path(&child)
        ),
    )
    .unwrap();
    let project = f.repo.to_string_lossy().into_owned();
    let asked = f.hub.project_setup(&project).unwrap();
    f.hub.trust_project(&project, &asked.commands).unwrap();
    let agent = f
        .hub
        .create_agent(CreateAgent {
            project,
            prompt: "do it".into(),
            worktree: true,
            ..Default::default()
        })
        .unwrap();

    f.hub.setup_status(&agent.id, Some(3));
    let card = f.hub.agent(&agent.id).unwrap();
    assert_eq!(card.state, AgentState::NeedsYou);
    assert!(card.last_message.contains("exit 3"));

    until(|| std::fs::read_to_string(&child).is_ok_and(|s| s.ends_with('\n')));
    #[cfg_attr(windows, allow(unused_variables))]
    let pid = std::fs::read_to_string(&child).unwrap();
    f.hub.kill_agent(&agent.id);
    // Gone, or a zombie waiting to be reaped. `ps` also works on macOS.
    #[cfg(unix)]
    until(|| {
        let ps = std::process::Command::new("ps")
            .args(["-o", "stat=", "-p", pid.trim()])
            .output()
            .unwrap();
        !ps.status.success() || ps.stdout.trim_ascii_start().starts_with(b"Z")
    });
}

#[test]
fn pull_request_feedback_goes_to_the_agent_and_resumes_it() {
    let f = fixture();
    let root = canonical(f.dir.path()).unwrap();
    // Also prints the arguments, to see what a resume was started with.
    script(
        &root.join("fake-claude"),
        "#!/bin/sh\nprintf '%s\\n' \"$@\"\nstty -echo\nexec cat\n",
    );
    script(
        &root.join("gh"),
        r#"#!/bin/sh
case "$1 $2" in
"pr view") echo '{"number":7,"url":"https://x","state":"OPEN","headRefOid":"abc","statusCheckRollup":[{"name":"test","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://github.com/o/r/actions/runs/1/job/2"}]}' ;;
"api graphql") echo '{"data":{"repository":{"pullRequest":{"reviews":{"nodes":[{"databaseId":9,"body":"Add a test","authorAssociation":"OWNER","author":{"login":"ana"}}]}}}}}' ;;
"run view") printf 'test\tRun\tassertion exploded\n' ;;
esac
"#,
    );
    let agent = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "do it".into(),
            worktree: true,
            ..Default::default()
        })
        .unwrap();
    let pr = f.hub.pr_status(&agent.id).unwrap().unwrap();
    let keys = [pr.checks[0].key.clone(), pr.comments[0].key.clone()];
    assert!(f.hub.send_pr_feedback(&agent.id, &[]).is_err());

    let seen = terminal(&f.hub, &agent.id);
    let shows = |seen: &Arc<Mutex<Vec<u8>>>, what: &str| {
        String::from_utf8_lossy(&seen.lock().unwrap()).contains(what)
    };
    f.hub.send_pr_feedback(&agent.id, &keys[..1]).unwrap();
    until(|| shows(&seen, "assertion exploded"));
    assert!(!shows(&seen, "Add a test"));
    let pr = f.hub.pr_status(&agent.id).unwrap().unwrap();
    assert!(pr.checks[0].sent && !pr.comments[0].sent);

    f.hub.handle_hook(
        &agent.id,
        &HookEvent {
            session_id: Some("s1".into()),
            ..event("Stop")
        },
    );
    f.hub.kill_agent(&agent.id);
    until(|| f.hub.agent(&agent.id).unwrap().state == AgentState::Exited);
    f.hub.send_pr_feedback(&agent.id, &keys[1..]).unwrap();
    let seen = terminal(&f.hub, &agent.id);
    until(|| shows(&seen, "--resume=s1") && shows(&seen, "Add a test"));
    assert!(f.hub.pr_status(&agent.id).unwrap().unwrap().comments[0].sent);
}

#[test]
fn a_task_from_an_issue_names_the_branch_and_closes_it() {
    let f = fixture();
    let agent = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "#12 Fix the login\n\nIt fails.".into(),
            worktree: true,
            issue: Some(IssueRef {
                key: None,
                number: 12,
                url: "https://x/issues/12".into(),
            }),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(agent.branch.as_deref(), Some("issue-12-fix-the-login"));
    let draft = f.hub.pr_draft(&agent.id, None).unwrap();
    assert!(draft.body.ends_with("Closes #12"));
    let linear = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "ENG-7 Fix the login".into(),
            worktree: true,
            issue: Some(IssueRef {
                number: 7,
                key: Some("ENG-7".into()),
                url: "https://linear.app/x/issue/ENG-7".into(),
            }),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(linear.branch.as_deref(), Some("eng-7-fix-the-login"));
    let draft = f.hub.pr_draft(&linear.id, None).unwrap();
    assert!(draft.body.ends_with("Fixes ENG-7"));
}

#[test]
fn an_automation_waits_while_its_plan_is_nearly_used_up() {
    let reset = orpheus_core::now_ms() + 3_600_000;
    let f = fixture_with(|data| {
        let usage = format!(
            r#"[{{"provider":"claude","windows":[{{"label":"5-hour","used_percent":97.0,"resets_at":{reset}}}],"updated_at":1}}]"#
        );
        std::fs::write(data.join("usage.json"), usage).unwrap();
    });
    let saved = f
        .hub
        .save_automation(Automation {
            name: "Nightly".into(),
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "look around".into(),
            schedule: "cron * * * * *".into(),
            enabled: true,
            ..Default::default()
        })
        .unwrap();
    f.hub.run_due_automations(saved.since + 61_000);
    let runs = f.hub.automation_runs(&saved.id).unwrap();
    assert_eq!(runs[0].status, RunStatus::SkippedPlan);
    assert_eq!(runs[0].detail, "5-hour at 97%");
    assert!(f.hub.agents().is_empty());

    // Asking for it by hand is a choice, and still works.
    let run = f.hub.run_automation(&saved.id).unwrap();
    assert_eq!(run.status, RunStatus::Ran);
    f.hub.shutdown();
}

#[test]
fn an_automation_runs_when_due_unless_the_precheck_fails() {
    let f = fixture();
    let draft = Automation {
        name: "Bump deps".into(),
        project: f.repo.to_string_lossy().into_owned(),
        prompt: "bump the dependencies".into(),
        schedule: "cron * * * * *".into(),
        precheck: Some("test -f go".into()),
        worktree: true,
        enabled: true,
        ..Default::default()
    };
    let saved = f.hub.save_automation(draft).unwrap();
    let soon = saved.since + 61_000;
    let runs = || f.hub.automation_runs(&saved.id).unwrap();

    // Not due yet.
    f.hub.run_due_automations(saved.since);
    assert!(runs().is_empty());

    f.hub.run_due_automations(soon);
    assert_eq!(runs()[0].status, RunStatus::SkippedPrecheck);
    assert!(f.hub.agents().is_empty());

    std::fs::write(f.repo.join("go"), "").unwrap();
    let run = f.hub.run_automation(&saved.id).unwrap();
    assert_eq!(run.status, RunStatus::Ran);
    let agent = f.hub.agent(run.agent.as_deref().unwrap()).unwrap();
    assert_eq!(agent.automation.as_deref(), Some("Bump deps"));
    assert!(agent.branch.unwrap().starts_with("auto/bump-deps-"));

    // Still at work, so the next one waits.
    let again = f.hub.run_automation(&saved.id).unwrap();
    assert_eq!(again.status, RunStatus::SkippedRunning);
    // Finished: it makes room for the next.
    f.hub.handle_hook(&agent.id, &event("Stop"));
    let next = f.hub.run_automation(&saved.id).unwrap();
    assert_eq!(next.status, RunStatus::Ran);
    assert_eq!(f.hub.agent(&agent.id).unwrap().state, AgentState::Exited);

    f.hub.delete_automation(&saved.id).unwrap();
    assert!(f.hub.automations().unwrap().is_empty());
}

#[test]
fn auto_fix_sends_each_new_failure_and_gives_up_after_three() {
    let f = fixture();
    let root = canonical(f.dir.path()).unwrap();
    let head = root.join("head");
    std::fs::write(&head, "a").unwrap();
    script(
        &root.join("gh"),
        &format!(
            r#"#!/bin/sh
case "$1 $2" in
"pr view") [ -f {0} ] || {{ echo 'no pull requests found for branch' >&2; exit 1; }}
  echo '{{"number":7,"url":"u","state":"OPEN","headRefOid":"'$(cat {0})'","statusCheckRollup":[{{"name":"test","conclusion":"FAILURE"}}]}}' ;;
"api graphql") echo '{{}}' ;;
esac
"#,
            sh_path(&head)
        ),
    );
    let agent = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "do it".into(),
            worktree: true,
            auto_fix: Some(true),
            ..Default::default()
        })
        .unwrap();
    let card = || f.hub.agent(&agent.id).unwrap();
    let round = |commit: &str| {
        std::fs::write(&head, commit).unwrap();
        // The turn ends, and the agent is free again.
        f.hub.handle_hook(&agent.id, &event("Stop"));
        f.hub.run_auto_fix();
    };

    round("a");
    assert_eq!((card().auto_rounds, card().pr_sent.len()), (1, 1));
    round("a");
    assert_eq!(card().auto_rounds, 1);
    round("b");
    round("c");
    assert_eq!(card().auto_rounds, 3);
    round("d");
    assert!(!card().auto_fix);
    assert!(card().last_message.contains("stopped after 3"));

    // A merged or closed pull request turns it off.
    f.hub.set_auto_fix(&agent.id, true).unwrap();
    round("d");
    std::fs::remove_file(&head).unwrap();
    f.hub.handle_hook(&agent.id, &event("Stop"));
    f.hub.run_auto_fix();
    assert!(!card().auto_fix);
}

#[test]
fn a_coordinator_hears_once_about_a_worker_that_waits_too_long() {
    let f = fixture();
    let lead = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "split it".into(),
            coordinator: true,
            ..Default::default()
        })
        .unwrap();
    f.hub
        .worker(
            &lead.id,
            WorkerRequest::Start {
                spec: "part one".into(),
                agent: None,
                new_worktree: false,
                name: None,
                model: None,
                effort: None,
            },
        )
        .unwrap();
    let worker = f
        .hub
        .agents()
        .into_iter()
        .find(|a| a.parent.is_some())
        .unwrap();
    f.hub.handle_hook(
        &worker.id,
        &HookEvent {
            notification_type: Some("permission_prompt".into()),
            ..event("Notification")
        },
    );
    assert_eq!(f.hub.agent(&worker.id).unwrap().state, AgentState::NeedsYou);
    let escalations = || {
        f.hub
            .messages()
            .unwrap()
            .iter()
            .filter(|m| m.kind == MessageKind::Escalation)
            .count()
    };
    let later = f.hub.agent(&worker.id).unwrap().state_since + 11 * 60_000;
    f.hub.check_stuck_workers(later - 2 * 60_000);
    assert_eq!(escalations(), 0);
    f.hub.check_stuck_workers(later);
    f.hub.check_stuck_workers(later + 60_000);
    assert_eq!(escalations(), 1);
}

fn alive(pid: &str) -> bool {
    std::process::Command::new("sh")
        .args(["-c", &format!("kill -0 {pid} 2>/dev/null")])
        .status()
        .unwrap()
        .success()
}

/// Runs something long in the terminal and returns its pid.
fn long_command(hub: &Arc<Hub>, id: &str) -> String {
    let screen = terminal(hub, id);
    hub.input(id, "sh -c 'echo pid=$$.; exec sleep 300'\r")
        .unwrap();
    let mut pid = None;
    wait_for("the pid", || {
        let text = String::from_utf8_lossy(&screen.lock().unwrap()).into_owned();
        pid = text.split("pid=").find_map(|rest| {
            let (digits, _) = rest.split_once('.')?;
            digits.parse::<u32>().ok().map(|n| n.to_string())
        });
        pid.is_some()
    });
    pid.unwrap()
}

#[test]
fn project_terminals_are_shells_apart_from_the_agents() {
    let f = fixture();
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    f.hub.subscribe(move |e| sink.lock().unwrap().push(e));
    let closed = |id: &str| {
        let events = events.lock().unwrap();
        events
            .iter()
            .filter(|e| matches!(e, HubEvent::TerminalClosed { id: gone } if gone == id))
            .count()
    };
    let project = f.repo.to_string_lossy().into_owned();

    let one = f.hub.open_terminal(&project).unwrap();
    let two = f.hub.open_terminal(&project).unwrap();
    assert_eq!((&*one.name, &*two.name), ("Terminal 1", "Terminal 2"));
    let elsewhere = f.dir.path().canonicalize().unwrap();
    let other = f.hub.open_terminal(&elsewhere.to_string_lossy()).unwrap();
    assert_eq!(other.name, "Terminal 1");
    assert!(f.hub.open_terminal("/no/such/folder").is_err());

    // Each is a shell at the root of its project, with no identity. A marker file
    // tells the folder: Git Bash writes a Windows path its own way.
    std::fs::write(f.repo.join("at-root"), "").unwrap();
    let (first, second) = (terminal(&f.hub, &one.id), terminal(&f.hub, &two.id));
    f.hub
        .input(
            &one.id,
            "test -f at-root && echo \"root:[$ORPHEUS_TOKEN$ORPHEUS_AGENT_ID]\"\r",
        )
        .unwrap();
    wait_for("the folder", || contains(&first, "root:[]"));
    assert!(!contains(&second, "root:"));
    f.hub.resize(&one.id, 90, 20).unwrap();

    // They are not agents and leave the limit alone.
    assert!(f.hub.agents().is_empty());
    assert_eq!((f.hub.running(), f.hub.terminals().len()), (0, 3));
    let mut settings = f.hub.settings();
    settings.saving.enabled = true;
    settings.saving.max_live_agents = 1;
    f.hub.save_settings(settings).unwrap();
    new_dev(&f, false);

    // An exit takes it off the list, and its number is free again.
    f.hub.input(&one.id, "exit\r").unwrap();
    wait_for("the exit", || closed(&one.id) == 1);
    assert_eq!(f.hub.terminals().len(), 2);
    assert!(f.hub.attach(&one.id, Box::new(|_| {})).is_err());
    let again = f.hub.open_terminal(&project).unwrap();
    assert_eq!(again.name, "Terminal 1");

    // Closing ends what was running, and says so once.
    let pid = long_command(&f.hub, &again.id);
    assert!(alive(&pid));
    f.hub.close_terminal(&again.id);
    wait_for("the command to end", || !alive(&pid));
    f.hub.close_terminal(&again.id);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(closed(&again.id), 1);

    let pid = long_command(&f.hub, &two.id);
    f.hub.shutdown();
    wait_for("the terminals to end", || {
        f.hub.terminals().is_empty() && !alive(&pid)
    });
    assert!(f.hub.open_terminal(&project).is_err());
}

#[test]
fn a_project_can_be_taken_off_the_list_without_touching_its_folder() {
    let f = fixture();
    let root = f.hub.add_project(&f.repo.to_string_lossy()).unwrap();
    assert!(f.hub.projects().unwrap().contains(&root));
    f.hub.open_terminal(&root).unwrap();
    f.hub.remove_project(&root).unwrap();
    assert!(!f.hub.projects().unwrap().contains(&root));
    assert!(f.hub.terminals().is_empty());
    assert!(f.repo.is_dir());
    // Removing what is not there is not an error.
    f.hub.remove_project(&root).unwrap();
}

/// A transcript in the fixture's Claude folder, and a session file when `open`.
fn outside_session(f: &Fixture, id: &str, cwd: &Path, open: bool) {
    let claude = canonical(f.dir.path()).unwrap().join("claude");
    let project = claude.join("projects/outside");
    std::fs::create_dir_all(&project).unwrap();
    let line = json!({"type": "user", "uuid": "u", "cwd": cwd, "entrypoint": "cli",
        "message": {"content": "Started elsewhere"}});
    std::fs::write(project.join(format!("{id}.jsonl")), format!("{line}\n")).unwrap();
    if open {
        std::fs::create_dir_all(claude.join("sessions")).unwrap();
        let file = json!({"pid": std::process::id(), "sessionId": id, "cwd": cwd,
            "kind": "interactive", "status": "idle"});
        std::fs::write(claude.join("sessions/1.json"), file.to_string()).unwrap();
    }
}

/// A fake claude that shows the arguments it received.
fn echo_arguments(f: &Fixture) {
    let fake = canonical(f.dir.path()).unwrap().join("fake-claude");
    script(&fake, "#!/bin/sh\necho \"$*\"\nstty -echo\nexec cat\n");
}

#[test]
fn an_ended_session_is_resumed_as_a_task() {
    let f = fixture();
    echo_arguments(&f);
    outside_session(&f, "ended-1", &f.repo, false);
    let listed = f.hub.recent_sessions();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].title, "Started elsewhere");
    assert!(f.hub.sessions().is_empty());
    let read = f.hub.session_chat("ended-1", None, None).unwrap();
    assert_eq!(read.entries.len(), 1);
    for id in ["../ended-1", "outside/ended-1", "unknown"] {
        assert!(f.hub.session_chat(id, None, None).is_err(), "{id}");
        assert!(f.hub.adopt_session(id).is_err(), "{id}");
    }

    let a = f.hub.adopt_session("ended-1").unwrap();
    assert_eq!(a.session_id.as_deref(), Some("ended-1"));
    assert_eq!(a.title, "Started elsewhere");
    assert!(a.worktree.is_none() && a.transcript_path.is_some());
    let screen = terminal(&f.hub, &a.id);
    wait_for("the resume argument", || {
        contains(&screen, "--resume=ended-1")
    });
    assert!(!contains(&screen, "--fork-session"));
    assert!(f.hub.recent_sessions().is_empty());
    assert!(f.hub.adopt_session("ended-1").is_err(), "already a task");
    f.hub.shutdown();
}

#[test]
fn an_open_session_is_copied() {
    let f = fixture();
    echo_arguments(&f);
    outside_session(&f, "open-1", &f.repo, true);
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    f.hub.subscribe(move |event| {
        if let HubEvent::Sessions { sessions } = event {
            sink.lock().unwrap().push(sessions.len());
        }
    });
    assert_eq!(f.hub.sessions().len(), 1);
    assert_eq!(f.hub.sessions().len(), 1);

    let a = f.hub.adopt_session("open-1").unwrap();
    assert!(a.session_id.is_none() && a.transcript_path.is_none() && a.worktree.is_none());
    let screen = terminal(&f.hub, &a.id);
    wait_for("the fork arguments", || {
        contains(&screen, "--resume=open-1") && contains(&screen, "--fork-session")
    });
    // Told only when it changed: the original stays open.
    assert_eq!(*seen.lock().unwrap(), [1]);
    f.hub.shutdown();
}

#[test]
fn a_session_whose_folder_is_gone_is_not_adopted() {
    let f = fixture();
    let gone = f.repo.join("gone");
    outside_session(&f, "gone-1", &gone, false);
    let error = f.hub.adopt_session("gone-1").unwrap_err().to_string();
    assert!(error.contains("no longer exists"), "{error}");
    assert!(f.hub.agents().is_empty());
    f.hub.shutdown();
}

// ----- the project's check -----

/// Writes `check` in the main checkout, without approving it.
fn set_check(f: &Fixture, command: &str) {
    let file = format!("check = {command:?}\n");
    std::fs::write(f.repo.join(".orpheus.toml"), file).unwrap();
}

fn trust(f: &Fixture) {
    let project = f.repo.to_string_lossy();
    let setup = f.hub.project_setup(&project).unwrap();
    f.hub.trust_project(&project, &setup.commands).unwrap();
}

/// Commits the file, so it is not part of any diff, and approves it.
fn approved_check(f: &Fixture, command: &str) {
    set_check(f, command);
    worktree::git(&f.repo, &["add", "."]).unwrap();
    worktree::git(&f.repo, &["commit", "-q", "-m", "check"]).unwrap();
    trust(f);
}

/// A file outside the repository, to see what ran.
fn outside(f: &Fixture, name: &str) -> String {
    sh_path(&canonical(f.dir.path()).unwrap().join(name))
}

fn lines(path: &str) -> usize {
    std::fs::read_to_string(path).map_or(0, |t| t.lines().count())
}

/// A running Claude agent in the project itself.
fn checked_agent(f: &Fixture) -> Agent {
    let agent = new_dev(f, false);
    f.hub.handle_hook(&agent.id, &event("SessionStart"));
    agent
}

fn change(agent: &Agent, content: &str) {
    std::fs::write(Path::new(&agent.cwd).join("a.txt"), content).unwrap();
}

fn state_of(f: &Fixture, id: &str) -> Option<CheckState> {
    f.hub.agent(id).unwrap().check.map(|c| c.state)
}

/// Ends a turn and waits for its check.
fn stop(f: &Fixture, id: &str) {
    f.hub.handle_hook(id, &event("Stop"));
    until(|| state_of(f, id) != Some(CheckState::Running));
}

#[test]
fn a_check_runs_once_for_each_diff() {
    let f = fixture();
    let ran = outside(&f, "ran");
    approved_check(&f, &format!("echo x >> '{ran}'"));
    let agent = checked_agent(&f);
    stop(&f, &agent.id);
    assert_eq!((lines(&ran), state_of(&f, &agent.id)), (0, None), "no diff");

    change(&agent, "two\n");
    stop(&f, &agent.id);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::Passed));
    stop(&f, &agent.id);
    assert_eq!(lines(&ran), 1, "same diff");
    // The same line counts, another content.
    change(&agent, "six\n");
    stop(&f, &agent.id);
    assert_eq!(lines(&ran), 2);
    // The user can ask again.
    f.hub.rerun_check(&agent.id).unwrap();
    until(|| lines(&ran) == 3 && state_of(&f, &agent.id) == Some(CheckState::Passed));
    f.hub.shutdown();
}

#[test]
fn a_failure_goes_back_to_the_agent_and_a_pass_resets_the_rounds() {
    let f = fixture();
    let fixed = outside(&f, "fixed");
    approved_check(
        &f,
        &format!("test -f '{fixed}' || {{ echo boom; exit 1; }}"),
    );
    let agent = checked_agent(&f);
    let screen = terminal(&f.hub, &agent.id);
    let card = || f.hub.agent(&agent.id).unwrap();

    change(&agent, "two\n");
    stop(&f, &agent.id);
    let check = card().check.unwrap();
    assert_eq!((check.state, check.round), (CheckState::Failed, 1));
    assert_eq!(check.output, "boom");
    assert_eq!(card().state, AgentState::Working);
    wait_for("the failure", || contains(&screen, "round 1 of 3"));

    std::fs::write(&fixed, "").unwrap();
    change(&agent, "three\n");
    stop(&f, &agent.id);
    let check = card().check.unwrap();
    assert_eq!((check.state, check.round), (CheckState::Passed, 0));
    assert_eq!(card().state, AgentState::Done);
    f.hub.shutdown();
}

#[test]
fn a_check_that_keeps_failing_stops_at_three_until_the_user_writes() {
    let f = fixture();
    approved_check(&f, "exit 1");
    let agent = checked_agent(&f);
    let card = || f.hub.agent(&agent.id).unwrap();
    let round = |content: &str| {
        change(&agent, content);
        stop(&f, &agent.id);
        card().check.unwrap().round
    };
    for (i, content) in ["1\n", "2\n", "3\n"].iter().enumerate() {
        assert_eq!(round(content), i as u32 + 1);
        assert_eq!(card().state, AgentState::Working);
        // The check's own message arrives as a prompt too, and counts nothing.
        f.hub.handle_hook(&agent.id, &event("UserPromptSubmit"));
    }
    assert_eq!(round("4\n"), 3);
    assert_eq!(card().state, AgentState::Done, "not sent back");

    f.hub.instruct(&agent.id, "Try another way").unwrap();
    assert_eq!(card().check.unwrap().round, 0);
    assert_eq!(round("5\n"), 1);
    f.hub.shutdown();
}

#[test]
fn a_check_that_takes_too_long_is_killed_with_what_it_started() {
    let f = fixture();
    let pid = outside(&f, "pid");
    approved_check(&f, &format!("sleep 300 & echo $! > '{pid}'; wait"));
    f.hub.set_check_limit(Duration::from_millis(500));
    let agent = checked_agent(&f);
    change(&agent, "two\n");
    stop(&f, &agent.id);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::TimedOut));
    // A timeout is only shown.
    assert_eq!(f.hub.agent(&agent.id).unwrap().state, AgentState::Done);
    let child = std::fs::read_to_string(&pid).unwrap();
    wait_for("the child to die", || !alive(child.trim()));

    // Shutting down kills a check under way and leaves none as running.
    std::fs::remove_file(&pid).unwrap();
    f.hub.set_check_limit(Duration::from_secs(60));
    change(&agent, "three\n");
    f.hub.handle_hook(&agent.id, &event("Stop"));
    wait_for("the check to start", || lines(&pid) == 1);
    let child = std::fs::read_to_string(&pid).unwrap();
    f.hub.shutdown();
    assert_ne!(state_of(&f, &agent.id), Some(CheckState::Running));
    wait_for("the child to die", || !alive(child.trim()));
}

#[test]
fn only_an_approved_command_runs_and_only_from_the_main_checkout() {
    let f = fixture();
    let (ran, evil) = (outside(&f, "ran"), outside(&f, "evil"));
    set_check(&f, &format!("echo x >> '{ran}'"));
    let agent = checked_agent(&f);
    change(&agent, "two\n");
    stop(&f, &agent.id);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::Untrusted));
    assert_eq!(lines(&ran), 0);

    trust(&f);
    stop(&f, &agent.id);
    assert_eq!(
        (state_of(&f, &agent.id), lines(&ran)),
        (Some(CheckState::Passed), 1)
    );

    set_check(&f, &format!("echo x >> '{evil}'"));
    change(&agent, "three\n");
    stop(&f, &agent.id);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::Untrusted));
    assert_eq!(lines(&evil), 0, "changed since it was approved");

    set_check(&f, &format!("echo x >> '{ran}'"));
    let tree = new_dev(&f, true);
    f.hub.handle_hook(&tree.id, &event("SessionStart"));
    let file = format!("check = \"echo x >> '{evil}'\"\n");
    std::fs::write(Path::new(&tree.cwd).join(".orpheus.toml"), file).unwrap();
    stop(&f, &tree.id);
    assert_eq!(state_of(&f, &tree.id), Some(CheckState::Passed));
    assert_eq!((lines(&ran), lines(&evil)), (2, 0));
    f.hub.shutdown();
}

#[test]
fn a_result_is_dropped_when_the_work_moved_on() {
    let f = fixture();
    let (started, gate) = (outside(&f, "started"), outside(&f, "gate"));
    approved_check(
        &f,
        &format!("echo x >> '{started}'; while [ ! -f '{gate}' ]; do sleep 0.05; done; exit 1"),
    );
    let agent = checked_agent(&f);
    change(&agent, "two\n");
    f.hub.handle_hook(&agent.id, &event("Stop"));
    wait_for("the check", || lines(&started) == 1);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::Running));
    f.hub.handle_hook(&agent.id, &event("UserPromptSubmit"));
    assert_eq!(state_of(&f, &agent.id), None);

    // The diff changes under a check, with no new turn.
    f.hub.handle_hook(&agent.id, &event("Stop"));
    wait_for("the check", || lines(&started) == 2);
    change(&agent, "three\n");
    std::fs::write(&gate, "").unwrap();
    until(|| state_of(&f, &agent.id).is_none());
    assert_eq!(f.hub.agent(&agent.id).unwrap().state, AgentState::Done);

    // The next end of turn checks again.
    stop(&f, &agent.id);
    assert_eq!(state_of(&f, &agent.id), Some(CheckState::Failed));
    f.hub.shutdown();
}

/// The bodies of the reports that reached `to`.
fn reports(f: &Fixture, to: &str) -> Vec<String> {
    let messages = f.hub.messages().unwrap();
    let mine = messages
        .into_iter()
        .filter(|m| m.to_agent == to && m.kind == MessageKind::WorkerDone);
    mine.map(|m| m.body).collect()
}

#[test]
fn a_worker_report_waits_for_its_check_and_is_delivered_once() {
    let f = fixture();
    let fixed = outside(&f, "fixed");
    approved_check(&f, &format!("test -f '{fixed}'"));
    let lead = coordinator(&f, false);
    let worker = start_worker(&f, &lead.id, true).unwrap();
    let screen = terminal(&f.hub, &worker.id);
    change(&worker, "two\n");
    done(&f, &worker.id).unwrap();
    assert!(done(&f, &worker.id).is_err(), "only once");
    assert!(reports(&f, &lead.id).is_empty());

    stop(&f, &worker.id);
    wait_for("the failure", || contains(&screen, "Your report is held"));
    assert!(reports(&f, &lead.id).is_empty());
    let ls = f.hub.worker(&lead.id, WorkerRequest::Ls).unwrap();
    assert!(ls.contains("check: failed"), "{ls}");

    std::fs::write(&fixed, "").unwrap();
    change(&worker, "three\n");
    stop(&f, &worker.id);
    until(|| reports(&f, &lead.id).len() == 1);
    assert!(reports(&f, &lead.id)[0].contains("Check: passed."));
    stop(&f, &worker.id);
    assert_eq!(reports(&f, &lead.id).len(), 1);
    // No reminder on top of the failure, and none after a report.
    assert!(!contains(&screen, "without reporting"));

    // With nothing new to check, a report goes at the end of the turn.
    let send = WorkerRequest::Send {
        id: worker.id.clone(),
        body: "Confirm".into(),
    };
    f.hub.worker(&lead.id, send).unwrap();
    done(&f, &worker.id).unwrap();
    stop(&f, &worker.id);
    until(|| reports(&f, &lead.id).len() == 2);
    f.hub.shutdown();
}

#[test]
fn a_held_report_is_delivered_when_the_worker_exits() {
    let f = fixture();
    approved_check(&f, "true");
    let lead = coordinator(&f, false);
    let worker = start_worker(&f, &lead.id, true).unwrap();
    done(&f, &worker.id).unwrap();
    assert!(reports(&f, &lead.id).is_empty());
    f.hub.kill_agent(&worker.id);
    until(|| reports(&f, &lead.id).len() == 1);
    assert_eq!(received(&f, &lead.id), [MessageKind::WorkerDone]);
    f.hub.shutdown();
}

#[test]
fn a_coordinator_with_workers_at_work_is_not_checked() {
    let f = fixture();
    let ran = outside(&f, "ran");
    approved_check(&f, &format!("echo x >> '{ran}'"));
    let lead = coordinator(&f, false);
    let worker = start_worker(&f, &lead.id, false).unwrap();
    change(&lead, "two\n");
    stop(&f, &lead.id);
    assert_eq!(state_of(&f, &lead.id), None);
    // Nor is a worker in its coordinator's folder.
    stop(&f, &worker.id);
    assert_eq!(state_of(&f, &worker.id), None);
    assert_eq!(lines(&ran), 0);
    f.hub.shutdown();
}

fn compactions(screen: &Mutex<Vec<u8>>) -> usize {
    String::from_utf8_lossy(&screen.lock().unwrap())
        .matches("/compact")
        .count()
}

#[test]
fn a_full_context_is_compacted_once_for_each_crossing() {
    let f = fixture();
    let mut settings = f.hub.settings();
    settings.compact_at = Some(70);
    f.hub.save_settings(settings).unwrap();
    let lead = coordinator(&f, false);
    let worker = start_worker(&f, &lead.id, false).unwrap();
    f.hub.handle_hook(&worker.id, &event("SessionStart"));
    let screen = terminal(&f.hub, &worker.id);
    let fill = |percent: u8| {
        f.hub
            .report_context(&worker.id, &json!({ "used_percentage": percent }))
    };

    fill(75);
    wait_for("the compaction", || compactions(&screen) > 0);
    let first = compactions(&screen);
    f.hub.handle_hook(&worker.id, &event("SessionStart"));
    // Its end is not a turn that ended without a report.
    f.hub.handle_hook(&worker.id, &event("Stop"));
    fill(80);
    assert!(f.hub.agent(&worker.id).unwrap().compacted);
    assert_eq!(f.hub.agent(&worker.id).unwrap().silent_stops, 0);

    fill(30);
    assert!(!f.hub.agent(&worker.id).unwrap().compacted);
    assert_eq!(compactions(&screen), first);
    fill(75);
    wait_for("another compaction", || compactions(&screen) > first);
    f.hub.shutdown();
}

#[test]
fn a_task_over_the_spend_limit_gets_no_more_resends() {
    let f = fixture();
    approved_check(&f, "exit 1");
    let mut settings = f.hub.settings();
    settings.spend_warning = Some(0.01);
    f.hub.save_settings(settings).unwrap();
    let agent = checked_agent(&f);
    let card = || f.hub.agent(&agent.id).unwrap();
    let transcript = f.dir.path().join("session.jsonl");
    let line = json!({"type":"assistant","timestamp":"2026-12-14T10:00:00Z","requestId":"r",
        "message":{"id":"m","model":"claude-sonnet-5","usage":{"input_tokens":1_000_000,"output_tokens":0}}});
    std::fs::write(&transcript, format!("{line}\n")).unwrap();
    let ended = HookEvent {
        transcript_path: Some(transcript.to_string_lossy().into_owned()),
        ..event("Stop")
    };

    change(&agent, "two\n");
    f.hub.handle_hook(&agent.id, &ended);
    until(|| state_of(&f, &agent.id) == Some(CheckState::Failed));
    assert!(card().over_spend && card().spend_hold);
    assert_eq!(card().check.unwrap().round, 0);
    assert_eq!(card().state, AgentState::Done, "not sent back");

    f.hub.instruct(&agent.id, "Go on").unwrap();
    assert!(card().over_spend && !card().spend_hold);
    change(&agent, "three\n");
    stop(&f, &agent.id);
    assert_eq!(card().check.unwrap().round, 1);
    f.hub.shutdown();
}

fn team_lead(f: &Fixture, team: &[&str], no_bots: bool) -> Agent {
    let lead = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "Ship the feature".into(),
            coordinator: true,
            team: team.iter().map(|n| n.to_string()).collect(),
            no_bots,
            ..Default::default()
        })
        .unwrap();
    f.hub.handle_hook(&lead.id, &event("SessionStart"));
    lead
}

fn start_as(f: &Fixture, lead: &str, agent: &str) -> anyhow::Result<String> {
    f.hub.worker(
        lead,
        WorkerRequest::Start {
            spec: "Write the tests".into(),
            agent: Some(agent.into()),
            new_worktree: false,
            name: None,
            model: None,
            effort: None,
        },
    )
}

#[test]
fn a_coordinator_keeps_to_its_team() {
    let f = fixture();
    let lead = team_lead(&f, &["dev"], false);
    let refused = start_as(&f, &lead.id, "bot:reviewer")
        .unwrap_err()
        .to_string();
    assert!(refused.contains("bot:dev"), "{refused}");
    let text = start_as(&f, &lead.id, "bot:dev").unwrap();
    let id = text.split_whitespace().next().unwrap();
    let worker = f.hub.agent(id.trim_start_matches("worker:")).unwrap();
    // Held to the same team, without becoming a coordinator.
    assert!(!worker.coordinator && worker.team == ["dev"]);
    assert!(start_as(&f, &worker.id, "bot:reviewer").is_err());
    start_as(&f, &lead.id, "claude").unwrap();
    f.hub.shutdown();
}

#[test]
fn no_bots_differs_from_no_team_chosen() {
    let f = fixture();
    let none = team_lead(&f, &[], true);
    assert!(start_as(&f, &none.id, "bot:dev").is_err());
    start_as(&f, &none.id, "claude").unwrap();
    let open = team_lead(&f, &[], false);
    start_as(&f, &open.id, "bot:reviewer").unwrap();
    f.hub.shutdown();
}

#[test]
fn the_roster_is_read_again_when_a_coordinator_resumes() {
    let f = fixture();
    echo_arguments(&f);
    let bot = f.dir.path().join("bots/dev/bot.json");
    std::fs::write(&bot, r#"{"agent":"claude","role":"Old role"}"#).unwrap();
    let lead = team_lead(&f, &["dev"], false);
    let screen = terminal(&f.hub, &lead.id);
    wait_for("the roster", || contains(&screen, "Old role"));
    std::fs::write(&bot, r#"{"agent":"claude","role":"New role"}"#).unwrap();
    let mut hook = event("SessionStart");
    hook.session_id = Some("team-1".into());
    f.hub.handle_hook(&lead.id, &hook);
    f.hub.kill_agent(&lead.id);
    wait_for("the exit", || {
        f.hub.agent(&lead.id).unwrap().state == AgentState::Exited
    });
    f.hub.resume_agent(&lead.id).unwrap();
    let screen = terminal(&f.hub, &lead.id);
    wait_for("the new role", || contains(&screen, "New role"));
    f.hub.shutdown();
}

#[test]
fn an_agent_saved_before_teams_still_loads() {
    let f = fixture();
    let lead = team_lead(&f, &["dev"], false);
    let mut saved = serde_json::to_value(&lead).unwrap();
    let fields = saved.as_object_mut().unwrap();
    fields.remove("team");
    fields.remove("no_bots");
    let old: Agent = serde_json::from_value(saved).unwrap();
    assert!(old.team.is_empty() && !old.no_bots);
    f.hub.shutdown();
}

#[test]
fn editor_tools_require_separate_workspace_approval() {
    let f = fixture();
    let a = coordinator(&f, false);
    let root = Path::new(&a.cwd);
    std::fs::write(root.join("test.ts"), "let x = 1").unwrap();
    let bin = root.join("node_modules/.bin");
    std::fs::create_dir_all(&bin).unwrap();
    for tool in ["oxlint", "biome"] {
        script(&bin.join(tool), "#!/bin/sh\ntouch launched\necho '{}'\n");
    }
    assert!(f.hub.project_setup(&a.project).unwrap().trusted);
    let run = || {
        f.hub.editor_read(&a.id, "test.ts").unwrap();
        f.hub.editor_lint(&a.id, "test.ts").unwrap();
        f.hub.editor_format(&a.id, "test.ts", "x").unwrap();
    };
    run();
    assert!(!root.join("launched").exists());
    f.hub.editor_allow_tools(&a.id, true).unwrap();
    run();
    std::fs::remove_file(root.join("launched")).unwrap();
    f.hub.editor_allow_tools(&a.id, false).unwrap();
    run();
    assert!(!root.join("launched").exists());
    f.hub.shutdown();
}

#[test]
fn profile_is_used_for_lead_worker_and_resume_and_skips_global_naming() {
    use orpheus_core::settings::AccountProfile;
    let f = fixture();
    let root = canonical(f.dir.path()).unwrap();
    let log = root.join("launches");
    let profile = root.join("work profile");
    script(
        &root.join("fake-claude"),
        &format!(
            "#!/bin/sh\necho \"$CLAUDE_CONFIG_DIR\" >> '{}'\n[ \"$1\" = -p ] && exit 0\nexec cat\n",
            sh_path(&log)
        ),
    );
    let mut settings = f.hub.settings();
    settings.accounts.push(AccountProfile {
        id: "work".into(),
        config_dir: profile.to_string_lossy().into_owned(),
        ..Default::default()
    });
    f.hub.save_settings(settings).unwrap();
    let create = |account: &str| {
        f.hub.create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "private task".into(),
            coordinator: true,
            account: Some(account.into()),
            worktree: true,
            ..Default::default()
        })
    };
    assert!(create("missing").is_err());
    let lead = create("work").unwrap();
    f.hub.handle_hook(
        &lead.id,
        &HookEvent {
            session_id: Some("work-session".into()),
            ..event("SessionStart")
        },
    );
    let worker = start_worker(&f, &lead.id, false).unwrap();
    assert_eq!(worker.account, lead.account);
    until(|| {
        std::fs::read_to_string(&log)
            .unwrap_or_default()
            .lines()
            .count()
            >= 2
    });
    f.hub.kill_agent(&lead.id);
    until(|| f.hub.agent(&lead.id).unwrap().state == AgentState::Exited);
    f.hub.resume_agent(&lead.id).unwrap();
    until(|| std::fs::read_to_string(&log).unwrap().lines().count() >= 3);
    let logged = std::fs::read_to_string(&log).unwrap();
    assert_eq!(
        logged.lines().collect::<Vec<_>>(),
        vec![profile.to_string_lossy(); 3]
    );
    f.hub.shutdown();
}

#[test]
fn editor_saves_require_a_current_text_revision_and_preserve_permissions() {
    let f = fixture();
    let a = coordinator(&f, false);
    let path = f.repo.join("a.txt");
    let read = || f.hub.editor_read(&a.id, "a.txt");
    let save = |rev: &str| f.hub.editor_write(&a.id, "a.txt", "mine", rev);
    let old = read().unwrap();
    std::fs::write(&path, "theirs").unwrap();
    assert!(save(&old.revision).is_err());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "theirs");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o751)).unwrap();
    }
    let perms = path.metadata().unwrap().permissions();
    let saved = save(&read().unwrap().revision).unwrap();
    assert_eq!(saved.revision, read().unwrap().revision);
    assert_eq!(perms, path.metadata().unwrap().permissions());
    std::fs::write(&path, [0xff]).unwrap();
    assert!(read().is_err() && save("").is_err());
    std::fs::write(&path, [0]).unwrap();
    assert!(save("").is_err());
    std::fs::remove_file(&path).unwrap();
    assert!(save(&saved.revision).is_err() && !path.exists());
    f.hub.shutdown();
}

#[test]
fn editor_file_operations_never_replace_files_or_delete_directories() {
    let f = fixture();
    let a = coordinator(&f, false);
    let id = &a.id;
    f.hub.editor_create(id, "b.txt", false).unwrap();
    assert!(f.hub.editor_create(id, "a.txt", false).is_err());
    assert!(f.hub.editor_rename(id, "b.txt", "a.txt").is_err());
    assert_eq!(f.hub.editor_read(id, "a.txt").unwrap().content, "one\n");
    f.hub.editor_rename(id, "b.txt", "dir/c.txt").unwrap();
    assert!(f.hub.editor_delete(id, "dir").is_err());
    assert!(f.repo.join("dir/c.txt").exists());
    f.hub.shutdown();
}

#[test]
fn cleanup_rechecks_ownership_live_users_and_detached_commits() {
    let f = fixture();
    let a = new_dev(&f, true);
    let dir = Path::new(&a.cwd);
    let external = f.dir.path().join("external");
    worktree::git(
        &f.repo,
        &["worktree", "add", "--detach", external.to_str().unwrap()],
    )
    .unwrap();
    let prune = |force| f.hub.prune_worktree(&a.project, &a.cwd, force);
    assert_eq!(f.hub.list_worktrees().unwrap().len(), 1);
    assert!(
        f.hub
            .prune_worktree(&a.project, external.to_str().unwrap(), true)
            .is_err()
    );
    assert!(prune(true).is_err());
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    std::fs::write(dir.join("new"), "keep").unwrap();
    assert!(prune(false).is_err());
    worktree::git(dir, &["checkout", "--detach"]).unwrap();
    worktree::git(dir, &["add", "new"]).unwrap();
    worktree::git(dir, &["commit", "-m", "detached"]).unwrap();
    assert_eq!(f.hub.list_worktrees().unwrap()[0].unmerged_commits, Some(1));
    assert!(prune(false).is_err() && prune(true).is_err());
    worktree::git(dir, &["checkout", "-b", "saved"]).unwrap();
    f.hub.archive_agent(&a.id, false, false).unwrap();
    prune(true).unwrap();
    assert!(
        worktree::branches(&f.repo)
            .unwrap()
            .contains(&"saved".to_string())
    );
}

#[test]
fn sending_to_exited_codex_relaunches_the_original_conversation() {
    check_codex_resume(false);
}

#[test]
fn sending_to_exited_codex_after_hub_restart_resumes_the_recorded_session() {
    check_codex_resume(true);
}

fn check_codex_resume(restart: bool) {
    use orpheus_core::agent::AgentKind;
    let f = fixture();
    let fake = f.dir.path().join("codex-fake");
    let log = f.dir.path().join("codex.log");
    script(
        &fake,
        &format!("#!/bin/sh\necho \"$*\" >> '{}'\nexec cat\n", sh_path(&log)),
    );
    let mut settings = f.hub.settings();
    settings
        .providers
        .entry("codex".into())
        .or_default()
        .command = Some(fake.to_string_lossy().into_owned());
    f.hub.save_settings(settings).unwrap();
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            kind: Some(AgentKind::Codex),
            prompt: "first".into(),
            ..Default::default()
        })
        .unwrap();
    until(|| log.exists());
    f.hub.handle_hook(
        &a.id,
        &HookEvent {
            session_id: Some("session-42".into()),
            ..event("SessionStart")
        },
    );
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    let hub = if restart {
        f.hub.shutdown();
        Hub::start(test_config(&canonical(f.dir.path()).unwrap())).unwrap()
    } else {
        f.hub.clone()
    };
    hub.instruct(&a.id, "please continue").unwrap();
    until(|| std::fs::read_to_string(&log).unwrap().lines().count() == 2);
    let logged = std::fs::read_to_string(&log).unwrap();
    let second = logged.lines().nth(1).unwrap();
    assert!(
        second.contains("resume") && second.contains("session-42 please continue"),
        "{second}"
    );
    hub.shutdown();
}

#[test]
fn live_launch_settings_cannot_be_changed_by_typing_into_a_terminal() {
    let f = fixture();
    let a = new_dev(&f, false);
    let change = || {
        f.hub.update_agent_config(
            &a.id,
            Some("different".into()),
            None,
            Some("default".into()),
        )
    };
    assert!(change().is_err());
    assert_eq!(f.hub.agent(&a.id).unwrap().model, a.model);
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    assert_eq!(
        change().unwrap().permission_mode.as_deref(),
        Some("default")
    );
}

#[test]
fn disabled_providers_cannot_launch_even_when_requested_directly() {
    use orpheus_core::agent::AgentKind;
    let f = fixture();
    let mut settings = f.hub.settings();
    settings.default_agent = AgentKind::Claude;
    settings
        .providers
        .entry("claude".into())
        .or_default()
        .enabled = false;
    assert_ne!(
        f.hub.save_settings(settings).unwrap().default_agent,
        AgentKind::Claude
    );
    assert!(
        f.hub
            .create_agent(CreateAgent {
                project: f.repo.to_string_lossy().into_owned(),
                kind: Some(AgentKind::Claude),
                prompt: "disabled".into(),
                ..Default::default()
            })
            .is_err()
    );
    assert!(f.hub.agents().is_empty());
}

#[test]
fn custom_definitions_stay_in_the_configured_home_and_deletion_clears_defaults() {
    let f = fixture();
    let def = f
        .hub
        .save_custom_agent(orpheus_core::custom_agents::CustomAgentDef {
            id: "local".into(),
            name: "Local".into(),
            command: "local".into(),
            ..Default::default()
        })
        .unwrap();
    assert!(f.dir.path().join("agents/local.toml").exists());
    let mut settings = f.hub.settings();
    settings.default_custom_agent = Some(def.id.clone());
    settings.custom_default_model = Some("model".into());
    f.hub.save_settings(settings).unwrap();
    f.hub.delete_custom_agent(&def.id).unwrap();
    assert!(f.hub.list_custom_agents().is_empty());
    assert!(f.hub.settings().default_custom_agent.is_none());
    assert!(f.hub.settings().custom_default_model.is_none());
}

#[test]
fn mixed_race_passes_aider_a_single_message_argument() {
    let f = fixture();
    let fake = f.dir.path().join("aider");
    let log = f.dir.path().join("aider.args");
    script(
        &fake,
        &format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\n", sh_path(&log)),
    );
    f.hub
        .save_custom_agent(orpheus_core::custom_agents::CustomAgentDef {
            id: "local".into(),
            name: "Local".into(),
            command: fake.to_string_lossy().into_owned(),
            model_flag: Some("--model".into()),
            prompt_flag: Some("--message".into()),
            ..Default::default()
        })
        .unwrap();
    let agents = f
        .hub
        .create_race(RaceRequest {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "fix login with spaces".into(),
            runners: vec![
                Runner {
                    custom_agent: Some("local".into()),
                    model: Some("example".into()),
                    ..Default::default()
                },
                Runner {
                    bot: Some("dev".into()),
                    ..Default::default()
                },
            ],
            ..Default::default()
        })
        .unwrap();
    assert_eq!(agents[0].custom_agent.as_deref(), Some("local"));
    assert_eq!(agents[0].race, agents[1].race);
    until(|| log.exists());
    assert_eq!(
        std::fs::read_to_string(log)
            .unwrap()
            .lines()
            .collect::<Vec<_>>(),
        ["--model", "example", "--message", "fix login with spaces"]
    );
    f.hub.shutdown();
}

#[test]
fn late_host_tests_cannot_restore_removed_hosts_or_undo_preferences() {
    use std::io::{BufRead, BufReader, Write};
    let f = fixture();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let host = f
        .hub
        .reach_add_host(
            "remote",
            &listener.local_addr().unwrap().to_string(),
            false,
            Some("synthetic"),
            None,
        )
        .unwrap();
    let hub = f.hub.clone();
    let id = host.id.clone();
    let pending = std::thread::spawn(move || hub.reach_test_host(&id).unwrap());
    let (mut socket, _) = listener.accept().unwrap();
    let mut line = String::new();
    BufReader::new(&socket).read_line(&mut line).unwrap();
    let mut settings = f.hub.settings();
    f.hub.reach_remove_host(&host.id).unwrap();
    settings.cheap_explore = !settings.cheap_explore;
    orpheus_core::rpc::dispatch(&f.hub, "save_settings", &json!({"settings": settings})).unwrap();
    socket.write_all(b"{\"result\":[]}\n").unwrap();
    assert!(pending.join().unwrap().ok);
    let latest = f.hub.settings();
    assert!(latest.reach.hosts.is_empty());
    assert_eq!(latest.cheap_explore, settings.cheap_explore);
    assert_eq!(Settings::load(&f.dir.path().join("data")), latest);
}

#[test]
fn remote_terminal_reads_only_new_output_and_can_replay() {
    let f = fixture();
    let a = new_dev(&f, false);
    let read = |after| {
        let result =
            orpheus_core::rpc::dispatch(&f.hub, "pty_read", &json!({"id": a.id, "after": after}))
                .unwrap();
        serde_json::from_value::<(u64, bool, Vec<u8>)>(result).unwrap()
    };
    let (offset, reset, _) = read(None::<u64>);
    assert!(reset);
    orpheus_core::rpc::dispatch(
        &f.hub,
        "pty_input",
        &json!({"id": a.id, "data": "remote message\r"}),
    )
    .unwrap();
    until(|| String::from_utf8_lossy(&read(Some(offset)).2).contains("remote message"));
    let (next, reset, data) = read(Some(offset));
    assert!(!reset);
    assert_eq!(next - offset, data.len() as u64);
    assert!(read(Some(u64::MAX)).1);
    f.hub.shutdown();
}

#[test]
fn discovery_sign_in_and_launch_use_the_same_configured_cli_and_profile() {
    use orpheus_core::agent::AgentKind;
    use orpheus_core::settings::AccountProfile;
    let f = fixture();
    let root = canonical(f.dir.path()).unwrap();
    let log = root.join("profiles");
    let fake = root.join("fake codex");
    let work = root.join("new folder");
    script(
        &fake,
        &format!(
            r#"#!/bin/sh
echo "$CODEX_HOME $PROFILE $1" >> '{}'
if [ "$1" = debug ]; then
  echo '{{"models":[{{"slug":"work-model","visibility":"list","priority":1}}]}}'
fi
"#,
            sh_path(&log)
        ),
    );
    let mut settings = f.hub.settings();
    settings.accounts.push(AccountProfile {
        id: "work".into(),
        provider: AgentKind::Codex,
        config_dir: work.to_string_lossy().into_owned(),
        ..Default::default()
    });
    let base = settings.providers.entry("codex".into()).or_default();
    base.command = Some(fake.to_string_lossy().into_owned());
    base.env.insert("CODEX_HOME".into(), "wrong".into());
    let profile = settings.providers.entry("work".into()).or_default();
    profile.config_dir = Some(root.join("stale").to_string_lossy().into_owned());
    profile.env.insert("PROFILE".into(), "work".into());
    f.hub.save_settings(settings).unwrap();
    let catalog = f
        .hub
        .models_for(AgentKind::Codex, false, Some("work"))
        .unwrap();
    assert_eq!(catalog.models[0].value, "work-model");
    f.hub
        .auth_login_for("codex", Some("stale"), Some("work"))
        .unwrap();
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            account: Some("work".into()),
            kind: Some(AgentKind::Codex),
            prompt: "go".into(),
            ..Default::default()
        })
        .unwrap();
    until(|| std::fs::read_to_string(&log).unwrap().lines().count() == 3);
    let logged = std::fs::read_to_string(&log).unwrap();
    assert!(
        logged
            .lines()
            .all(|line| line.starts_with(&format!("{} work ", work.display()))),
        "{logged}"
    );
    assert!(logged.contains("work login") && logged.contains("work debug"));
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    f.hub.shutdown();
}

#[test]
fn native_codex_streams_tools_and_text_and_routes_steering_and_interrupt() {
    use orpheus_core::{agent::AgentKind, chat::Entry};
    let f = fixture();
    let cli = f.dir.path().join("codex-server");
    script(
        &cli,
        r#"#!/bin/sh
set -eu
[ "$1" = app-server ]
read -r init
echo '{"id":1,"result":{}}'
read -r ready
read -r start
echo '{"id":2,"result":{"thread":{"id":"session"}}}'
read -r turn
echo '{"method":"turn/started","params":{"turn":{"id":"turn-1"}}}'
echo '{"method":"item/started","params":{"item":{"type":"commandExecution","id":"cmd","command":"echo ok"}}}'
echo '{"method":"item/completed","params":{"item":{"type":"commandExecution","id":"cmd","status":"completed","aggregatedOutput":"ok"}}}'
echo '{"method":"item/agentMessage/delta","params":{"itemId":"msg","delta":"par"}}'
read -r steer
case "$steer" in *turn/steer*turn-1*) ;; *) exit 1 ;; esac
echo '{"method":"item/agentMessage/delta","params":{"itemId":"msg","delta":"tial"}}'
read -r stop
case "$stop" in *turn/interrupt*turn-1*) ;; *) exit 2 ;; esac
echo '{"method":"turn/completed","params":{"turn":{"status":"interrupted"}}}'
read -r next
"#,
    );
    let mut settings = f.hub.settings();
    settings
        .providers
        .entry("codex".into())
        .or_default()
        .command = Some(cli.to_string_lossy().into());
    f.hub.save_settings(settings).unwrap();
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into(),
            kind: Some(AgentKind::Codex),
            native: true,
            prompt: "one".into(),
            ..Default::default()
        })
        .unwrap();
    let read = || f.hub.chat(&a.id, None, None).unwrap();
    until(|| read().entries.len() == 4);
    let partial = read();
    assert!(matches!(&partial.entries[2],Entry::Result{output,..} if output=="ok"));
    f.hub.instruct(&a.id, "change direction").unwrap();
    until(|| {
        read()
            .entries
            .iter()
            .any(|e| matches!(e,Entry::Agent{text,..} if text=="partial"))
    });
    assert_eq!(
        f.hub
            .chat(&a.id, partial.cursor, None)
            .unwrap()
            .entries
            .len(),
        2
    );
    f.hub.pause(&a.id).unwrap();
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Idle);
    f.hub.shutdown();
}

#[test]
fn turn_checkpoints_keep_the_real_index_and_refuse_shared_or_staged_restores() {
    let f = fixture();
    let a = new_dev(&f, true);
    let cwd = Path::new(&a.cwd);
    let git = |args: &[&str]| worktree::git(cwd, args).unwrap();
    change(&a, "updated\n");
    std::fs::write(cwd.join("new.txt"), "new\n").unwrap();
    git(&["add", "a.txt"]);
    let staged = git(&["write-tree"]);
    stop(&f, &a.id);
    let turn = f.hub.turns(&a.id).unwrap()[0].id;
    let patch = f.hub.turn_diff(&a.id, turn).unwrap();
    assert!(patch.contains("+updated") && patch.contains("+new"));
    assert_eq!(staged, git(&["write-tree"]));
    assert!(f.hub.restore_turn(&a.id, turn).is_err());
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    assert!(f.hub.restore_turn(&a.id, turn).is_err());
    git(&["restore", "--staged", "a.txt"]);
    let recovery = f.hub.restore_turn(&a.id, turn).unwrap();
    assert!(git(&["show", &format!("{recovery}:a.txt")]).contains("updated"));
    assert!(!cwd.join("new.txt").exists());
    assert_eq!(std::fs::read_to_string(cwd.join("a.txt")).unwrap(), "one\n");
    let other = new_dev(&f, false);
    assert!(f.hub.turn_diff(&other.id, turn).is_err());
    f.hub.shutdown();
}

#[test]
fn conversation_forks_and_rewinds_keep_the_source_transcript_intact() {
    use orpheus_core::agent::AgentKind;
    let f = fixture();
    let a = new_dev(&f, false);
    let path = f.dir.path().join("chat.jsonl");
    let lines = [("u1", "hello"), ("u2", "again")]
        .map(|(id, text)| {
            json!({"type":"user","uuid":id,"message":{"role":"user","content":text}}).to_string()
        })
        .join("\n")
        + "\n";
    std::fs::write(&path, &lines).unwrap();
    f.hub.handle_hook(
        &a.id,
        &HookEvent {
            session_id: Some("original".into()),
            transcript_path: Some(path.to_string_lossy().into()),
            ..event("SessionStart")
        },
    );
    let hits = f.hub.search_threads("AgAin");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].message, "u2");
    assert_eq!(hits[0].id, a.id);
    assert!(f.hub.search_threads(" ").is_empty());
    let action = |fork| {
        f.hub.continue_thread(
            &a.id,
            fork,
            Some("u2".into()),
            AgentKind::Codex,
            Some("example".into()),
        )
    };
    assert!(action(false).is_err());
    let fork = action(true).unwrap();
    assert_eq!(fork.forked_from.as_deref(), Some(a.id.as_str()));
    assert_eq!(f.hub.chat(&fork.id, None, None).unwrap().entries.len(), 1);
    assert_eq!(f.hub.chat(&a.id, None, None).unwrap().entries.len(), 2);
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    let switched = action(false).unwrap();
    assert!(switched.session_id.is_none() && switched.bot.is_none());
    assert_eq!(switched.kind, AgentKind::Codex);
    assert_eq!(std::fs::read_to_string(path).unwrap(), lines);
    f.hub.shutdown();
    let hub = Hub::start(test_config(&canonical(f.dir.path()).unwrap())).unwrap();
    assert_eq!(hub.chat(&a.id, None, None).unwrap().entries.len(), 1);
    hub.shutdown();
}

#[test]
fn queued_followups_are_editable_claimed_once_and_paused_on_restart() {
    let f = fixture();
    let a = new_dev(&f, false);
    let output = terminal(&f.hub, &a.id);
    f.hub.handle_hook(&a.id, &event("UserPromptSubmit"));
    let queue = |op: &str, item: Option<i64>, text: &str| {
        f.hub.outbox(&a.id, op, item, Some(text.into())).unwrap()
    };
    let first = queue("queue", None, "draft")[0].id;
    queue("edit", Some(first), "edited followup");
    let second = queue("queue", None, "later")[1].id;
    queue("cancel", Some(second), "");
    assert_eq!(queue("list", None, "").len(), 1);
    stop(&f, &a.id);
    until(|| contains(&output, "edited followup"));
    until(|| queue("list", None, "").is_empty());
    assert!(f.hub.outbox(&a.id, "send", Some(first), None).is_err());
    queue("queue", None, "paused");
    f.hub.shutdown();
    let hub = Hub::start(test_config(&canonical(f.dir.path()).unwrap())).unwrap();
    assert_eq!(
        hub.outbox(&a.id, "list", None, None).unwrap()[0].status,
        "paused"
    );
    hub.shutdown();
}

#[test]
fn source_controls_stage_literal_paths_switch_and_sync_to_a_bare_remote() {
    let f = fixture();
    let a = new_dev(&f, false);
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    let git = |args: &[&str]| worktree::git(&f.repo, args).unwrap();
    git(&["init", "--bare", "../upstream.git"]);
    git(&["remote", "add", "origin", "../upstream.git"]);
    git(&["branch", "topic"]);
    let run = |op, v| f.hub.source(&a.id, None, op, v);
    std::fs::write(f.repo.join("[a].txt"), "new\n").unwrap();
    std::fs::write(f.repo.join("a.txt"), "edited\n").unwrap();
    assert!(run("stage", ".").is_err());
    assert!(run("switch", "topic").is_err());
    run("stage", "[a].txt").unwrap();
    assert_eq!(git(&["diff", "--cached", "--name-only"]).trim(), "[a].txt");
    run("unstage", "[a].txt").unwrap();
    assert_eq!(git(&["diff", "--cached", "--name-only"]), "");
    run("stage", "a.txt").unwrap();
    run("stage", "[a].txt").unwrap();
    let status = run("commit", "both").unwrap();
    assert!(status.changes.is_empty());
    assert!(run("show", "--help").is_err());
    assert!(
        run("show", &status.history[0].0)
            .unwrap()
            .patch
            .unwrap()
            .contains("+edited")
    );
    assert_eq!(
        run("push", "").unwrap().upstream.as_deref(),
        Some("origin/main")
    );
    run("pull", "").unwrap();
    assert_eq!(
        run("switch", "topic").unwrap().branch.as_deref(),
        Some("topic")
    );
    assert_eq!(f.hub.agent(&a.id).unwrap().branch.as_deref(), Some("topic"));
}

#[test]
fn project_scoped_settings_override_defaults_permissions_and_launch_env() {
    use orpheus_core::AgentKind;
    use std::collections::BTreeMap;
    let f = fixture();
    let other_repo = f.dir.path().join("other-repo");
    std::fs::create_dir_all(&other_repo).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test"],
    ] {
        worktree::git(&other_repo, args).unwrap();
    }
    std::fs::write(other_repo.join("a.txt"), "one\n").unwrap();
    worktree::git(&other_repo, &["add", "."]).unwrap();
    worktree::git(&other_repo, &["commit", "-q", "-m", "init"]).unwrap();
    let env_log = f.dir.path().join("codex-env.log");
    let fake_codex = f.dir.path().join("fake-codex-project");
    script(
        &fake_codex,
        &format!(
            "#!/bin/sh\nprintf '%s|%s|%s\\n' \"$GLOBAL_VAR\" \"$PROJECT_VAR\" \"$*\" >> '{}'\nexec cat\n",
            env_log.display()
        ),
    );

    let mut settings = f.hub.settings();
    settings.default_agent = AgentKind::Claude;
    settings.providers.insert(
        "codex".into(),
        orpheus_core::settings::ProviderConfig {
            enabled: true,
            command: Some(fake_codex.to_string_lossy().into_owned()),
            env: BTreeMap::from([("GLOBAL_VAR".into(), "from-global".into())]),
            ..Default::default()
        },
    );
    let project_key = canonical(&f.repo).unwrap().to_string_lossy().into_owned();
    settings.project_overrides.insert(
        project_key,
        orpheus_core::settings::ProjectSettings {
            default_agent: Some(AgentKind::Codex),
            permission_mode: Some("accept-edits".into()),
            codex: Some(orpheus_core::settings::AgentDefaults {
                model: Some("gpt-5-project".into()),
                effort: Some("high".into()),
            }),
            providers: BTreeMap::from([(
                "codex".into(),
                orpheus_core::settings::ProjectProviderOverride {
                    env: BTreeMap::from([("PROJECT_VAR".into(), "from-project".into())]),
                    ..Default::default()
                },
            )]),
            ..Default::default()
        },
    );
    f.hub.save_settings(settings).unwrap();

    let scoped = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into_owned(),
            prompt: "scoped task".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(scoped.kind, AgentKind::Codex);
    assert_eq!(scoped.model.as_deref(), Some("gpt-5-project"));
    assert_eq!(scoped.effort.as_deref(), Some("high"));
    assert_eq!(scoped.permission_mode.as_deref(), Some("accept-edits"));

    until(|| {
        env_log.exists()
            && std::fs::read_to_string(&env_log)
                .unwrap()
                .contains("from-project")
    });
    let log = std::fs::read_to_string(&env_log).unwrap();
    assert!(log.contains("from-global|from-project|"));

    let inherited = f
        .hub
        .create_agent(CreateAgent {
            project: other_repo.to_string_lossy().into_owned(),
            prompt: "global task".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(inherited.kind, AgentKind::Claude);
    assert_eq!(inherited.permission_mode, None);

    f.hub.kill_agent(&scoped.id);
    f.hub.kill_agent(&inherited.id);
}

#[test]
fn mcp_skills_and_secrets_inject_into_launches_and_mask_values() {
    use orpheus_core::AgentKind;
    use orpheus_core::extensions::McpServerDef;
    use std::collections::BTreeMap;

    let f = fixture();
    let project_key = canonical(&f.repo).unwrap().to_string_lossy().into_owned();
    let fake_claude = canonical(f.dir.path()).unwrap().join("fake-claude-ext");
    let launch_log = f.dir.path().join("claude-ext.log");
    script(
        &fake_claude,
        &format!(
            "#!/bin/sh\nprintf 'ENV=%s|ARGS=%s\\n' \"$TEAM_API_KEY\" \"$*\" >> '{}'\nstty -echo\nexec cat\n",
            launch_log.display()
        ),
    );

    let mut settings = f.hub.settings();
    settings.providers.insert(
        "claude".into(),
        orpheus_core::settings::ProviderConfig {
            enabled: true,
            command: Some(fake_claude.to_string_lossy().into_owned()),
            ..Default::default()
        },
    );
    f.hub.save_settings(settings).unwrap();

    let meta = f
        .hub
        .set_secret(
            "TEAM_API_KEY",
            "sk-ant-api03-very-secret-9999",
            "Anthropic key",
            vec![format!("project:{project_key}")],
        )
        .unwrap();
    assert!(!meta.hint.contains("very-secret"));
    assert!(meta.hint.ends_with("9999"));

    f.hub
        .save_mcp(McpServerDef {
            id: "linear".into(),
            name: "Linear".into(),
            transport: "stdio".into(),
            command: Some("npx".into()),
            args: vec!["-y".into(), "linear-mcp".into()],
            env: BTreeMap::from([("LINEAR_TOKEN".into(), "{{secret:TEAM_API_KEY}}".into())]),
            enabled: true,
            project: Some(project_key.clone()),
            ..Default::default()
        })
        .unwrap();

    f.hub
        .save_skill(
            "Strict Diffs",
            "Review diffs carefully",
            "Always inspect every hunk before replying.",
            Some(&project_key),
        )
        .unwrap();

    let a = f
        .hub
        .create_agent(CreateAgent {
            project: project_key.clone(),
            kind: Some(AgentKind::Claude),
            prompt: "check tools".into(),
            ..Default::default()
        })
        .unwrap();

    until(|| {
        launch_log.exists()
            && std::fs::read_to_string(&launch_log)
                .unwrap()
                .contains("--mcp-config")
    });
    let log = std::fs::read_to_string(&launch_log).unwrap();
    assert!(log.contains("ENV=sk-ant-api03-very-secret-9999|"));
    assert!(log.contains("Always inspect every hunk before replying."));

    let mcp_file = f.dir.path().join("data").join(format!("mcp-{}.json", a.id));
    let mcp_json = std::fs::read_to_string(&mcp_file).unwrap();
    assert!(mcp_json.contains("sk-ant-api03-very-secret-9999"));

    let info = f.hub.ai_info(&a.id).unwrap();
    assert!(
        info.mcp
            .iter()
            .any(|m| m.scope == "orpheus" && m.name == "Linear")
    );
    assert!(
        info.skills
            .iter()
            .any(|s| s.scope == "orpheus" && s.name == "Strict Diffs")
    );

    let provided = f
        .hub
        .provide_secret(
            &a.id,
            "EXTRA_TOKEN",
            "ghp_1234567890abcdefghijklmnop",
            "",
            true,
        )
        .unwrap();
    assert_eq!(provided.name, "EXTRA_TOKEN");
    let listed = f.hub.list_secrets().unwrap();
    assert_eq!(listed.len(), 2);

    f.hub.kill_agent(&a.id);
}

#[test]
fn preview_navigation_and_reload_clear_agent_evidence() {
    let f = fixture();
    f.hub.preview_start("http://localhost:5173/").unwrap();
    for url in ["http://localhost:5173/", "http://localhost:3000/tasks"] {
        f.hub
            .preview_report(Some(Default::default()), Some(Default::default()));
        let page = f.hub.preview_start(url).unwrap();
        assert_eq!(page.target_url.as_deref(), Some(url));
        assert!(page.selected.is_none() && page.snapshot.is_none());
    }
    f.hub
        .preview_report(Some(Default::default()), Some(Default::default()));
    let cleared = f.hub.preview_report(None, None);
    assert!(cleared.selected.is_none() && cleared.snapshot.is_none());
}

/// Starts a streaming task of a provider played by `body`, a script for `sh`.
fn stream(f: &Fixture, kind: &str, body: &str, prompt: &str) -> Agent {
    let cli = f.dir.path().join(format!("{kind}-stream"));
    script(&cli, body);
    let mut settings = f.hub.settings();
    settings.providers.entry(kind.into()).or_default().command = Some(cli.to_string_lossy().into());
    f.hub.save_settings(settings).unwrap();
    f.hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into(),
            kind: Some(serde_json::from_value(json!(kind)).unwrap()),
            native: true,
            prompt: prompt.into(),
            ..Default::default()
        })
        .unwrap()
}

fn said(f: &Fixture, id: &str) -> Vec<String> {
    use orpheus_core::chat::Entry;
    f.hub
        .chat(id, None, None)
        .unwrap()
        .entries
        .iter()
        .map(|e| match e {
            Entry::User { text, .. } => format!("user: {text}"),
            Entry::Agent { text, .. } => format!("agent: {text}"),
            Entry::Tool { name, summary, .. } => format!("{name}: {summary}"),
            Entry::Result { ok, output, .. } => format!("{ok}: {output}"),
            Entry::Subagent { description, .. } => description.clone(),
        })
        .collect()
}

#[test]
fn acp_agents_stream_ask_and_take_the_reason_of_a_refusal_as_the_next_message() {
    let f = fixture();
    let a = stream(
        &f,
        "antigravity",
        r#"#!/bin/sh
set -eu
[ "$1" = acp ] && [ -n "$ORPHEUS_TOKEN" ]
say() { printf '{"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"%s"}}}}\n' "$1"; }
read -r init
echo '{"id":1,"result":{"agentCapabilities":{"sessionCapabilities":{"resume":{}}}}}'
read -r open
case "$open" in
  *session/resume*'"s1"'*) again=1 ;;
  *session/new*) again= ;;
  *) exit 3 ;;
esac
echo '{"id":2,"result":{"sessionId":"s1","configOptions":[]}}'
read -r prompt
[ -z "$again" ] || { say again; echo '{"id":100,"result":{"stopReason":"end_turn"}}'; read -r end; exit; }
say work; say ing
echo '{"id":"p","method":"session/request_permission","params":{"toolCall":{"toolCallId":"c","title":"rm x","kind":"execute","rawInput":{"CommandLine":"rm x"}},"options":[{"optionId":"y","name":"Allow","kind":"allow_once"},{"optionId":"n","name":"Deny","kind":"reject_once"}]}}'
read -r reply
case "$reply" in *'"n"'*) ;; *) exit 4 ;; esac
echo '{"id":100,"result":{"stopReason":"end_turn"}}'
read -r second
case "$second" in *'keep x'*) say kept ;; esac
echo '{"id":102,"result":{"stopReason":"end_turn"}}'
read -r rest
"#,
        "clean up",
    );
    until(|| f.hub.agent(&a.id).unwrap().question.is_some());
    let question = f.hub.agent(&a.id).unwrap().question.unwrap();
    assert_eq!(question.detail, "rm x");
    f.hub
        .answer(
            &a.id,
            Answer {
                question_id: question.id,
                allow: Some(false),
                message: Some("keep x".into()),
                ..Default::default()
            },
        )
        .unwrap();
    until(|| said(&f, &a.id).contains(&"agent: kept".into()));
    assert_eq!(
        said(&f, &a.id),
        [
            "user: clean up",
            "agent: working",
            "user: keep x",
            "agent: kept"
        ]
    );
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Done);
    assert_eq!(f.hub.agent(&a.id).unwrap().last_message, "kept");
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    f.hub.instruct(&a.id, "go on").unwrap();
    until(|| said(&f, &a.id).last().is_some_and(|l| l == "agent: again"));
    f.hub.shutdown();
}

#[test]
fn codex_questions_are_answered_one_by_one_and_a_goal_is_set_on_the_conversation() {
    let f = fixture();
    let log = f.dir.path().join("log");
    let a = stream(
        &f,
        "codex",
        &format!(
            r#"#!/bin/sh
set -eu
read -r init; echo '{{"id":1,"result":{{}}}}'
read -r ready; read -r start
echo '{{"id":2,"result":{{"thread":{{"id":"t"}}}}}}'
read -r goal; read -r turn
printf '%s\n%s\n' "$goal" "$turn" > "{log}"
echo '{{"method":"turn/started","params":{{"turn":{{"id":"1"}}}}}}'
echo '{{"id":"q","method":"item/tool/requestUserInput","params":{{"questions":[{{"id":"a","question":"Color?","options":[{{"label":"Blue"}},{{"label":"Red"}}]}},{{"id":"b","question":"Why?","options":null}}]}}}}'
read -r reply; printf '%s\n' "$reply" >> "{log}"
echo '{{"method":"turn/completed","params":{{"turn":{{"status":"completed"}}}}}}'
read -r end
"#,
            log = sh_path(&log)
        ),
        "/goal all tests pass",
    );
    let answer = |text: &str, choice: Option<usize>, message: Option<&str>| {
        until(|| {
            f.hub
                .agent(&a.id)
                .unwrap()
                .question
                .is_some_and(|q| q.text == text)
        });
        let question_id = f.hub.agent(&a.id).unwrap().question.unwrap().id;
        let message = message.map(String::from);
        f.hub
            .answer(
                &a.id,
                Answer {
                    question_id,
                    choice,
                    message,
                    ..Default::default()
                },
            )
            .unwrap();
    };
    answer("Color?", Some(1), None);
    answer("Why?", None, Some("it is warm"));
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Done);
    let sent: Vec<serde_json::Value> = std::fs::read_to_string(&log)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(sent[0]["method"], "thread/goal/set");
    assert_eq!(sent[0]["params"]["objective"], "all tests pass");
    assert_eq!(sent[1]["params"]["input"][0]["text"], "all tests pass");
    assert_eq!(
        sent[2]["result"]["answers"],
        json!({ "a": { "answers": ["Red"] }, "b": { "answers": ["it is warm"] } })
    );
    assert_eq!(
        f.hub.agent(&a.id).unwrap().goal.as_deref(),
        Some("all tests pass")
    );
    f.hub.shutdown();
}

#[test]
fn a_streaming_task_runs_the_setup_first_and_retries_it_from_the_chat() {
    let f = fixture();
    let project = f.repo.to_string_lossy().into_owned();
    std::fs::write(
        f.repo.join(".orpheus.toml"),
        "setup = \"test -f ../ready || { echo not yet; exit 3; }\"\n",
    )
    .unwrap();
    let commands = f.hub.project_setup(&project).unwrap().commands;
    f.hub.trust_project(&project, &commands).unwrap();
    let cli = f.dir.path().join("claude-stream");
    script(
        &cli,
        "#!/bin/sh\nread -r m\necho '{\"type\":\"assistant\",\"session_id\":\"s\",\"message\":{\"id\":\"m\",\"content\":[{\"type\":\"text\",\"text\":\"hi\"}]}}'\necho '{\"type\":\"result\"}'\nread -r end\n",
    );
    let mut settings = f.hub.settings();
    settings
        .providers
        .entry("claude".into())
        .or_default()
        .command = Some(cli.to_string_lossy().into());
    f.hub.save_settings(settings).unwrap();
    let a = f
        .hub
        .create_agent(CreateAgent {
            project,
            kind: Some(orpheus_core::agent::AgentKind::Claude),
            native: true,
            worktree: true,
            prompt: "hello".into(),
            ..Default::default()
        })
        .unwrap();
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::NeedsYou);
    assert!(said(&f, &a.id).iter().any(|l| l == "false: not yet"));
    assert!(f.hub.instruct(&a.id, "early").is_err());
    let ready = Path::new(&a.cwd).parent().unwrap().join("ready");
    std::fs::write(ready, "").unwrap();
    f.hub.continue_setup(&a.id, true).unwrap();
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Done);
    assert_eq!(said(&f, &a.id)[3..], ["true: ", "user: hello", "agent: hi"]);
    f.hub.shutdown();
}

/// Against the CLIs installed here, which spends a little of the plan:
/// `ORPHEUS_LIVE=antigravity=gemini-helium:low cargo test -- --ignored live`.
#[test]
#[ignore = "talks to a real provider"]
fn live_provider_streams_asks_and_resumes() {
    let Ok(which) = std::env::var("ORPHEUS_LIVE") else {
        return;
    };
    let (kind, model) = which.split_once('=').unwrap();
    let (model, effort) = model.split_once(':').unwrap_or((model, ""));
    let f = fixture();
    let slow = |what: &dyn Fn() -> bool| {
        let start = Instant::now();
        while !what() {
            assert!(start.elapsed() < Duration::from_secs(120), "timed out");
            std::thread::sleep(Duration::from_millis(100));
        }
    };
    let programs = Programs::default();
    let mut settings = f.hub.settings();
    settings.providers.entry(kind.into()).or_default().command = Some(
        match kind {
            "antigravity" => programs.antigravity,
            "opencode" => programs.opencode,
            "codex" => programs.codex,
            _ => programs.claude,
        }
        .clone(),
    );
    f.hub.save_settings(settings).unwrap();
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: f.repo.to_string_lossy().into(),
            kind: Some(serde_json::from_value(json!(kind)).unwrap()),
            native: true,
            model: Some(model.into()),
            effort: Some(effort.into()).filter(|e: &String| !e.is_empty()),
            prompt: "Run the shell command `echo orpheus > made.txt`, then reply with one word."
                .into(),
            ..Default::default()
        })
        .unwrap();
    let state = || f.hub.agent(&a.id).unwrap();
    slow(&|| {
        if let Some(q) = state().question {
            println!("asked: {} {}", q.text, q.detail);
            let _ = f.hub.answer(
                &a.id,
                Answer {
                    question_id: q.id,
                    allow: Some(true),
                    ..Default::default()
                },
            );
        }
        matches!(state().state, AgentState::Done | AgentState::Exited)
    });
    println!("{:#?}\n{:?}", said(&f, &a.id), state().context_percent);
    assert_eq!(state().state, AgentState::Done);
    assert!(f.repo.join("made.txt").is_file());
    f.hub.kill_agent(&a.id);
    slow(&|| state().state == AgentState::Exited);
    f.hub
        .instruct(
            &a.id,
            "Which file did you just create? Reply with its name only.",
        )
        .unwrap();
    slow(&|| matches!(state().state, AgentState::Done));
    println!("{:?} spent {:?}", said(&f, &a.id).last(), state().total);
    assert!(said(&f, &a.id).last().unwrap().contains("made.txt"));
    f.hub.shutdown();
}

fn commit_repo(dir: &Path, file: &str) {
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(dir.join(file), "one\n").unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test"],
        &["config", "commit.gpgsign", "false"],
        &["config", "core.autocrlf", "false"],
        &["add", "."],
        &["commit", "-q", "-m", "init"],
    ] {
        worktree::git(dir, args).unwrap();
    }
}

#[test]
fn a_task_over_several_repositories_branches_each_and_cleans_them_all() {
    let f = fixture();
    let shop = f.repo.parent().unwrap().join("shop");
    commit_repo(&shop.join("api"), "a.rs");
    commit_repo(&shop.join("apps/web"), "w.ts");
    std::fs::write(shop.join("notes.md"), "shared").unwrap();
    let docs = f.repo.parent().unwrap().join("docs");
    commit_repo(&docs, "d.md");
    let project = f.hub.add_project(&shop.to_string_lossy()).unwrap();
    let mut settings = f.hub.settings();
    settings
        .project_overrides
        .entry(project.clone())
        .or_default()
        .folders = vec![docs.to_string_lossy().into()];
    f.hub.save_settings(settings).unwrap();
    let names: Vec<_> = f
        .hub
        .project_repos(&project)
        .into_iter()
        .map(|r| (r.name, r.added))
        .collect();
    assert_eq!(
        names,
        [
            ("api".into(), false),
            ("apps/web".into(), false),
            ("docs".into(), true)
        ]
    );
    let a = f
        .hub
        .create_agent(CreateAgent {
            project: project.clone(),
            bot: Some("dev".into()),
            prompt: "Rename the field".into(),
            worktree: true,
            ..Default::default()
        })
        .unwrap();
    let branch = a.branch.clone().unwrap();
    let tree = PathBuf::from(&a.cwd);
    assert!(a.repos.iter().all(|r| r.branch.as_ref() == Some(&branch)));
    assert_eq!(
        std::fs::read_to_string(tree.join("notes.md")).unwrap(),
        "shared"
    );
    std::fs::write(tree.join("api/a.rs"), "two\n").unwrap();
    std::fs::write(Path::new(&a.repos[2].cwd).join("new.md"), "x\n").unwrap();
    let paths: Vec<_> = f
        .hub
        .diff_stats(&a.id)
        .unwrap()
        .into_iter()
        .map(|s| s.path)
        .collect();
    assert_eq!(paths, ["api/a.rs", "docs/new.md"]);
    let patch = f.hub.diff_patch(&a.id).unwrap();
    assert!(patch.contains("+++ b/api/a.rs") && patch.contains("b/docs/new.md"));
    // Each repository has its own history.
    let run = |op: &str, v: &str| f.hub.source(&a.id, Some("api"), op, v);
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    run("stage", "a.rs").unwrap();
    assert_eq!(run("commit", "Rename").unwrap().history[0].1, "Rename");
    let plan = f.hub.merge_plan(&a.id, Some("api")).unwrap();
    assert_eq!((plan.commits, plan.blocker), (1, None));
    assert!(f.hub.source(&a.id, Some("nope"), "list", "").is_err());

    assert!(f.hub.archive_agent(&a.id, true, false).is_err());
    std::fs::remove_file(Path::new(&a.repos[2].cwd).join("new.md")).unwrap();
    f.hub.archive_agent(&a.id, true, false).unwrap();
    assert!(!tree.exists() && a.repos.iter().all(|r| !Path::new(&r.cwd).exists()));
    assert!(shop.join("notes.md").is_file());
    f.hub.shutdown();
}

#[test]
fn a_chat_without_a_project_has_a_folder_that_can_become_one() {
    let f = fixture();
    let scratch = f.hub.scratch().unwrap();
    let start = || {
        f.hub
            .create_agent(CreateAgent {
                project: scratch.clone(),
                bot: Some("dev".into()),
                prompt: "Plot the sales".into(),
                ..Default::default()
            })
            .unwrap()
    };
    let (a, b) = (start(), start());
    assert_eq!(a.project, scratch);
    assert!(a.cwd != b.cwd && a.cwd.ends_with("-plot-the-sales"));
    assert!(f.hub.adopt_scratch(&a.id).is_err());
    f.hub.kill_agent(&a.id);
    until(|| f.hub.agent(&a.id).unwrap().state == AgentState::Exited);
    let project = f.hub.adopt_scratch(&a.id).unwrap();
    assert_eq!(f.hub.agent(&a.id).unwrap().project, project);
    assert!(f.hub.projects().unwrap().contains(&project));
    assert!(Path::new(&project).join(".git").is_dir());
    assert!(f.hub.adopt_scratch(&a.id).is_err());
    f.hub.shutdown();
}

#[test]
fn pull_requests_are_listed_reviewed_and_worked_on_from_their_branch() {
    use orpheus_core::pulls::{Draft, Verdict};
    let f = fixture();
    let git = |args: &[&str]| worktree::git(&f.repo, args).unwrap();
    let origin = f.repo.parent().unwrap().join("origin.git");
    git(&["clone", "-q", "--bare", ".", &origin.to_string_lossy()]);
    git(&["remote", "add", "origin", &origin.to_string_lossy()]);
    git(&["checkout", "-q", "-b", "fix-it"]);
    std::fs::write(f.repo.join("a.txt"), "two\n").unwrap();
    git(&["commit", "-q", "-am", "Two"]);
    git(&["push", "-q", "origin", "fix-it"]);
    git(&["checkout", "-q", "main"]);
    git(&["branch", "-q", "-D", "fix-it"]);
    let log = sh_path(&f.dir.path().join("gh.log"));
    script(
        &f.dir.path().join("gh"),
        &format!(
            r#"#!/bin/sh
echo "$*" >> "{log}"
case "$*" in
  "pr list"*) echo '[{{"number":7,"title":"Fix it","author":{{"login":"ana"}},"state":"OPEN","headRefName":"fix-it","baseRefName":"main"}}]' ;;
  *reviews*) cat >> "{log}"; echo '{{}}' ;;
  "pr view"*) echo '{{"headRefName":"fix-it","baseRefName":"main","isCrossRepository":false,"title":"Fix it","url":"u","state":"OPEN"}}' ;;
  *) exit 1 ;;
esac
"#
        ),
    );
    let project = f.hub.add_project(&f.repo.to_string_lossy()).unwrap();
    let list = f.hub.pulls(&project, "review", "login").unwrap();
    assert_eq!((list[0].number, list[0].head.as_str()), (7, "fix-it"));
    assert!(f.hub.pulls("/elsewhere", "open", "").is_err());
    let review = |body: &str, drafts: &[Draft]| {
        f.hub
            .review_pull(&project, 7, "abc", Verdict::Comment, body, drafts)
    };
    assert!(review(" ", &[]).is_err());
    review(
        "",
        &[Draft {
            path: "a.txt".into(),
            line: 1,
            old: true,
            body: "why $HOME?".into(),
        }],
    )
    .unwrap();
    let said = std::fs::read_to_string(&log).unwrap();
    assert!(said.contains("review-requested:@me login"));
    assert!(said.contains(r#""side":"LEFT""#) && said.contains("why $HOME?"));

    let a = f
        .hub
        .create_agent(CreateAgent {
            project,
            bot: Some("dev".into()),
            prompt: "Address the review".into(),
            worktree: true,
            pull: Some(7),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(a.branch.as_deref(), Some("fix-it"));
    assert_eq!(a.base_branch.as_deref(), Some("main"));
    // The diff is that of the pull request, and the branch pushes back to it.
    assert_eq!(f.hub.diff_stats(&a.id).unwrap()[0].path, "a.txt");
    let upstream = ["rev-parse", "--abbrev-ref", "@{upstream}"];
    assert_eq!(
        worktree::git(Path::new(&a.cwd), &upstream).unwrap().trim(),
        "origin/fix-it"
    );
    f.hub.shutdown();
}

#[test]
fn a_task_moves_to_another_machine_with_its_commits_changes_and_conversation() {
    let (here, there) = (fixture(), fixture());
    // The other machine has an older copy of the repository.
    let copy = there.repo.parent().unwrap().join("copy");
    worktree::git(&here.repo, &["clone", "-q", ".", &copy.to_string_lossy()]).unwrap();
    let project = there.hub.add_project(&copy.to_string_lossy()).unwrap();
    let a = stream(
        &here,
        "claude",
        "#!/bin/sh\nread -r m\necho '{\"type\":\"assistant\",\"session_id\":\"s\",\"message\":{\"id\":\"m\",\"content\":[{\"type\":\"text\",\"text\":\"half done\"}]}}'\necho '{\"type\":\"result\"}'\nread -r end\n",
        "Rename the field",
    );
    until(|| here.hub.agent(&a.id).unwrap().state == AgentState::Done);
    let git = |args: &[&str]| worktree::git(&here.repo, args).unwrap();
    std::fs::write(here.repo.join("b.txt"), "new\n").unwrap();
    git(&["add", "b.txt"]);
    git(&["commit", "-q", "-m", "Add b"]);
    std::fs::remove_file(here.repo.join("a.txt")).unwrap();
    std::fs::write(here.repo.join("c.txt"), "draft\n").unwrap();

    let commits = here.hub.move_commits(&a.id).unwrap();
    assert!(there.hub.known_commit("/elsewhere", &commits).is_err());
    let known = there.hub.known_commit(&project, &commits).unwrap().unwrap();
    assert_eq!(known, commits[1]);
    let package = here.hub.export_task(&a.id, &known).unwrap();
    let moved = there.hub.import_task(&project, package).unwrap();
    let dir = Path::new(&moved.cwd);
    assert_eq!(moved.state, AgentState::Exited);
    assert_eq!(worktree::head(dir).unwrap(), commits[0]);
    assert!(!dir.join("a.txt").exists() && dir.join("c.txt").is_file());
    assert!(
        worktree::git(dir, &["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty()
    );
    let mut paths: Vec<_> = there
        .hub
        .diff_stats(&moved.id)
        .unwrap()
        .into_iter()
        .map(|f| f.path)
        .collect();
    paths.sort();
    assert_eq!(paths, ["a.txt", "b.txt", "c.txt"]);
    assert_eq!(
        said(&there, &moved.id),
        ["user: Rename the field", "agent: half done"]
    );
    for repo in [&here.repo, &copy] {
        let left = worktree::git(repo, &["for-each-ref", "refs/orpheus/moves"]).unwrap();
        assert!(left.is_empty(), "{left}");
    }
    // Here nothing was touched.
    assert!(here.repo.join("c.txt").is_file());
    let unrelated = there
        .hub
        .add_project(&there.repo.to_string_lossy())
        .unwrap();
    std::fs::write(there.repo.join("z"), "z").unwrap();
    worktree::git(&there.repo, &["add", "."]).unwrap();
    let args = ["commit", "-q", "--amend", "-m", "other root"];
    worktree::git(&there.repo, &args).unwrap();
    worktree::git(&there.repo, &["reflog", "expire", "--expire=now", "--all"]).unwrap();
    worktree::git(&there.repo, &["gc", "-q", "--prune=now"]).unwrap();
    assert_eq!(there.hub.known_commit(&unrelated, &commits).unwrap(), None);
    here.hub.shutdown();
    there.hub.shutdown();
}

#[test]
fn a_browser_gets_in_once_per_link_and_a_guest_only_to_one_task() {
    use orpheus_core::web;
    let f = fixture();
    let (shared, other) = (new_dev(&f, false), new_dev(&f, false));
    assert!(f.hub.web_pair_link().is_err(), "off until it is turned on");
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut settings = f.hub.settings();
    settings.web.enabled = true;
    settings.web.port = port;
    f.hub.save_settings(settings).unwrap();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let server = {
        let (hub, stop) = (f.hub.clone(), stop.clone());
        std::thread::spawn(move || {
            let files: web::Files = Arc::new(|p| (p == "/mobile.html").then(|| b"<p>".to_vec()));
            web::run(&hub, files, &|| {
                stop.load(std::sync::atomic::Ordering::Relaxed)
            });
        })
    };
    until(|| std::net::TcpStream::connect(("127.0.0.1", port)).is_ok());
    let post = |path: &str, token: &str, body| web::post(port, path, token, &body).unwrap();
    let rpc = |token: &str, method: &str, params: serde_json::Value| {
        post(
            "/api/rpc",
            token,
            json!({ "method": method, "params": params }),
        )
    };
    let secret = |url: &str| url.split_once('=').unwrap().1.to_string();

    let code = secret(&f.hub.web_pair_link().unwrap().url);
    assert_eq!(rpc(&code, "list_agents", json!({})).0, 401);
    let (status, paired) = post("/api/pair", &code, json!({ "label": "Pixel" }));
    assert_eq!(status, 200);
    assert_eq!(post("/api/pair", &code, json!({})).0, 401, "used twice");
    let phone = paired["result"]["token"].as_str().unwrap();
    let (_, all) = rpc(phone, "list_agents", json!({}));
    assert_eq!(all["result"].as_array().unwrap().len(), 2);
    for method in [
        "get_settings",
        "open_terminal",
        "pty_input",
        "list_secrets",
        "browser_open",
        "reach_remote_call",
        "guest_link",
        "web_pair_link",
        "save_settings",
    ] {
        assert_eq!(rpc(phone, method, json!({})).0, 403, "{method}");
    }

    let look = f.hub.guest_link(&shared.id, "Bo", false, 1).unwrap();
    let write = f.hub.guest_link(&shared.id, "Ana", true, 1).unwrap();
    let (look, write) = (secret(&look.url), secret(&write.url));
    let (_, seen) = rpc(&look, "list_agents", json!({}));
    assert_eq!(seen["result"].as_array().unwrap().len(), 1);
    assert_eq!(seen["result"][0]["cwd"], "");
    assert!(seen["result"][0].get("session_id").is_none());
    for (method, params) in [
        ("instruct", json!({ "message": "hi" })),
        ("answer", json!({})),
        ("list_projects", json!({})),
        ("kill_agent", json!({})),
    ] {
        assert_eq!(rpc(&look, method, params).0, 403, "{method}");
    }
    assert_eq!(post("/api/image", &write, json!({})).0, 403);
    // Asking for another task gets the one of the link.
    let output = terminal(&f.hub, &shared.id);
    let elsewhere = terminal(&f.hub, &other.id);
    stop_turns(&f, &[&shared.id, &other.id]);
    let said = json!({ "id": other.id, "message": "try blue" });
    assert_eq!(rpc(&write, "instruct", said).0, 200);
    until(|| contains(&output, "Ana (guest): try blue"));
    assert!(!contains(&elsewhere, "try blue"));

    let status = f.hub.web_status().unwrap();
    assert_eq!(status.visitors.len(), 3);
    let ana = status.visitors.iter().find(|v| v.label == "Ana").unwrap();
    f.hub.revoke_visitor(&ana.id).unwrap();
    assert_eq!(rpc(&write, "list_agents", json!({})).0, 401);
    f.hub.archive_agent(&shared.id, false, false).unwrap();
    assert_eq!(rpc(&look, "list_agents", json!({})).0, 401);
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    server.join().unwrap();
    f.hub.shutdown();
}

fn stop_turns(f: &Fixture, ids: &[&str]) {
    for id in ids {
        stop(f, id);
    }
}
