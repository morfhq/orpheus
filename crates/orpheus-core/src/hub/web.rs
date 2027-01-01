//! Who is let in through a browser, and for how long.
use super::*;
use crate::web::{self, Changes, Link, Status, Visitor};
use rusqlite::{OptionalExtension, params};

/// Seen again within this time, nothing is written.
const SEEN_MS: u64 = 60_000;

#[derive(Default)]
pub(super) struct Web {
    pub changes: Changes,
    error: Mutex<Option<String>>,
}

fn visitor(row: &rusqlite::Row<'_>) -> rusqlite::Result<Visitor> {
    let time = |v: Option<i64>| v.map(|v| v as u64);
    Ok(Visitor {
        id: row.get(0)?,
        label: row.get(1)?,
        task: row.get(2)?,
        writes: row.get(3)?,
        created: row.get::<_, i64>(4)? as u64,
        expires: time(row.get(5)?),
        last_seen: time(row.get(6)?),
    })
}

const FIELDS: &str = "id,label,task,writes,created,expires,last_seen";

impl Hub {
    pub fn changes(&self) -> &Changes {
        &self.web.changes
    }

    pub(crate) fn web_error(&self, error: Option<String>) {
        *self.web.error.lock().unwrap() = error;
    }

    fn admit(&self, v: &Visitor, token: &str) -> Result<()> {
        self.store.lock().unwrap().db.execute(
            "INSERT INTO visitors (id,hash,label,task,writes,created,expires) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![v.id, web::hash(token), v.label, v.task, v.writes, v.created as i64, v.expires.map(|e| e as i64)],
        )?;
        Ok(())
    }

    fn forget_expired(&self) -> Result<()> {
        self.store.lock().unwrap().db.execute(
            "DELETE FROM visitors WHERE expires IS NOT NULL AND expires<=?1",
            [now_ms() as i64],
        )?;
        Ok(())
    }

    pub fn web_status(&self) -> Result<Status> {
        self.forget_expired()?;
        let store = self.store.lock().unwrap();
        // A code not used yet isn't anybody.
        let mut query = store.db.prepare(&format!(
            "SELECT {FIELDS} FROM visitors WHERE NOT code ORDER BY created DESC"
        ))?;
        let visitors = query
            .query_map([], visitor)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Status {
            address: web::address(&self.settings().web),
            error: self.web.error.lock().unwrap().clone(),
            visitors,
        })
    }

    /// A link that lets one device of the owner in, once.
    pub fn web_pair_link(&self) -> Result<Link> {
        let config = self.settings().web;
        anyhow::ensure!(config.enabled, "turn on browser access first");
        self.forget_expired()?;
        let (code, now) = (web::secret(), now_ms());
        let expires = now + web::CODE_LIFE_MS;
        self.store.lock().unwrap().db.execute(
            "INSERT INTO visitors (id,hash,label,writes,created,expires,code) VALUES (?1,?2,'',1,?3,?4,1)",
            params![uuid::Uuid::new_v4().to_string(), web::hash(&code), now as i64, expires as i64],
        )?;
        Ok(Link {
            url: format!("{}/#pair={code}", web::address(&config)),
            expires,
        })
    }

    /// Trades the code of a link for the access of a device.
    pub(crate) fn web_pair(&self, code: &str, label: &str) -> Option<String> {
        let used = self.store.lock().unwrap().db.execute(
            "DELETE FROM visitors WHERE hash=?1 AND code AND expires>?2",
            params![web::hash(code), now_ms() as i64],
        );
        if used.ok()? != 1 {
            return None;
        }
        let token = web::secret();
        let label = status::first_line(&crate::messages::sanitize(label), 60);
        let device = Visitor {
            id: uuid::Uuid::new_v4().to_string(),
            label,
            task: None,
            writes: true,
            created: now_ms(),
            expires: None,
            last_seen: None,
        };
        self.admit(&device, &token).ok()?;
        Some(token)
    }

    /// A link to one task, to look at or also to write in.
    pub fn guest_link(&self, id: &str, label: &str, writes: bool, hours: u32) -> Result<Link> {
        let config = self.settings().web;
        anyhow::ensure!(config.enabled, "turn on browser access first");
        let agent = self.agent(id)?;
        anyhow::ensure!(agent.kind != AgentKind::Shell, "a terminal can't be shared");
        anyhow::ensure!((1..=24 * 30).contains(&hours), "choose up to 30 days");
        let label = status::first_line(&crate::messages::sanitize(label), 60);
        let (token, now) = (web::secret(), now_ms());
        let expires = now + u64::from(hours) * 3_600_000;
        let guest = Visitor {
            id: uuid::Uuid::new_v4().to_string(),
            label: if label.is_empty() {
                "Guest".into()
            } else {
                label
            },
            task: Some(id.into()),
            writes,
            created: now,
            expires: Some(expires),
            last_seen: None,
        };
        self.admit(&guest, &token)?;
        Ok(Link {
            url: format!("{}/#guest={token}", web::address(&config)),
            expires,
        })
    }

    pub fn revoke_visitor(&self, id: &str) -> Result<()> {
        self.store
            .lock()
            .unwrap()
            .db
            .execute("DELETE FROM visitors WHERE id=?1", [id])?;
        Ok(())
    }

    pub(crate) fn visitor(&self, token: &str) -> Option<Visitor> {
        let (store, now) = (self.store.lock().unwrap(), now_ms());
        let found = store
            .db
            .query_row(
                &format!("SELECT {FIELDS} FROM visitors WHERE hash=?1 AND NOT code AND (expires IS NULL OR expires>?2)"),
                params![web::hash(token), now as i64],
                visitor,
            )
            .optional()
            .ok()??;
        if found.last_seen.is_none_or(|at| at + SEEN_MS < now) {
            let _ = store.db.execute(
                "UPDATE visitors SET last_seen=?1 WHERE id=?2",
                params![now as i64, found.id],
            );
        }
        Some(found)
    }

    /// A guest speaks under their name, and never answers what the agent asks
    /// its owner.
    pub(crate) fn guest_message(self: &Arc<Self>, id: &str, who: &str, text: &str) -> Result<()> {
        let text = text.trim();
        anyhow::ensure!(!text.is_empty(), "write something");
        let text = format!("{who} (guest): {text}");
        let agent = self.agent(id)?;
        anyhow::ensure!(
            agent.question.is_none(),
            "the agent is waiting for its owner's answer"
        );
        if is_free(agent.state) {
            return self.submit_message(id, &text, false);
        }
        anyhow::ensure!(
            agent.state != AgentState::Exited,
            "the task has ended: its owner has to resume it"
        );
        self.outbox(id, "queue", None, Some(text)).map(|_| ())
    }

    /// An image sent from a phone, kept where the pasted ones are.
    pub(crate) fn keep_image(&self, bytes: &[u8]) -> Result<String> {
        let extension = web::image_extension(bytes)?;
        let dir = self.config.data_dir.join("attachments");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{}.{extension}", uuid::Uuid::new_v4()));
        std::fs::write(&path, bytes)?;
        Ok(path.to_string_lossy().into_owned())
    }
}
