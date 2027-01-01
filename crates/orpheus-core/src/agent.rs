use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    #[default]
    Claude,
    Codex,
    #[serde(rename = "opencode")]
    OpenCode,
    Antigravity,
    Shell,
}

impl AgentKind {
    pub fn key(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::OpenCode => "opencode",
            Self::Antigravity => "antigravity",
            Self::Shell => "shell",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentState {
    Starting,
    NeedsYou,
    Working,
    Done,
    Idle,
    Exited,
}

/// How a worker says its task ended. `Failed` only when it couldn't finish.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Succeeded,
    Failed,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Succeeded => "succeeded",
            Outcome::Failed => "failed",
        }
    }
}

impl std::str::FromStr for Outcome {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "succeeded" => Ok(Self::Succeeded),
            "failed" => Ok(Self::Failed),
            other => Err(format!("unknown outcome: {other}")),
        }
    }
}

/// What a worker tells its coordinator when its task ends.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    pub outcome: Outcome,
    pub summary: String,
    pub at: u64,
    /// Not sent yet: the check of that turn has to end first.
    #[serde(default)]
    pub held: bool,
}

/// The project's setup command, while it stands between the task and its agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Setup {
    Running,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckState {
    Running,
    Passed,
    Failed,
    TimedOut,
    /// The command is not approved, so it did not run.
    Untrusted,
}

/// The project's `check` command, run when a turn ends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Check {
    pub state: CheckState,
    /// Failures in a row sent back to the agent.
    #[serde(default)]
    pub round: u32,
    /// The end of what a failed run printed.
    #[serde(default)]
    pub output: String,
    /// Of the diff it ran on.
    #[serde(default)]
    pub fingerprint: String,
}

/// The GitHub issue a task came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueRef {
    pub number: u64,
    /// Such as `ENG-12`, when it isn't from GitHub.
    #[serde(default)]
    pub key: Option<String>,
    pub url: String,
}

/// Another repository a task works in, besides its project's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TaskRepo {
    pub name: String,
    /// The repository itself.
    pub project: String,
    /// Where the task works: its worktree, or the repository.
    pub cwd: String,
    pub worktree: Option<String>,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub base_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Agent {
    #[serde(default)]
    pub repos: Vec<TaskRepo>,
    /// Structured provider session, without a terminal emulator.
    #[serde(default)]
    pub native: bool,
    /// What the agent keeps working towards, set with `/goal`.
    #[serde(default)]
    pub goal: Option<String>,
    #[serde(default)]
    pub continuation: Option<String>,
    #[serde(default)]
    pub forked_from: Option<String>,
    pub id: String,
    pub kind: AgentKind,
    pub bot: Option<String>,
    /// Root of the project the agent belongs to.
    pub project: String,
    /// Directory the process runs in (the worktree, when there is one).
    pub cwd: String,
    pub branch: Option<String>,
    pub worktree: Option<String>,
    /// Commit the diff is computed from.
    pub base: Option<String>,
    pub state: AgentState,
    pub title: String,
    pub last_message: String,
    pub state_since: u64,
    pub session_id: Option<String>,
    pub subagents: u32,
    pub added: u32,
    pub removed: u32,
    pub waiting_on: Option<String>,
    pub exit_code: Option<u32>,
    #[serde(default)]
    pub created_at: u64,
    /// Branch the worktree was created from; local merges go into it.
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub question: Option<crate::question::Question>,
    /// What the process was started with, so a resume uses the same.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub permission_mode: Option<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub machine: Option<String>,
    /// Set when the thread runs a user-defined CLI agent from `~/.orpheus/agents/*.toml`.
    #[serde(default)]
    pub custom_agent: Option<String>,
    /// Where the program records the conversation, as its hooks report it.
    #[serde(default)]
    pub transcript_path: Option<String>,
    #[serde(default)]
    pub spend: crate::spend::Spend,
    /// `spend` added up at today's prices, filled in by the hub.
    #[serde(default)]
    pub total: crate::spend::Sum,
    /// Started in token saving mode.
    #[serde(default)]
    pub saving: bool,
    /// Shared by the agents competing on the same task.
    #[serde(default)]
    pub race: Option<String>,
    /// The coordinator that started this worker.
    #[serde(default)]
    pub parent: Option<String>,
    /// Splits its task between workers.
    #[serde(default)]
    pub coordinator: bool,
    /// The user's bots a coordinator may use; empty when no team was chosen.
    /// Its workers carry it too, so they are held to it.
    #[serde(default)]
    pub team: Vec<String>,
    /// The user had bots and chose none of them.
    #[serde(default)]
    pub no_bots: bool,
    #[serde(default)]
    pub report: Option<Report>,
    /// Turns ended without a report: the first gets a reminder, the second is
    /// escalated to the coordinator.
    #[serde(default)]
    pub silent_stops: u8,
    /// How much of the model's context window the conversation fills, from
    /// Claude's status line. Every turn re-reads all of it.
    #[serde(default)]
    pub context_percent: Option<u8>,
    #[serde(default)]
    pub setup: Option<Setup>,
    /// Checks and comments of the pull request already sent to the agent.
    #[serde(default)]
    pub pr_sent: Vec<String>,
    #[serde(default)]
    pub issue: Option<IssueRef>,
    /// Name of the automation that started it.
    #[serde(default)]
    pub automation: Option<String>,
    /// Failures of the pull request are sent without being asked.
    #[serde(default)]
    pub auto_fix: bool,
    /// Times that happened on `auto_pr`.
    #[serde(default)]
    pub auto_rounds: u32,
    #[serde(default)]
    pub auto_pr: Option<u64>,
    /// The coordinator already heard that this worker is stuck in this state.
    #[serde(default)]
    pub stuck_warned: bool,
    #[serde(default)]
    pub check: Option<Check>,
    /// `/compact` was sent for this crossing of the limit.
    #[serde(default)]
    pub compacted: bool,
    /// It spent more than the settings warn about. Told once.
    #[serde(default)]
    pub over_spend: bool,
    /// No automatic resends until the user writes to it.
    #[serde(default)]
    pub spend_hold: bool,
}
