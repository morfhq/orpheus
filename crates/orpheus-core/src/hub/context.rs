//! What a task costs as it goes on: compacting its context and warning about spend.

use super::workers::at_work;
use super::*;

/// What sums up a conversation.
pub(super) const COMPACT: &str = "/compact";

/// Every streaming agent can; a terminal is only known to with Claude Code.
fn compacts(agent: &Agent) -> bool {
    agent.kind == AgentKind::Claude || agent.native
}

impl Hub {
    /// Sends `/compact`. It asks for no work, so the agent stays as it was.
    pub(super) fn compact(self: &Arc<Self>, id: &str) -> Result<()> {
        let agent = self.agent(id)?;
        if !compacts(&agent) || !is_free(agent.state) || agent.question.is_some() {
            bail!("only an agent that is free can compact");
        }
        anyhow::ensure!(self.listens(id), "the agent is not running");
        self.inner.lock().unwrap().compacting.insert(id.to_string());
        self.hand_over(id, COMPACT.into());
        Ok(())
    }

    /// Takes the hooks of a compaction apart from those of a turn. True when
    /// this event ends one.
    pub(super) fn follow_compaction(self: &Arc<Self>, id: &str, event: &HookEvent) -> bool {
        let compacting = self.inner.lock().unwrap().compacting.contains(id);
        if !compacting {
            return false;
        }
        match event.hook_event_name.as_str() {
            "UserPromptSubmit" => {
                // Anything else is a turn like any other.
                if event.prompt.as_deref().is_some_and(|p| p.trim() != COMPACT) {
                    self.inner.lock().unwrap().compacting.remove(id);
                }
                false
            }
            "SessionStart" => {
                self.update(id, |a| {
                    if a.state == AgentState::Working {
                        a.state = AgentState::Idle;
                    }
                });
                false
            }
            "Stop" => {
                self.inner.lock().unwrap().compacting.remove(id);
                true
            }
            _ => false,
        }
    }

    /// Compacts an agent that filled its context, once for each time it does.
    pub(super) fn maybe_compact(self: &Arc<Self>, id: &str) {
        let Some(limit) = self.settings().compact_at else {
            return;
        };
        let Ok(agent) = self.agent(id) else {
            return;
        };
        let Some(percent) = agent.context_percent else {
            return;
        };
        if percent < limit {
            self.update(id, |a| a.compacted = false);
            return;
        }
        let ready = !agent.compacted
            && compacts(&agent)
            && is_free(agent.state)
            && agent.waiting_on.is_none()
            && agent.question.is_none()
            && agent.setup.is_none()
            && agent.report.as_ref().is_none_or(|r| !r.held)
            && !self.workers_of(id).iter().any(at_work);
        let busy = {
            let inner = self.inner.lock().unwrap();
            inner.checks.contains_key(id) || inner.queues.get(id).is_some_and(|q| !q.is_empty())
        };
        if ready && !busy && self.compact(id).is_ok() {
            self.update(id, |a| a.compacted = true);
        }
    }

    /// Marks a task that spent more than the user wants to be warned about.
    pub(super) fn watch_spend(self: &Arc<Self>, id: &str) {
        let Some(limit) = self.settings().spend_warning else {
            return;
        };
        self.update(id, |a| {
            if !a.over_spend && a.total.usd > limit {
                a.over_spend = true;
                a.spend_hold = true;
            }
        });
    }
}
