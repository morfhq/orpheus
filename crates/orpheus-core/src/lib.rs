//! Orpheus core: everything that is not interface.

pub mod agent;
pub mod ai_info;
pub mod automations;
pub mod bots;
pub mod browser;
pub mod chat;
pub mod client;
pub mod custom_agents;
pub mod daemon;
pub mod extensions;
pub mod external;
pub mod git_diff;
pub mod github;
pub mod hooks_server;
pub mod hub;
pub mod launch;
pub mod merge;
pub mod messages;
pub mod models;
mod naming;
pub mod platform;
pub mod preview;
pub mod prices;
pub mod project_config;
pub mod pty;
pub mod pulls;
pub mod question;
pub mod reach;
pub mod rpc;
pub mod secrets;
pub mod settings;
pub mod speech;
pub mod spend;
pub mod status;
pub mod status_line;
pub mod store;
#[doc(hidden)]
pub mod test_support;
pub mod tools;
pub mod trackers;
pub mod usage;
pub mod web;
pub mod worktree;

pub use agent::{Agent, AgentKind, AgentState};
pub use hub::{
    Config, CreateAgent, Hub, HubEvent, ProjectTerminal, RaceRequest, Runner, WorkerRequest,
};

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}
