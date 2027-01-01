//! Everything a client can ask the daemon for, by name.

use std::sync::Arc;

use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::hub::Hub;
use crate::settings::Settings;
use crate::trackers::Tracker;

fn arg<T: DeserializeOwned>(params: &Value, name: &str) -> Result<T> {
    serde_json::from_value(params.get(name).cloned().unwrap_or(Value::Null))
        .with_context(|| format!("invalid parameter: {name}"))
}

fn reply(value: impl Serialize) -> Result<Value> {
    Ok(serde_json::to_value(value)?)
}

pub fn dispatch(hub: &Arc<Hub>, method: &str, p: &Value) -> Result<Value> {
    let id = || arg::<String>(p, "id");
    let repo = || arg::<Option<String>>(p, "repo");
    match method {
        "check_tools" => reply(hub.check_tools()),
        "diagnose_provider" => reply(hub.diagnose_provider(
            arg(p, "agent")?,
            arg::<Option<String>>(p, "account")?.as_deref(),
        )),
        "list_projects" => reply(hub.projects()?),
        "add_project" => reply(hub.add_project(&arg::<String>(p, "path")?)?),
        "remove_project" => {
            hub.remove_project(&arg::<String>(p, "path")?)?;
            reply(())
        }
        "project_setup" => reply(hub.project_setup(&arg::<String>(p, "project")?)?),
        "trust_project" => {
            reply(hub.trust_project(&arg::<String>(p, "project")?, &arg(p, "commands")?)?)
        }
        "list_branches" => reply(hub.branches(&arg::<String>(p, "project")?)),
        "list_models" => reply(hub.models_for(
            arg(p, "agent")?,
            arg(p, "refresh")?,
            arg::<Option<String>>(p, "account")?.as_deref(),
        )?),
        "search_threads" => reply(hub.search_threads(&arg::<String>(p, "query")?)),
        "list_agents" => reply(hub.agents()),
        "create_agent" => reply(hub.create_agent(arg(p, "request")?)?),
        "create_race" => reply(hub.create_race(arg(p, "request")?)?),
        "pick_race" => reply(hub.pick_race(&id()?)?),
        "kill_agent" => {
            hub.kill_agent(&id()?);
            reply(())
        }
        "archive_agent" => {
            reply(hub.archive_agent(&id()?, arg(p, "remove_worktree")?, arg(p, "force")?)?)
        }
        "unarchive_agent" => reply(hub.unarchive_agent(&id()?)?),
        "list_terminals" => reply(hub.terminals()),
        "open_terminal" => reply(hub.open_terminal(&arg::<String>(p, "project")?)?),
        "auth_login" => {
            let config_dir: Option<String> = arg(p, "config_dir")?;
            reply(hub.auth_login_for(
                &arg::<String>(p, "tool")?,
                config_dir.as_deref(),
                arg::<Option<String>>(p, "account")?.as_deref(),
            )?)
        }
        "close_terminal" => {
            hub.close_terminal(&id()?);
            reply(())
        }
        "get_settings" => reply(hub.settings()),
        "save_settings" => {
            let mut settings: Settings = arg(p, "settings")?;
            // An interface from before templates doesn't send them: keep the saved ones.
            if p["settings"].get("templates").is_none() {
                settings.templates = hub.settings().templates;
            }
            reply(hub.save_preferences(settings)?)
        }
        "resume_agent" => reply(hub.resume_agent(&id()?)?),
        "update_agent_config" => reply(hub.update_agent_config(
            &id()?,
            arg(p, "model")?,
            arg(p, "effort")?,
            arg(p, "permission_mode")?,
        )?),
        "list_archived" => reply(hub.archived()?),
        "uncommitted" => reply(hub.uncommitted(&id()?)?),
        "answer" => reply(hub.answer(&id()?, arg(p, "answer")?)?),
        "outbox" => reply(hub.outbox(
            &id()?,
            &arg::<String>(p, "action")?,
            arg(p, "item")?,
            arg(p, "text")?,
        )?),
        "instruct" => reply(hub.instruct(&id()?, &arg::<String>(p, "message")?)?),
        "continue_setup" => reply(hub.continue_setup(&id()?, arg(p, "retry")?)?),
        "pause" => reply(hub.pause(&id()?)?),
        "run_check" => reply(hub.rerun_check(&id()?)?),
        "list_automations" => reply(hub.automations()?),
        "automation_runs" => reply(hub.automation_runs(&id()?)?),
        "save_automation" => reply(hub.save_automation(arg(p, "automation")?)?),
        "delete_automation" => reply(hub.delete_automation(&id()?)?),
        "run_automation" => reply(hub.run_automation(&id()?)?),
        "list_issues" => {
            let search = arg::<String>(p, "search")?;
            reply(match arg::<Option<Tracker>>(p, "tracker")? {
                Some(tracker) => hub.tracker_issues(tracker, &search)?,
                None => hub.issues(&arg::<String>(p, "project")?, &search)?,
            })
        }
        "connect_tracker" => reply(hub.connect_tracker(
            arg(p, "tracker")?,
            &arg::<String>(p, "site")?,
            &arg::<String>(p, "email")?,
            &arg::<String>(p, "token")?,
        )?),
        "disconnect_tracker" => reply(hub.disconnect_tracker(arg(p, "tracker")?)?),
        "set_auto_fix" => reply(hub.set_auto_fix(&id()?, arg(p, "on")?)?),
        "pulls" => reply(hub.pulls(
            &arg::<String>(p, "dir")?,
            &arg::<String>(p, "filter")?,
            &arg::<String>(p, "search")?,
        )?),
        "pull" => reply(hub.pull(&arg::<String>(p, "dir")?, arg(p, "number")?)?),
        "review_pull" => reply(hub.review_pull(
            &arg::<String>(p, "dir")?,
            arg(p, "number")?,
            &arg::<String>(p, "commit")?,
            arg(p, "verdict")?,
            &arg::<String>(p, "body")?,
            &arg::<Vec<_>>(p, "drafts")?,
        )?),
        "reply_pull" => reply(hub.reply_pull(
            &arg::<String>(p, "dir")?,
            arg(p, "number")?,
            arg(p, "comment")?,
            &arg::<String>(p, "body")?,
        )?),
        "resolve_pull" => reply(hub.resolve_pull(
            &arg::<String>(p, "dir")?,
            &arg::<String>(p, "thread")?,
            arg(p, "resolved")?,
        )?),
        "merge_pull" => reply(hub.merge_pull(
            &arg::<String>(p, "dir")?,
            arg(p, "number")?,
            &arg::<String>(p, "commit")?,
            arg(p, "method")?,
        )?),
        "pull_requests" => reply(hub.pull_requests(&id()?)?),
        "move_commits" => reply(hub.move_commits(&id()?)?),
        "known_commit" => reply(hub.known_commit(
            &arg::<String>(p, "project")?,
            &arg::<Vec<String>>(p, "commits")?,
        )?),
        "export_task" => reply(hub.export_task(&id()?, &arg::<String>(p, "known")?)?),
        "import_task" => reply(hub.import_task(&arg::<String>(p, "project")?, arg(p, "package")?)?),
        "move_task" => reply(hub.move_task(
            arg::<Option<String>>(p, "from")?.as_deref(),
            &id()?,
            arg::<Option<String>>(p, "to")?.as_deref(),
            &arg::<String>(p, "project")?,
        )?),
        "web_status" => reply(hub.web_status()?),
        "web_pair_link" => reply(hub.web_pair_link()?),
        "guest_link" => reply(hub.guest_link(
            &id()?,
            &arg::<String>(p, "label")?,
            arg(p, "writes")?,
            arg(p, "hours")?,
        )?),
        "revoke_visitor" => reply(hub.revoke_visitor(&id()?)?),
        "speak" => reply(
            hub.speech
                .say(&arg::<String>(p, "text")?, &arg::<String>(p, "language")?)?,
        ),
        "hush" => {
            hub.speech.stop();
            reply(())
        }
        "scratch" => reply(hub.scratch()?),
        "adopt_scratch" => reply(hub.adopt_scratch(&id()?)?),
        "project_repos" => reply(hub.project_repos(&arg::<String>(p, "project")?)),
        "source" => reply(hub.source(
            &id()?,
            repo()?.as_deref(),
            &arg::<String>(p, "action")?,
            &arg::<String>(p, "value")?,
        )?),
        "pr_status" => reply(hub.pr_status(&id()?)?),
        "send_pr_feedback" => reply(hub.send_pr_feedback(&id()?, &arg::<Vec<String>>(p, "keys")?)?),
        "merge_plan" => reply(hub.merge_plan(&id()?, repo()?.as_deref())?),
        "pr_draft" => reply(hub.pr_draft(&id()?, repo()?.as_deref())?),
        "create_pr" => reply(hub.create_pr(
            &id()?,
            repo()?.as_deref(),
            &arg::<String>(p, "title")?,
            &arg::<String>(p, "body")?,
            arg(p, "draft")?,
        )?),
        "merge" => reply(hub.merge(
            &id()?,
            repo()?.as_deref(),
            arg(p, "pr")?,
            &arg::<String>(p, "head")?,
            arg(p, "method")?,
        )?),
        "save_bot" => reply(hub.save_bot(&arg(p, "spec")?, arg(p, "create")?)?),
        "save_bot_doc" => reply(hub.save_bot_doc(
            &arg::<String>(p, "name")?,
            &arg::<String>(p, "file")?,
            &arg::<String>(p, "content")?,
        )?),
        "remove_bot" => reply(hub.remove_bot(&arg::<String>(p, "name")?)?),
        "mark_seen" => {
            hub.mark_seen(&id()?);
            reply(())
        }
        "pty_read" => reply(hub.terminal_output(&id()?, arg(p, "after")?)?),
        "pty_input" => reply(hub.input(&id()?, &arg::<String>(p, "data")?)?),
        "pty_resize" => reply(hub.resize(&id()?, arg(p, "cols")?, arg(p, "rows")?)?),
        "continue_thread" => reply(hub.continue_thread(
            &id()?,
            arg(p, "fork")?,
            arg(p, "before")?,
            arg(p, "kind")?,
            arg(p, "model")?,
        )?),
        "turns" => reply(hub.turns(&id()?)?),
        "turn_diff" => reply(hub.turn_diff(&id()?, arg(p, "turn")?)?),
        "restore_turn" => reply(hub.restore_turn(&id()?, arg(p, "turn")?)?),
        "diff_stats" => reply(hub.diff_stats(&id()?)?),
        "diff_patch" => reply(hub.diff_patch(&id()?)?),
        "editor_allow_tools" => reply(hub.editor_allow_tools(&id()?, arg(p, "allow")?)?),
        "editor_tree" => reply(hub.editor_tree(&id()?)?),
        "editor_read" => reply(hub.editor_read(&id()?, &arg::<String>(p, "path")?)?),
        "editor_write" => reply(hub.editor_write(
            &id()?,
            &arg::<String>(p, "path")?,
            &arg::<String>(p, "content")?,
            &arg::<String>(p, "revision")?,
        )?),
        "editor_lint" => reply(hub.editor_lint(&id()?, &arg::<String>(p, "path")?)?),
        "editor_create" => {
            reply(hub.editor_create(&id()?, &arg::<String>(p, "path")?, arg(p, "is_dir")?)?)
        }
        "editor_rename" => reply(hub.editor_rename(
            &id()?,
            &arg::<String>(p, "from")?,
            &arg::<String>(p, "to")?,
        )?),
        "editor_delete" => reply(hub.editor_delete(&id()?, &arg::<String>(p, "path")?)?),
        "editor_format" => reply(hub.editor_format(
            &id()?,
            &arg::<String>(p, "path")?,
            &arg::<String>(p, "content")?,
        )?),
        "editor_import_sources" => reply(hub.editor_import_sources()),
        "editor_import_apply" => {
            let source_id: Option<String> = arg(p, "source_id")?;
            let path: Option<String> = arg(p, "path")?;
            let set_open_command: bool = arg(p, "set_open_command")?;
            reply(hub.editor_import_apply(
                source_id.as_deref(),
                path.as_deref(),
                set_open_command,
            )?)
        }
        "chat" => {
            let subagent: Option<String> = arg(p, "subagent")?;
            reply(hub.chat(&id()?, arg(p, "after")?, subagent.as_deref())?)
        }
        "list_sessions" => reply(hub.sessions()),
        "recent_sessions" => reply(hub.recent_sessions()),
        "session_chat" => {
            let subagent: Option<String> = arg(p, "subagent")?;
            reply(hub.session_chat(&id()?, arg(p, "after")?, subagent.as_deref())?)
        }
        "adopt_session" => reply(hub.adopt_session(&id()?)?),
        "ai_info" => reply(hub.ai_info(&id()?)?),
        "spend_report" => {
            let since: Option<String> = arg(p, "since")?;
            reply(hub.spend_report(since.as_deref(), arg(p, "saving")?)?)
        }
        "usage" => reply(hub.usage()),
        "price_table" => reply(crate::prices::built_in()),
        "list_bots" => reply(hub.bots()),
        "list_messages" => reply(hub.messages()?),
        "reach_status" => reply(hub.reach_status()),
        "reach_pair_token" => reply(hub.reach_pair_token()?),
        "reach_add_host" => {
            let token: Option<String> = arg(p, "token").unwrap_or(None);
            reply(hub.reach_add_host(
                &arg::<String>(p, "name")?,
                &arg::<String>(p, "target")?,
                arg(p, "ssh")?,
                token.as_deref(),
                arg(p, "port")?,
            )?)
        }
        "reach_remove_host" => {
            hub.reach_remove_host(&id()?)?;
            reply(())
        }
        "reach_test_host" => reply(hub.reach_test_host(&id()?)?),
        "reach_remote_call" => reply(hub.reach_remote_call(
            &arg::<String>(p, "host_id")?,
            &arg::<String>(p, "method")?,
            p.get("params").unwrap_or(&Value::Null),
        )?),
        "reach_snapshots" => reply(hub.reach_snapshots()),
        "list_worktrees" => reply(hub.list_worktrees()?),
        "prune_worktree" => {
            hub.prune_worktree(
                &arg::<String>(p, "project")?,
                &arg::<String>(p, "path")?,
                arg(p, "force")?,
            )?;
            reply(())
        }
        "list_custom_agents" => reply(hub.list_custom_agents()),
        "save_custom_agent" => reply(hub.save_custom_agent(arg(p, "agent")?)?),
        "delete_custom_agent" => {
            hub.delete_custom_agent(&id()?)?;
            reply(())
        }
        "list_secrets" => reply(hub.list_secrets()?),
        "save_scoped_secret" => reply(hub.save_scoped_secret(
            &arg::<String>(p, "name")?,
            &arg::<String>(p, "value")?,
            &arg::<String>(p, "description")?,
            arg(p, "scopes")?,
            arg::<Option<String>>(p, "replace")?.as_deref(),
        )?),
        "delete_scoped_secret" => {
            reply(hub.delete_scoped_secret(&arg::<String>(p, "name")?, &id()?)?)
        }
        "set_secret" => reply(hub.set_secret(
            &arg::<String>(p, "name")?,
            &arg::<String>(p, "value")?,
            &arg::<String>(p, "description").unwrap_or_default(),
            arg::<Vec<String>>(p, "scopes").unwrap_or_default(),
        )?),
        "delete_secret" => {
            hub.delete_secret(&arg::<String>(p, "name")?)?;
            reply(())
        }
        "detect_secrets" => {
            let project: Option<String> = arg(p, "project").unwrap_or(None);
            reply(hub.detect_secrets(&arg::<String>(p, "text")?, project.as_deref())?)
        }
        "provide_secret" => reply(hub.provide_secret(
            &id()?,
            &arg::<String>(p, "name")?,
            &arg::<String>(p, "value")?,
            &arg::<String>(p, "description").unwrap_or_default(),
            arg::<bool>(p, "notify").unwrap_or(true),
        )?),
        "list_mcp" => reply(hub.list_mcp()?),
        "save_mcp" => reply(hub.save_mcp(arg(p, "server")?)?),
        "delete_mcp" => {
            hub.delete_mcp(&id()?)?;
            reply(())
        }
        "toggle_mcp" => reply(hub.toggle_mcp(&id()?, arg(p, "enabled")?)?),
        "auth_mcp" => reply(hub.auth_mcp(&id()?)?),
        "list_skills" => {
            let project: Option<String> = arg(p, "project").unwrap_or(None);
            reply(hub.list_skills(project.as_deref())?)
        }
        "save_skill" => {
            let project: Option<String> = arg(p, "project").unwrap_or(None);
            reply(hub.save_skill(
                &arg::<String>(p, "name")?,
                &arg::<String>(p, "description").unwrap_or_default(),
                &arg::<String>(p, "content")?,
                project.as_deref(),
            )?)
        }
        "delete_skill" => {
            let project: Option<String> = arg(p, "project").unwrap_or(None);
            hub.delete_skill(&id()?, project.as_deref())?;
            reply(())
        }
        "toggle_skill" => {
            hub.toggle_skill(&id()?, &arg::<String>(p, "scope")?, arg(p, "enabled")?)?;
            reply(())
        }
        "browser_profiles" => reply(hub.browsers().profiles()),
        "browser_open" => reply(hub.browsers().open(
            &id()?,
            &arg::<String>(p, "url")?,
            &arg::<String>(p, "profile")?,
            (arg(p, "width")?, arg(p, "height")?),
        )?),
        "browser_frame" => reply(hub.browsers().frame(&id()?, arg(p, "after")?)?),
        "browser_input" => reply(hub.browsers().input(&id()?, arg(p, "events")?)?),
        "browser_selection" => reply(hub.browsers().selection(&id()?)?),
        "browser_act" => reply(hub.browsers().act(&id()?, &arg::<String>(p, "action")?)?),
        "browser_resize" => reply(
            hub.browsers()
                .resize(&id()?, (arg(p, "width")?, arg(p, "height")?))?,
        ),
        "browser_pick" => reply(hub.browsers().pick(&id()?, arg(p, "x")?, arg(p, "y")?)?),
        "browser_screenshot" => reply(hub.browser_screenshot(&id()?)?),
        "browser_record" => reply(hub.browsers().record(&id()?, arg(p, "on")?)?),
        "browser_close" => {
            hub.browsers().close(&id()?);
            reply(())
        }
        "browser_window" => reply(
            hub.browsers()
                .window(&arg::<String>(p, "profile")?, &arg::<String>(p, "url")?)?,
        ),
        "browser_forget" => reply(hub.browsers().forget(&arg::<String>(p, "profile")?)?),
        "preview_start" => reply(hub.preview_start(&arg::<String>(p, "url")?)?),
        "preview_state" => reply(hub.preview_state()),
        "preview_report" => reply(hub.preview_report(
            arg(p, "selected").unwrap_or(None),
            arg(p, "snapshot").unwrap_or(None),
        )),
        "preview_command" => reply(hub.preview_command(arg(p, "command")?)),
        "preview_poll_commands" => reply(hub.preview_poll_commands()),
        "preview_screenshot" => reply(
            hub.preview_screenshot(
                &arg::<String>(p, "url")?,
                arg(p, "width").unwrap_or(1280),
                arg(p, "height").unwrap_or(800),
            )?
            .map(|path| path.to_string_lossy().into_owned()),
        ),
        _ => bail!("unknown method: {method}"),
    }
}
