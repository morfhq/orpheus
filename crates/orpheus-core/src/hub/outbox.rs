//! User follow-ups are kept separate from bot messages and permission answers.
use super::*;
use anyhow::ensure;
use rusqlite::params;

#[derive(Serialize, Debug)]
pub struct Queued {
    pub id: i64,
    pub body: String,
    pub due: Option<i64>,
    pub status: String,
}
impl Hub {
    fn queued(&self, id: &str) -> Result<Vec<Queued>> {
        let store = self.store.lock().unwrap();
        let mut q = store
            .db
            .prepare("SELECT id,body,due,status FROM outbox WHERE agent=?1 ORDER BY id")?;
        Ok(q.query_map([id], |r| {
            Ok(Queued {
                id: r.get(0)?,
                body: r.get(1)?,
                due: r.get(2)?,
                status: r.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?)
    }
    pub(super) fn pause_outbox(&self, id: &str) {
        let _ = self.store.lock().unwrap().db.execute(
            "UPDATE outbox SET status='paused' WHERE agent=?1 AND status='ready'",
            [id],
        );
    }
    pub fn outbox(
        self: &Arc<Self>,
        id: &str,
        action: &str,
        item: Option<i64>,
        text: Option<String>,
    ) -> Result<Vec<Queued>> {
        let a = self.agent(id)?;
        ensure!(
            a.kind != AgentKind::Shell,
            "Only conversations have a queue"
        );
        let body = || -> Result<&str> {
            text.as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 120000)
                .context("Write a message up to 120000 bytes")
        };
        match action {
            "list" => {}
            "queue" | "reset" => {
                let due = if action == "reset" {
                    Some(
                        self.usage()
                            .iter()
                            .filter(|u| u.provider == a.kind && u.account == a.account)
                            .flat_map(|u| &u.windows)
                            .filter(|w| w.used_percent >= 100.0)
                            .filter_map(|w| w.resets_at)
                            .filter(|t| *t > now_ms())
                            .max()
                            .context("No future plan reset")? as i64,
                    )
                } else {
                    None
                };
                self.store.lock().unwrap().db.execute(
                    "INSERT INTO outbox(agent,body,due,status) VALUES (?1,?2,?3,'ready')",
                    params![id, body()?, due],
                )?;
            }
            "edit" | "cancel" => {
                let n = if action == "edit" {
                    self.store.lock().unwrap().db.execute(
                        "UPDATE outbox SET body=?3 WHERE agent=?1 AND id=?2 AND status!='sending'",
                        params![id, item, body()?],
                    )?
                } else {
                    self.store.lock().unwrap().db.execute(
                        "DELETE FROM outbox WHERE agent=?1 AND id=?2 AND status!='sending'",
                        params![id, item],
                    )?
                };
                ensure!(n == 1, "Queued message has already changed");
            }
            "send" => self.dispatch_queued(id, item.context("Select a message")?, true)?,
            _ => bail!("Unknown queue action"),
        }
        self.queued(id)
    }

    fn dispatch_queued(self: &Arc<Self>, id: &str, item: i64, manual: bool) -> Result<()> {
        let a = self.agent(id)?;
        ensure!(
            a.question.is_none()
                && a.setup.is_none()
                && !matches!(a.state, AgentState::NeedsYou | AgentState::Starting),
            "Finish the current dialog first"
        );
        let message = self
            .queued(id)?
            .into_iter()
            .find(|q| q.id == item)
            .context("Message removed")?;
        if !manual {
            ensure!(
                message.status == "ready"
                    && (is_free(a.state)
                        || (message.due.is_some() && a.state == AgentState::Exited)),
                "Task busy"
            );
            ensure!(
                message.due.is_none_or(|t| t <= now_ms() as i64),
                "Still waiting"
            );
        }
        let claimed=self.store.lock().unwrap().db.execute("UPDATE outbox SET status='sending' WHERE agent=?1 AND id=?2 AND body=?3 AND status=?4 AND status!='sending'",params![id,item,message.body,message.status])?;
        ensure!(claimed == 1, "Message changed");
        let result = self.submit_message(id, &message.body, false);
        let sql = if result.is_ok() {
            "DELETE FROM outbox WHERE id=?1"
        } else {
            "UPDATE outbox SET status='paused' WHERE id=?1"
        };
        self.store.lock().unwrap().db.execute(sql, [item])?;
        result
    }

    pub(super) fn flush_outbox(self: &Arc<Self>) {
        if self.closing.load(Ordering::Relaxed) {
            return;
        }
        let due = || -> rusqlite::Result<Vec<(String, i64)>> {
            let store = self.store.lock().unwrap();
            let mut query=store.db.prepare("SELECT agent,min(id) FROM outbox WHERE status='ready' AND (due IS NULL OR due<=?1) GROUP BY agent")?;
            query
                .query_map([now_ms() as i64], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        };
        for (id, item) in due().unwrap_or_default() {
            if self
                .agent(&id)
                .is_ok_and(|a| is_free(a.state) || a.state == AgentState::Exited)
            {
                let _ = self.dispatch_queued(&id, item, false);
            }
        }
    }
}
