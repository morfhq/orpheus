//! The issue trackers the user connected.
use super::*;
use crate::trackers::{self, Connection, Tracker};

const TOKEN: &str = "TRACKER_TOKEN";

impl Hub {
    fn tracker(&self, tracker: Tracker) -> Result<(Connection, String)> {
        let connection = self
            .settings()
            .trackers
            .get(&tracker)
            .cloned()
            .context("connect it in Settings first")?;
        let token = crate::secrets::scoped(&self.config.data_dir, TOKEN, tracker.scope())?
            .context("its token is gone: connect it again")?;
        Ok((connection, token))
    }

    /// Saves a token once the tracker has accepted it.
    pub fn connect_tracker(
        self: &Arc<Self>,
        tracker: Tracker,
        site: &str,
        email: &str,
        token: &str,
    ) -> Result<Connection> {
        let token = token.trim();
        anyhow::ensure!(!token.is_empty(), "enter the token");
        let mut connection = Connection::default();
        if tracker == Tracker::Jira {
            connection.site = trackers::site(site)?;
            connection.email = email.trim().into();
        }
        connection.name = trackers::whoami(tracker, &connection, token)?;
        self.drop_token(tracker)?;
        crate::secrets::set_secret(
            &self.config.data_dir,
            TOKEN,
            token,
            "",
            vec![tracker.scope().into()],
        )?;
        self.edit_settings(|s| {
            s.trackers.insert(tracker, connection.clone());
        })?;
        Ok(connection)
    }

    fn drop_token(&self, tracker: Tracker) -> Result<()> {
        let dir = &self.config.data_dir;
        let scope = tracker.scope();
        for old in crate::secrets::list_secrets(dir)? {
            if old.name == TOKEN && old.scopes.iter().any(|s| s == scope) {
                crate::secrets::delete_record(dir, TOKEN, Some(&old.id))?;
            }
        }
        Ok(())
    }

    pub fn disconnect_tracker(self: &Arc<Self>, tracker: Tracker) -> Result<()> {
        self.drop_token(tracker)?;
        self.edit_settings(|s| {
            s.trackers.remove(&tracker);
        })?;
        Ok(())
    }

    pub fn tracker_issues(&self, tracker: Tracker, search: &str) -> Result<Vec<Issue>> {
        let (connection, token) = self.tracker(tracker)?;
        trackers::issues(tracker, &connection, &token, search)
    }
}
