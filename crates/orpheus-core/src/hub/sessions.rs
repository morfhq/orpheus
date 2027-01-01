//! Sessions opened outside Orpheus: listing, reading and bringing them in.

use super::*;
use crate::external::{self, Finder, Own};

pub(super) struct Sessions {
    finder: Finder,
    /// What the clients were last told is open.
    open: Vec<Session>,
    /// Every session listed so far: only these can be asked for by id.
    seen: HashMap<String, Session>,
}

impl Sessions {
    pub(super) fn new(claude_home: PathBuf) -> Self {
        let homes = Homes::from_env();
        let finder = if claude_home == homes.claude {
            Finder::from_homes(claude_home, &homes)
        } else {
            Finder::new(claude_home)
        };
        Sessions {
            finder,
            open: Vec::new(),
            seen: HashMap::new(),
        }
    }

    fn remember(&mut self, sessions: &[Session]) {
        for s in sessions {
            self.seen.insert(s.id.clone(), s.clone());
        }
    }
}

impl Hub {
    fn own_sessions(&self) -> Own {
        let ids = self.store.lock().unwrap().session_ids();
        let mut own = Own {
            ids: ids.unwrap_or_else(|e| {
                eprintln!("orpheus: reading the sessions of the tasks: {e:#}");
                Default::default()
            }),
            ..Own::default()
        };
        let inner = self.inner.lock().unwrap();
        own.pids = inner
            .live
            .iter()
            .filter(|(id, _)| {
                let agent = inner.agents.get(*id);
                agent.is_some_and(|a| a.state != AgentState::Exited)
            })
            .filter_map(|(_, live)| live.pty.pid())
            .collect();
        own
    }

    /// Looks again at what is open, and tells the clients when it changed.
    pub(super) fn refresh_sessions(&self) {
        let mut sessions = self.sessions.lock().unwrap();
        let own = self.own_sessions();
        let open = sessions.finder.live(&own);
        sessions.remember(&open);
        if sessions.open != open {
            sessions.open = open.clone();
            self.emit(HubEvent::Sessions { sessions: open });
        }
    }

    /// The sessions open outside Orpheus.
    pub fn sessions(&self) -> Vec<Session> {
        self.refresh_sessions();
        self.sessions.lock().unwrap().open.clone()
    }

    /// Those that ended lately. Reads transcripts, so only when asked.
    pub fn recent_sessions(&self) -> Vec<Session> {
        let mut ours = vec![self.config.worktrees_dir.clone()];
        ours.extend(self.settings().worktrees_dir.map(PathBuf::from));
        let mut sessions = self.sessions.lock().unwrap();
        let own = self.own_sessions();
        let ended = sessions.finder.recent(&own, &ours, now_ms());
        sessions.remember(&ended);
        ended
    }

    /// A listed session, so a client can't have any file of its choice read.
    fn session(&self, id: &str) -> Result<(Session, Option<PathBuf>)> {
        if !external::valid_id(id) {
            bail!("unknown session");
        }
        if !self.sessions.lock().unwrap().seen.contains_key(id) {
            self.sessions();
            self.recent_sessions();
        }
        let sessions = self.sessions.lock().unwrap();
        let session = sessions.seen.get(id).context("unknown session")?.clone();
        let transcript = sessions.finder.transcript(&session.cwd, id);
        Ok((session, transcript))
    }

