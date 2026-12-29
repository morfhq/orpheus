//! The project's `check` command, run when an agent's turn ends.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;

use super::workers::at_work;
use super::*;
use crate::agent::Check;
use crate::project_config::Exit;

/// How long a check may take.
pub(super) const LIMIT: Duration = Duration::from_secs(10 * 60);
/// Then the user is told, so a failure nobody can fix doesn't spend forever.
const MAX_ROUNDS: u32 = 3;
/// How long shutdown waits for the checks to be killed.
const STOP_WAIT: Duration = Duration::from_secs(2);

/// A check about to run.
pub(super) struct Run {
    command: String,
    cancel: Arc<AtomicBool>,
    /// What the card said before, put back when there is no new result.
    previous: Option<Check>,
    /// Asked for by the user: an unchanged diff runs again, and no turn ended.
    forced: bool,
}

/// The check under way for an agent.
pub(super) struct Pending {
    cancel: Arc<AtomicBool>,
    previous: Option<Check>,
}

impl Inner {
    /// Stops the check of an agent. The card goes back to what it said before
    /// right away: the run that is ending has nothing more to say.
    pub(super) fn cancel_check(&mut self, id: &str) {
        let Some(pending) = self.checks.get(id) else {
            return;
        };
        pending.cancel.store(true, Ordering::Relaxed);
        if let Some(agent) = self.agents.get_mut(id)
            && agent
                .check
                .as_ref()
                .is_some_and(|c| c.state == CheckState::Running)
        {
            agent.check = restored(pending.previous.clone(), agent.check.as_ref());
        }
    }
}

impl Hub {
    /// Changes the limit of a check, for tests.
    pub fn set_check_limit(&self, limit: Duration) {
        self.check_limit
            .store(limit.as_millis() as u64, Ordering::Relaxed);
    }

    /// The command of the main checkout, never of a worktree: an agent must not
    /// be able to change what runs.
    fn check_command(&self, project: &str) -> Option<String> {
        project_config::load(Path::new(project))
            .map_err(|e| eprintln!("orpheus: {e:#}"))
            .ok()?
            .check
    }

    /// Whether the report of this worker waits for a check.
    pub(super) fn holds_report(&self, worker: &Agent) -> bool {
        worker.worktree.is_some()
            && worker.kind != AgentKind::Shell
            && worker.base.is_some()
            && self.check_command(&worker.project).is_some()
    }

    /// Ends a turn, and marks its check as running in the same change, so that
    /// whoever sees the agent done also sees that the result is still coming.
    pub(super) fn end_turn(self: &Arc<Self>, id: &str, event: &HookEvent) -> Option<Run> {
        let agent = self.agent(id).ok().filter(|a| {
            a.kind != AgentKind::Shell
                && a.base.is_some()
                // A worker in its coordinator's folder leaves the check to it.
                && (a.parent.is_none() || a.worktree.is_some())
        });
        let command = agent.and_then(|a| {
            let command = self.check_command(&a.project);
            // Taken out of the file, its last result says nothing anymore.
            if command.is_none() {
                self.update(id, |a| a.check = None);
            }
            command
        });
        let run = command
            .filter(|_| !self.workers_of(id).iter().any(at_work))
            .map(|command| self.register_check(id, command, false));
        let mut marked = false;
        self.update(id, |a| {
            status::apply(a, event);
            if run.is_some() && is_free(a.state) && a.waiting_on.is_none() && a.setup.is_none() {
                marked = true;
                a.check = Some(running(a.check.as_ref()));
            }
        });
        let run = run?;
        if !marked {
            self.unregister_check(id, &run.cancel);
            return None;
        }
        Some(run)
    }

    fn register_check(&self, id: &str, command: String, forced: bool) -> Run {
        let cancel = Arc::new(AtomicBool::new(false));
        let mut inner = self.inner.lock().unwrap();
        inner.cancel_check(id);
        let previous = inner.agents.get(id).and_then(|a| a.check.clone());
        inner.checks.insert(
            id.to_string(),
            Pending {
                cancel: cancel.clone(),
                previous: previous.clone(),
            },
        );
        Run {
            command,
            cancel,
            previous,
            forced,
        }
    }

    /// Leaves the entry of a newer check alone.
    fn unregister_check(&self, id: &str, cancel: &Arc<AtomicBool>) {
        let mut inner = self.inner.lock().unwrap();
        if inner
            .checks
            .get(id)
            .is_some_and(|p| Arc::ptr_eq(&p.cancel, cancel))
        {
            inner.checks.remove(id);
        }
    }

    pub(super) fn stop_check(&self, id: &str) {
        let changed = {
            let mut inner = self.inner.lock().unwrap();
            let before = inner.agents.get(id).and_then(|a| a.check.clone());
            inner.cancel_check(id);
            inner.agents.get(id).filter(|a| a.check != before).cloned()
        };
        if let Some(agent) = changed {
            self.persist(&agent);
        }
    }

    /// Kills the checks under way and waits for them.
    pub(super) fn stop_all_checks(&self) {
        let deadline = std::time::Instant::now() + STOP_WAIT;
        loop {
            let ids: Vec<String> = self.inner.lock().unwrap().checks.keys().cloned().collect();
            if ids.is_empty() || std::time::Instant::now() >= deadline {
                return;
            }
            ids.iter().for_each(|id| self.stop_check(id));
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Runs the check again, whether or not the diff changed.
    pub fn rerun_check(self: &Arc<Self>, id: &str) -> Result<()> {
        let agent = self.agent(id)?;
        if agent.kind == AgentKind::Shell || agent.base.is_none() {
            bail!("this task has no check");
        }
        let command = self
            .check_command(&agent.project)
            .context("the project has no check command")?;
        if !(is_free(agent.state) || agent.state == AgentState::Exited) {
            bail!("wait for the agent to finish its turn");
        }
        if agent
            .check
            .as_ref()
            .is_some_and(|c| c.state == CheckState::Running)
        {
            bail!("the check is already running");
        }
        let run = self.register_check(id, command, true);
        self.update(id, |a| a.check = Some(running(a.check.as_ref())));
        self.spawn_check(id, run);
        Ok(())
    }

    pub(super) fn spawn_check(self: &Arc<Self>, id: &str, run: Run) {
        let (hub, id) = (self.clone(), id.to_string());
        std::thread::spawn(move || {
            if let Err(e) = hub.run_check(&id, &run) {
                eprintln!("orpheus: checking {id}: {e:#}");
                hub.drop_result(&id, &run);
                hub.release_report(&id);
            }
            hub.unregister_check(&id, &run.cancel);
            // A new turn has its own end.
            if run.cancel.load(Ordering::Relaxed) {
                return;
            }
            if run.forced {
                if hub.agent(&id).is_ok_and(|a| is_free(a.state)) {
                    hub.release_report(&id);
                }
            } else {
                hub.turn_over(&id);
            }
        });
    }

    /// What follows a turn, once its check is over.
    pub(super) fn turn_over(self: &Arc<Self>, id: &str) {
        // With a message queued the agent is at work again, and keeps its report.
        let free = self.agent(id).is_ok_and(|a| is_free(a.state));
        if free {
            self.release_report(id);
        }
        self.after_turn(id);
        self.maybe_compact(id);
    }

    /// Puts the card back, unless the run was stopped, which already did.
    fn drop_result(self: &Arc<Self>, id: &str, run: &Run) {
        self.update(id, |a| {
            if !run.cancel.load(Ordering::Relaxed) {
                a.check = restored(run.previous.clone(), a.check.as_ref());
            }
        });
    }

    fn run_check(self: &Arc<Self>, id: &str, run: &Run) -> Result<()> {
        let agent = self.agent(id)?;
        let folder = self
            .checking
            .lock()
            .unwrap()
            .entry(agent.cwd.clone())
            .or_default()
            .clone();
        let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
        let cancelled = || run.cancel.load(Ordering::Relaxed);
        if cancelled() {
            return Ok(());
        }
        let base = agent.base.as_deref().context("no base")?;
        let dir = Path::new(&agent.cwd);
        let (before, changed) = fingerprint(dir, base)?;
        let checked = run.previous.as_ref().map(|c| c.fingerprint.as_str());
        // Nothing to check before the first change.
        if !run.forced && (checked == Some(before.as_str()) || (checked.is_none() && !changed)) {
            self.drop_result(id, run);
            return Ok(());
        }
        // Asked right before running: the file may have changed.
        let setup = self.project_setup(&agent.project)?;
        if !setup.trusted || setup.commands.check.as_deref() != Some(run.command.as_str()) {
            self.update(id, |a| {
                if cancelled() {
                    return;
                }
                a.check = Some(Check {
                    state: CheckState::Untrusted,
                    round: a.check.as_ref().map_or(0, |c| c.round),
                    output: String::new(),
                    fingerprint: String::new(),
                });
            });
            return Ok(());
        }
        let limit = Duration::from_millis(self.check_limit.load(Ordering::Relaxed));
        let (exit, output) = project_config::run_output(&run.command, dir, limit, &cancelled)?;
        if exit == Exit::Cancelled || cancelled() || fingerprint(dir, base)?.0 != before {
            self.drop_result(id, run);
            return Ok(());
        }
        let state = match exit {
            Exit::Status(s) if s.success() => CheckState::Passed,
            Exit::TimedOut => CheckState::TimedOut,
            _ => CheckState::Failed,
        };
        // The spend of this turn counts before anything more is spent.
        if state == CheckState::Failed
            && let Err(e) = self.read_spend(id)
        {
            eprintln!("orpheus: reading the spend of {id}: {e:#}");
        }
        self.finish_check(id, run, state, output, before);
        Ok(())
    }

    /// Records the result and, on a failure with rounds left, sends it to the
    /// agent. Both in one change, so no one takes the agent for finished.
    fn finish_check(
        self: &Arc<Self>,
        id: &str,
        run: &Run,
        state: CheckState,
        output: String,
        fingerprint: String,
    ) {
        let pty = self.pty(id).ok();
        let mut send = None;
        self.update(id, |a| {
            // Read under the lock: a turn that started meanwhile has set it.
            if run.cancel.load(Ordering::Relaxed) {
                return;
            }
            let mut round = a.check.as_ref().map_or(0, |c| c.round);
            if state == CheckState::Passed {
                round = 0;
            }
            if state == CheckState::Failed
                && round < MAX_ROUNDS
                && !a.spend_hold
                && is_free(a.state)
                && a.question.is_none()
                && pty.is_some()
            {
                round += 1;
                a.state = AgentState::Working;
                let held = a.report.as_ref().is_some_and(|r| r.held);
                send = Some(failure_text(&run.command, &output, round, held));
            }
            a.check = Some(Check {
                state,
                round,
                output: if state == CheckState::Passed {
                    String::new()
                } else {
                    output.clone()
                },
                fingerprint,
            });
        });
        if let (Some(pty), Some(text)) = (pty, send) {
            self.inner.lock().unwrap().compacting.remove(id);
            paste(pty, sanitize(&text), true);
        }
    }

    /// Sends a report that was waiting for a check. Only once: whoever takes
    /// the flag sends it.
    pub(super) fn release_report(self: &Arc<Self>, id: &str) {
        let mut taken = false;
        self.update(id, |a| {
            if let Some(report) = &mut a.report {
                taken = std::mem::take(&mut report.held);
            }
        });
        if !taken {
            return;
        }
        let Ok(worker) = self.agent(id) else {
            return;
        };
        let Some(lead) = worker.parent.clone() else {
            return;
        };
        if let Err(e) = self.send_report(&worker, &lead, check_line(worker.check.as_ref())) {
            eprintln!("orpheus: reporting for {id}: {e:#}");
        }
    }

    /// Reports left held when the daemon stopped.
    pub(super) fn release_all_reports(self: &Arc<Self>) {
        for agent in self.agents() {
            self.release_report(&agent.id);
        }
    }

    /// The user wrote to the agent: automatic resends start over.
    pub(super) fn user_message(self: &Arc<Self>, id: &str) {
        self.update(id, |a| {
            a.spend_hold = false;
            if let Some(check) = &mut a.check {
                check.round = 0;
            }
        });
    }
}

fn running(previous: Option<&Check>) -> Check {
    Check {
        state: CheckState::Running,
        round: previous.map_or(0, |c| c.round),
        output: String::new(),
        fingerprint: previous.map_or_else(String::new, |c| c.fingerprint.clone()),
    }
}

/// The earlier result, with the rounds as they stand now.
fn restored(previous: Option<Check>, now: Option<&Check>) -> Option<Check> {
    previous.map(|c| Check {
        round: now.map_or(c.round, |n| n.round),
        ..c
    })
}

fn check_line(check: Option<&Check>) -> Option<String> {
    let check = check?;
    Some(match check.state {
        CheckState::Passed => "Check: passed.".into(),
        CheckState::Failed if check.round > 0 => {
            format!("Check: failed after {} rounds.", check.round)
        }
        CheckState::Failed => "Check: failed.".into(),
        CheckState::TimedOut => "Check: timed out.".into(),
        CheckState::Untrusted => "Check: not run, the command is not approved.".into(),
        CheckState::Running => "Check: not finished.".into(),
    })
}

fn failure_text(command: &str, output: &str, round: u32, held: bool) -> String {
    let report = if held {
        " Your report is held and reaches your coordinator by itself: don't report again."
    } else {
        ""
    };
    format!(
        "[Orpheus] The project's check `{command}` failed (round {round} of {MAX_ROUNDS}). \
         Fix it: it runs again when you end your turn.{report} The end of its output:\n\n{output}"
    )
}

/// Tells one state of the work from another: the whole patch and the content of
/// the untracked files. The flag says there is a change at all.
fn fingerprint(dir: &Path, base: &str) -> Result<(String, bool)> {
    let patch = worktree::git(
        dir,
        &[
            "diff",
            "--binary",
            "--full-index",
            "--no-ext-diff",
            "--no-textconv",
            base,
            "--",
        ],
    )?;
    let untracked = worktree::git(dir, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    let mut hash = DefaultHasher::new();
    patch.hash(&mut hash);
    for path in untracked.split('\0').filter(|p| !p.is_empty()) {
        path.hash(&mut hash);
        hash_file(&dir.join(path), &mut hash);
    }
    let changed = !patch.is_empty() || !untracked.is_empty();
    Ok((format!("{:016x}", hash.finish()), changed))
}

fn hash_file(path: &Path, hash: &mut DefaultHasher) {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return;
    };
    if meta.is_symlink() {
        std::fs::read_link(path).ok().hash(hash);
        return;
    }
    let Some(mut file) = meta
        .is_file()
        .then(|| std::fs::File::open(path).ok())
        .flatten()
    else {
        return;
    };
    let mut buffer = [0; 64 * 1024];
    while let Ok(n) = file.read(&mut buffer) {
        if n == 0 {
            break;
        }
        buffer[..n].hash(hash);
    }
}