    /// The conversation of a session outside Orpheus, as [`Hub::chat`] gives it.
    pub fn session_chat(
        &self,
        id: &str,
        after: Option<Cursor>,
        subagent: Option<&str>,
    ) -> Result<Chat> {
        let (session, transcript) = self.session(id)?;
        let Some(main) = transcript else {
            return Ok(Chat {
                reset: after.is_some(),
                ..Chat::default()
            });
        };
        match session.kind {
            AgentKind::Codex => {
                let length = std::fs::metadata(&main).map(|m| m.len()).unwrap_or(0);
                let file = main.to_string_lossy().into_owned();
                let (offset, reset) = match after {
                    Some(c) if c.file == file && c.offset <= length => (c.offset, false),
                    Some(_) => (0, true),
                    None => (0, false),
                };
                let (entries, offset) = chat::read_codex(&main, offset)?;
                Ok(Chat {
                    cursor: Some(Cursor { file, offset }),
                    reset,
                    entries,
                    subagents: Vec::new(),
                })
            }
            AgentKind::Antigravity => {
                let length = std::fs::metadata(&main).map(|m| m.len()).unwrap_or(0);
                let file = main.to_string_lossy().into_owned();
                let (offset, reset) = match after {
                    Some(c) if c.file == file && c.offset <= length => (c.offset, false),
                    Some(_) => (0, true),
                    None => (0, false),
                };
                let (entries, offset) = chat::read_antigravity(&main, offset)?;
                Ok(Chat {
                    cursor: Some(Cursor { file, offset }),
                    reset,
                    entries,
                    subagents: Vec::new(),
                })
            }
            _ => self.transcript_chat(&main, after, subagent),
        }
    }

    /// Makes a task of a session. An ended one is resumed; one still open is
    /// copied, so two processes never write to one conversation.
    pub fn adopt_session(self: &Arc<Self>, id: &str) -> Result<Agent> {
        let _one = self.adopting.lock().unwrap();
        let (session, transcript) = self.session(id)?;
        if self.own_sessions().ids.contains(id) {
            bail!("this session is already a task");
        }
        // Asked now: what a client saw may be old.
        let open = self
            .sessions
            .lock()
            .unwrap()
            .finder
            .ownership(session.kind, id)
            .context("Read-only session. This provider cannot verify exclusive ownership")?;
        let dir = Path::new(&session.cwd);
        if !dir.is_dir() {
            bail!("the folder {} no longer exists", session.cwd);
        }
        let limit = self.max_live_agents();
        if self.running() >= limit {
            bail!("limit of {limit} running agents reached");
        }
        if !open && transcript.is_none() {
            bail!("there is no saved conversation to resume");
        }
        let agent = Agent {
            native: false,
            goal: None,
            repos: Vec::new(),
            continuation: None,
            forked_from: None,
            id: uuid::Uuid::new_v4().to_string(),
            kind: session.kind,
            bot: None,
            project: self.add_project(&session.cwd)?,
            branch: worktree::current_branch(dir),
            // Never one of ours: archiving must not delete the folder.
            worktree: None,
            base: worktree::head(dir),
            cwd: session.cwd.clone(),
            state: if session.kind == AgentKind::Claude {
                AgentState::Starting
            } else {
                AgentState::Idle
            },
            title: session.title,
            last_message: String::new(),
            state_since: now_ms(),
            // A copy gets its own, which the hooks tell.
            session_id: (!open).then(|| id.to_string()),
            subagents: 0,
            added: 0,
            removed: 0,
            waiting_on: None,
            exit_code: None,
            created_at: now_ms(),
            base_branch: None,
            question: None,
            model: None,
            effort: None,
            permission_mode: None,
            account: None,
            machine: Some(self.settings().reach.device_name),
            custom_agent: None,
            transcript_path: transcript
                .filter(|_| !open)
                .map(|p| p.to_string_lossy().into_owned()),
            spend: Spend::default(),
            total: Sum::default(),
            saving: false,
            race: None,
            parent: None,
            coordinator: false,
            team: Vec::new(),
            no_bots: false,
            report: None,
            silent_stops: 0,
            context_percent: None,
            setup: None,
            pr_sent: Vec::new(),
            issue: None,
            automation: None,
            auto_fix: false,
            auto_rounds: 0,
            auto_pr: None,
            stuck_warned: false,
            check: None,
            compacted: false,
            over_spend: false,
            spend_hold: false,
        };
        self.spawn_process(&agent, "", None, Some(id), open, None)?;
        self.refresh_sessions();
        Ok(agent)
    }
}
