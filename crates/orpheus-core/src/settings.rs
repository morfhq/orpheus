//! User preferences, kept in `settings.json` next to the database.

use std::collections::BTreeMap;
use std::path::Path;

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::agent::AgentKind;
use crate::prices::Price;

const FILE: &str = "settings.json";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AgentDefaults {
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Notifications {
    pub needs_you: bool,
    pub done: bool,
}

impl Default for Notifications {
    fn default() -> Self {
        Notifications {
            needs_you: true,
            done: false,
        }
    }
}

/// The language of the interface.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Language {
    /// Follows the system's language.
    #[default]
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "en")]
    En,
    #[serde(rename = "pt-BR")]
    PtBr,
}

/// A text the user keeps to start tasks from.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Template {
    pub name: String,
    pub text: String,
    /// The only project that offers it; every project when `None`.
    pub project: Option<String>,
}

/// Cheaper choices and tighter limits, to spend fewer tokens.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saving {
    /// New tasks save tokens unless told otherwise, and the limits apply to all.
    pub enabled: bool,
    pub claude: AgentDefaults,
    pub codex: AgentDefaults,
    pub opencode: AgentDefaults,
    pub antigravity: AgentDefaults,
    pub max_thread_messages: usize,
    pub max_live_agents: usize,
    /// Asks for short answers in the system prompt.
    pub brief: bool,
}

impl Default for Saving {
    fn default() -> Self {
        let low = |model: Option<&str>| AgentDefaults {
            model: model.map(String::from),
            effort: Some("low".into()),
        };
        Saving {
            enabled: false,
            claude: low(Some("haiku")),
            // The cheapest Codex model in the price table.
            codex: low(Some("gpt-6-luna")),
            opencode: AgentDefaults::default(),
            antigravity: low(None),
            max_thread_messages: 10,
            max_live_agents: 4,
            brief: true,
        }
    }
}

impl Saving {
    pub fn choice_for(&self, kind: AgentKind) -> AgentDefaults {
        match kind {
            AgentKind::Claude => self.claude.clone(),
            AgentKind::Codex => self.codex.clone(),
            AgentKind::OpenCode => self.opencode.clone(),
            AgentKind::Antigravity => self.antigravity.clone(),
            AgentKind::Shell => AgentDefaults::default(),
        }
    }
}

/// Per-provider launch, appearance, and account overrides configured in Settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProviderConfig {
    pub enabled: bool,
    pub display_name: Option<String>,
    pub show_in_usage: bool,
    pub command: Option<String>,
    pub config_dir: Option<String>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        ProviderConfig {
            enabled: true,
            display_name: None,
            show_in_usage: true,
            command: None,
            config_dir: None,
            args: Vec::new(),
            env: BTreeMap::new(),
        }
    }
}

/// A named provider account profile, backed by an isolated config directory.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccountProfile {
    pub id: String,
    pub provider: AgentKind,
    pub label: String,
    pub config_dir: String,
}

/// A remote host paired through Orpheus Reach.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReachHost {
    pub id: String,
    pub name: String,
    /// e.g. `user@my-vps` or `100.64.0.12:4180`
    pub target: String,
    #[serde(default)]
    pub ssh: bool,
    /// Remote loopback port for SSH. TCP uses the port in target.
    pub port: Option<u16>,
    #[serde(default)]
    pub token_fingerprint: String,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub last_seen: Option<u64>,
}

/// Orpheus Reach remote-access and multi-machine pairing configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReachConfig {
    pub enabled: bool,
    pub device_name: String,
    pub port: u16,
    #[serde(default)]
    pub token_hash: Option<String>,
    #[serde(default)]
    pub hosts: Vec<ReachHost>,
}

/// Access from a browser: the owner's phone and the guests of a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct WebConfig {
    pub enabled: bool,
    /// Heard on the local network, rather than only on this machine.
    pub network: bool,
    pub port: u16,
    /// What links start with, when a tunnel or a proxy is in front.
    pub address: String,
}

impl Default for WebConfig {
    fn default() -> Self {
        WebConfig {
            enabled: false,
            network: false,
            port: 4181,
            address: String::new(),
        }
    }
}

impl WebConfig {
    /// Whether the server of one also serves the other.
    pub fn same_place(&self, other: &Self) -> bool {
        (self.network, self.port) == (other.network, other.port)
    }
}

pub fn default_device_name() -> String {
    if let Ok(name) = std::env::var("HOSTNAME").or_else(|_| std::env::var("COMPUTERNAME")) {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(raw) = std::fs::read_to_string("/etc/hostname") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    "local-machine".into()
}

impl Default for ReachConfig {
    fn default() -> Self {
        ReachConfig {
            enabled: false,
            device_name: default_device_name(),
            port: 4180,
            token_hash: None,
            hosts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub language: Language,
    /// The colors of the interface, by the name it gives them.
    pub theme: String,
    pub default_agent: AgentKind,
    #[serde(default)]
    pub default_custom_agent: Option<String>,
    #[serde(default)]
    pub custom_default_model: Option<String>,
    pub claude: AgentDefaults,
    pub codex: AgentDefaults,
    pub opencode: AgentDefaults,
    pub antigravity: AgentDefaults,
    pub notifications: Notifications,
    /// Action to key combination; a missing action keeps the interface default.
    pub shortcuts: BTreeMap<String, String>,
    /// Where new worktrees are created, instead of `~/.orpheus/worktrees`.
    pub worktrees_dir: Option<String>,
    /// Model to price, over the built-in list.
    pub prices: BTreeMap<String, Price>,
    pub saving: Saving,
    pub auto_fix: AutoFix,
    pub workers: Workers,
    pub editor: Editor,
    /// Claude's `Explore` subagent, which it hands searches to, runs on Haiku
    /// instead of the model of the task.
    pub cheap_explore: bool,
    /// The name shown for a project, by its path, when the person renamed it.
    /// The folder keeps its name; only Orpheus shows another.
    pub project_names: BTreeMap<String, String>,
    pub templates: Vec<Template>,
    /// Send `/compact` to a free Claude agent whose context is this full.
    pub compact_at: Option<u8>,
    /// Warn when a task spends more than this many dollars.
    pub spend_warning: Option<f64>,
    #[serde(default)]
    pub accounts: Vec<AccountProfile>,
    #[serde(default)]
    pub providers: BTreeMap<String, ProviderConfig>,
    #[serde(default)]
    pub reach: ReachConfig,
    pub web: WebConfig,
    pub trackers: BTreeMap<crate::trackers::Tracker, crate::trackers::Connection>,
    /// Per-project setting overrides, keyed by project path.
    #[serde(default)]
    pub project_overrides: BTreeMap<String, ProjectSettings>,
}

/// Per-project overrides for provider launch settings (`None` inherits global/machine).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectProviderOverride {
    pub enabled: Option<bool>,
    pub show_in_usage: Option<bool>,
    pub display_name: Option<String>,
    pub command: Option<String>,
    pub config_dir: Option<String>,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

impl ProjectProviderOverride {
    fn is_empty(&self) -> bool {
        self.enabled.is_none()
            && self.show_in_usage.is_none()
            && self.display_name.is_none()
            && self.command.is_none()
            && self.config_dir.is_none()
            && self.args.is_empty()
            && self.env.is_empty()
    }
}

/// Per-project preference overrides, inheriting unset fields from global/machine settings.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProjectSettings {
    pub default_agent: Option<AgentKind>,
    pub default_custom_agent: Option<String>,
    pub custom_default_model: Option<String>,
    pub permission_mode: Option<String>,
    pub claude: Option<AgentDefaults>,
    pub codex: Option<AgentDefaults>,
    pub opencode: Option<AgentDefaults>,
    pub antigravity: Option<AgentDefaults>,
    pub worktrees_dir: Option<String>,
    pub saving_enabled: Option<bool>,
    pub auto_fix_enabled: Option<bool>,
    pub providers: BTreeMap<String, ProjectProviderOverride>,
    /// Other folders its tasks work in, usually repositories.
    pub folders: Vec<String>,
}

impl ProjectSettings {
    fn is_empty(&self) -> bool {
        self.default_agent.is_none()
            && self.default_custom_agent.is_none()
            && self.custom_default_model.is_none()
            && self.permission_mode.is_none()
            && self.claude.is_none()
            && self.codex.is_none()
            && self.opencode.is_none()
            && self.antigravity.is_none()
            && self.worktrees_dir.is_none()
            && self.saving_enabled.is_none()
            && self.auto_fix_enabled.is_none()
            && self.providers.is_empty()
            && self.folders.is_empty()
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            language: Language::default(),
            theme: "dark".into(),
            default_agent: AgentKind::Claude,
            default_custom_agent: None,
            custom_default_model: None,
            claude: AgentDefaults::default(),
            codex: AgentDefaults::default(),
            opencode: AgentDefaults::default(),
            antigravity: AgentDefaults::default(),
            notifications: Notifications::default(),
            shortcuts: BTreeMap::new(),
            worktrees_dir: None,
            prices: BTreeMap::new(),
            saving: Saving::default(),
            auto_fix: AutoFix::default(),
            workers: Workers::default(),
            editor: Editor::default(),
            cheap_explore: true,
            project_names: BTreeMap::new(),
            templates: Vec::new(),
            compact_at: None,
            spend_warning: None,
            accounts: Vec::new(),
            providers: BTreeMap::new(),
            reach: ReachConfig::default(),
            web: WebConfig::default(),
            trackers: BTreeMap::new(),
            project_overrides: BTreeMap::new(),
        }
    }
}

/// Editing a task's files by hand.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Editor {
    /// Command that opens a folder in the user's editor, such as `zed` or
    /// `code -n`. Empty: the first editor found.
    pub open_command: Option<String>,
    /// A web editor server to run in place of the downloaded one.
    pub server_path: Option<String>,
    /// Font family for the built-in Zed-style editor.
    pub font_family: Option<String>,
    /// Font size in pixels for the built-in editor.
    pub font_size: u8,
    /// Spaces per indentation stop.
    pub tab_size: u8,
    /// Whether Tab inserts spaces instead of a literal tab character.
    pub insert_spaces: bool,
    /// Soft-wrap long lines in the built-in editor.
    pub word_wrap: bool,
    /// Display relative line numbers from the cursor line.
    pub relative_line_numbers: bool,
    /// Automatically format buffer on save (`Ctrl+S`) via workspace formatter.
    pub format_on_save: bool,
    /// Enable Vim modal editing inside the built-in Zed-style editor.
    pub vim_mode: bool,
    /// Source editor name when settings were imported from an existing editor.
    pub imported_from: Option<String>,
}

impl Default for Editor {
    fn default() -> Self {
        Editor {
            open_command: None,
            server_path: None,
            font_family: None,
            font_size: 13,
            tab_size: 2,
            insert_spaces: true,
            word_wrap: false,
            relative_line_numbers: false,
            format_on_save: false,
            vim_mode: false,
            imported_from: None,
        }
    }
}

/// Sending a pull request's failures to its agent without being asked.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AutoFix {
    /// On for new tasks with a worktree.
    pub enabled: bool,
    /// How often GitHub is asked.
    pub minutes: u32,
}

impl Default for AutoFix {
    fn default() -> Self {
        AutoFix {
            enabled: false,
            minutes: 3,
        }
    }
}

impl AutoFix {
    pub fn seconds(&self) -> u32 {
        self.minutes.clamp(1, 24 * 60) * 60
    }
}

/// How long a worker may not move before its coordinator hears about it, and
/// what it runs on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Workers {
    pub waiting_minutes: u32,
    pub quiet_minutes: u32,
    /// The model and effort of a worker. What is empty here is the same as for any task.
    pub claude: AgentDefaults,
    pub codex: AgentDefaults,
}

impl Default for Workers {
    fn default() -> Self {
        Workers {
            waiting_minutes: 10,
            quiet_minutes: 30,
            // A worker has one narrow task; the coordinator does the thinking.
            claude: AgentDefaults {
                model: Some("sonnet".into()),
                effort: None,
            },
            codex: AgentDefaults {
                model: None,
                effort: Some("medium".into()),
            },
        }
    }
}

fn text(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

pub(crate) fn config_path(value: &str) -> Result<std::path::PathBuf> {
    let path = Path::new(value.trim());
    if let Ok(rest) = path.strip_prefix("~") {
        return Ok(crate::platform::home_dir()
            .context("missing home directory")?
            .join(rest));
    }
    ensure!(
        path.is_absolute(),
        "Choose an absolute provider directory or a path under ~"
    );
    Ok(path.to_owned())
}

impl Settings {
    /// Resolves effective settings for `project` by merging project overrides
    /// over global and machine preferences.
    pub fn for_project(&self, project: Option<&str>) -> Settings {
        let Some(ov) = project.and_then(|p| self.project_overrides.get(p)) else {
            return self.clone();
        };
        let mut resolved = self.clone();
        if ov.default_custom_agent.is_some() {
            resolved.default_custom_agent = ov.default_custom_agent.clone();
            resolved.custom_default_model = ov
                .custom_default_model
                .clone()
                .or(resolved.custom_default_model);
        } else if let Some(kind) = ov.default_agent {
            resolved.default_agent = kind;
            resolved.default_custom_agent = None;
            resolved.custom_default_model = None;
        }
        let merge_defaults = |dst: &mut AgentDefaults, src: &Option<AgentDefaults>| {
            if let Some(d) = src {
                if d.model.is_some() {
                    dst.model = d.model.clone();
                }
                if d.effort.is_some() {
                    dst.effort = d.effort.clone();
                }
            }
        };
        merge_defaults(&mut resolved.claude, &ov.claude);
        merge_defaults(&mut resolved.codex, &ov.codex);
        merge_defaults(&mut resolved.opencode, &ov.opencode);
        merge_defaults(&mut resolved.antigravity, &ov.antigravity);
        if let Some(dir) = &ov.worktrees_dir {
            resolved.worktrees_dir = Some(dir.clone());
        }
        if let Some(saving) = ov.saving_enabled {
            resolved.saving.enabled = saving;
        }
        if let Some(auto_fix) = ov.auto_fix_enabled {
            resolved.auto_fix.enabled = auto_fix;
        }
        for (key, pov) in &ov.providers {
            let entry = resolved.providers.entry(key.clone()).or_default();
            if let Some(enabled) = pov.enabled {
                entry.enabled = enabled;
            }
            if let Some(show) = pov.show_in_usage {
                entry.show_in_usage = show;
            }
            if let Some(name) = &pov.display_name {
                entry.display_name = Some(name.clone());
            }
            if let Some(cmd) = &pov.command {
                entry.command = Some(cmd.clone());
            }
            if let Some(dir) = &pov.config_dir {
                entry.config_dir = Some(dir.clone());
            }
            if !pov.args.is_empty() {
                entry.args.extend(pov.args.clone());
            }
            if !pov.env.is_empty() {
                entry.env.extend(pov.env.clone());
            }
        }
        resolved
    }

    pub fn project_permission_mode(&self, project: Option<&str>) -> Option<String> {
        project
            .and_then(|p| self.project_overrides.get(p))
            .and_then(|ov| ov.permission_mode.clone())
    }

    pub(crate) fn enabled(&self, kind: AgentKind, profile: Option<&str>) -> bool {
        self.providers.get(kind.key()).is_none_or(|cfg| cfg.enabled)
            && profile
                .and_then(|id| self.providers.get(id))
                .is_none_or(|cfg| cfg.enabled)
    }

    pub(crate) fn visible(&self, kind: AgentKind, profile: Option<&str>) -> bool {
        self.providers
            .get(kind.key())
            .is_none_or(|cfg| cfg.show_in_usage)
            && profile
                .and_then(|id| self.providers.get(id))
                .is_none_or(|cfg| cfg.show_in_usage)
    }

    /// A profile can override individual fields without losing the base command
    /// and environment. Its account directory always comes from the profile.
    pub(crate) fn provider(
        &self,
        kind: AgentKind,
        account: Option<&str>,
    ) -> Result<ProviderConfig> {
        ensure!(self.enabled(kind, account), "Provider is disabled");
        let mut cfg = self.providers.get(kind.key()).cloned().unwrap_or_default();
        if let Some(overrides) = account.and_then(|id| self.providers.get(id)) {
            if overrides.command.is_some() {
                cfg.command.clone_from(&overrides.command);
            }
            cfg.env.extend(overrides.env.clone());
            cfg.args.extend(overrides.args.clone());
        }
        cfg.config_dir = self
            .account_dir(kind, account)?
            .map(|p| p.to_string_lossy().into_owned());
        Ok(cfg)
    }

    pub(crate) fn account_dir(
        &self,
        kind: AgentKind,
        account: Option<&str>,
    ) -> Result<Option<std::path::PathBuf>> {
        if let Some(id) = account {
            let profile = self
                .accounts
                .iter()
                .find(|p| p.id == id && p.provider == kind)
                .context("The selected account is missing or belongs to another provider")?;
            return config_path(&profile.config_dir).map(Some);
        }
        self.providers
            .get(kind.key())
            .and_then(|cfg| cfg.config_dir.as_deref())
            .filter(|s| !s.trim().is_empty())
            .map(config_path)
            .transpose()
    }

    /// What a worker of `kind` starts with: its own choice, else the one for any task.
    pub fn worker_defaults_for(&self, kind: AgentKind) -> AgentDefaults {
        let general = self.defaults_for(kind);
        let own = match kind {
            AgentKind::Claude => &self.workers.claude,
            AgentKind::Codex => &self.workers.codex,
            _ => return general,
        };
        AgentDefaults {
            model: own.model.clone().or(general.model),
            effort: own.effort.clone().or(general.effort),
        }
    }

    pub fn defaults_for(&self, kind: AgentKind) -> AgentDefaults {
        match kind {
            AgentKind::Claude => self.claude.clone(),
            AgentKind::Codex => self.codex.clone(),
            AgentKind::OpenCode => self.opencode.clone(),
            AgentKind::Antigravity => self.antigravity.clone(),
            AgentKind::Shell => AgentDefaults::default(),
        }
    }

    /// A missing or unreadable file means the defaults.
    pub fn load(data_dir: &Path) -> Settings {
        let Ok(json) = std::fs::read_to_string(data_dir.join(FILE)) else {
            return Settings::default();
        };
        serde_json::from_str(&json).unwrap_or_else(|e| {
            eprintln!("orpheus: ignoring {FILE}: {e}");
            Settings::default()
        })
    }

    /// Trims blank values and checks the worktrees folder before writing.
    pub fn save(mut self, data_dir: &Path) -> Result<Settings> {
        if !self.enabled(self.default_agent, None) {
            self.default_agent = [
                AgentKind::Claude,
                AgentKind::Codex,
                AgentKind::OpenCode,
                AgentKind::Antigravity,
            ]
            .into_iter()
            .find(|kind| self.enabled(*kind, None))
            .unwrap_or(AgentKind::Shell);
        }
        for agent in [
            &mut self.claude,
            &mut self.codex,
            &mut self.opencode,
            &mut self.antigravity,
            &mut self.saving.claude,
            &mut self.saving.codex,
            &mut self.saving.opencode,
            &mut self.saving.antigravity,
            &mut self.workers.claude,
            &mut self.workers.codex,
        ] {
            agent.model = text(&agent.model);
            agent.effort = text(&agent.effort);
        }
        // A blank name is the folder's own name again.
        self.project_names = std::mem::take(&mut self.project_names)
            .into_iter()
            .filter_map(|(path, name)| {
                Some((path, name.trim().to_string())).filter(|(_, n)| !n.is_empty())
            })
            .collect();
        self.worktrees_dir = text(&self.worktrees_dir);
        self.compact_at = self.compact_at.filter(|p| *p > 0).map(|p| p.min(100));
        ensure!(
            self.spend_warning.is_none_or(|v| v.is_finite() && v >= 0.0),
            "the spend warning can't be negative"
        );
        self.spend_warning = self.spend_warning.filter(|v| *v > 0.0);
        self.editor.open_command = text(&self.editor.open_command);
        self.default_custom_agent = text(&self.default_custom_agent);
        self.custom_default_model = text(&self.custom_default_model);
        self.editor.server_path = text(&self.editor.server_path);
        self.editor.font_family = text(&self.editor.font_family);
        self.editor.imported_from = text(&self.editor.imported_from);
        self.editor.font_size = self.editor.font_size.clamp(10, 28);
        self.editor.tab_size = self.editor.tab_size.clamp(1, 8);
        for cfg in self.providers.values_mut() {
            cfg.display_name = text(&cfg.display_name);
            cfg.command = text(&cfg.command);
            cfg.config_dir = text(&cfg.config_dir);
            cfg.args.retain(|a| !a.trim().is_empty());
            cfg.env.retain(|k, _| !k.trim().is_empty());
        }
        let mut cleaned_overrides = BTreeMap::new();
        for (project, mut ov) in std::mem::take(&mut self.project_overrides) {
            let key = project.trim().to_string();
            if key.is_empty() {
                continue;
            }
            ov.default_custom_agent = text(&ov.default_custom_agent);
            ov.custom_default_model = text(&ov.custom_default_model);
            ov.permission_mode = text(&ov.permission_mode);
            if let Some(mode) = &ov.permission_mode {
                ensure!(
                    matches!(mode.as_str(), "default" | "accept-edits" | "auto" | "plan"),
                    "Unsupported execution mode: {mode}"
                );
            }
            for d in [
                &mut ov.claude,
                &mut ov.codex,
                &mut ov.opencode,
                &mut ov.antigravity,
            ] {
                if let Some(inner) = d {
                    inner.model = text(&inner.model);
                    inner.effort = text(&inner.effort);
                    if inner.model.is_none() && inner.effort.is_none() {
                        *d = None;
                    }
                }
            }
            ov.worktrees_dir = text(&ov.worktrees_dir);
            if let Some(dir) = &ov.worktrees_dir {
                ensure!(
                    Path::new(dir).is_absolute(),
                    "the worktrees folder must be an absolute path"
                );
                std::fs::create_dir_all(dir).with_context(|| format!("creating {dir}"))?;
            }
            ov.providers.retain(|k, pov| {
                if k.trim().is_empty() {
                    return false;
                }
                pov.display_name = text(&pov.display_name);
                pov.command = text(&pov.command);
                pov.config_dir = text(&pov.config_dir);
                pov.args.retain(|a| !a.trim().is_empty());
                pov.env.retain(|ek, _| !ek.trim().is_empty());
                !pov.is_empty()
            });
            if !ov.is_empty() {
                cleaned_overrides.insert(key, ov);
            }
        }
        self.project_overrides = cleaned_overrides;
        if let Some(dir) = &self.worktrees_dir {
            ensure!(
                Path::new(dir).is_absolute(),
                "the worktrees folder must be an absolute path"
            );
            std::fs::create_dir_all(dir).with_context(|| format!("creating {dir}"))?;
        }
        ensure!(
            self.saving.max_thread_messages >= 2,
            "a conversation needs at least 2 messages"
        );
        ensure!(self.saving.max_live_agents >= 1, "allow at least 1 agent");
        ensure!(
            self.prices
                .values()
                .flat_map(|p| [p.input, p.output, p.cache_read, p.cache_write])
                .all(|v| v.is_finite() && v >= 0.0),
            "prices can't be negative"
        );
        write_private(data_dir, FILE, &serde_json::to_vec_pretty(&self)?)
            .context("saving the settings")?;
        Ok(self)
    }
}

/// Settings and provider definitions can contain pairing tokens and API keys.
/// Write a private file alongside the destination and replace it only when complete.
pub(crate) fn write_private(dir: &Path, name: &str, data: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(dir.join(name))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    #[cfg(unix)]
    fn rewriting_preferences_replaces_old_permissions_and_preserves_values() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE);
        std::fs::write(&path, "{}").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let mut settings = Settings::default();
        settings
            .providers
            .entry("codex".into())
            .or_default()
            .env
            .insert("TEST".into(), "fake".into());
        settings.save(dir.path()).unwrap();
        assert_eq!(
            std::fs::metadata(path).unwrap().permissions().mode() & 0o077,
            0
        );
        assert_eq!(
            Settings::load(dir.path()).providers["codex"].env["TEST"],
            "fake"
        );
    }

    use super::*;

    #[test]
    fn a_blank_project_name_goes_back_to_the_folders_own() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::default();
        settings
            .project_names
            .insert("/a".into(), "  Alpha ".into());
        settings.project_names.insert("/b".into(), "   ".into());
        let saved = settings.save(dir.path()).unwrap();
        assert_eq!(
            saved.project_names.get("/a").map(String::as_str),
            Some("Alpha")
        );
        assert!(!saved.project_names.contains_key("/b"));
        assert_eq!(
            Settings::load(dir.path()).project_names,
            saved.project_names
        );
    }

    #[test]
    fn settings_saved_before_the_editor_existed_still_load() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), r#"{"default_agent":"codex"}"#).unwrap();
        let settings = Settings::load(dir.path());
        assert_eq!(settings.default_agent, AgentKind::Codex);
        assert_eq!(settings.editor, Editor::default());
    }

    #[test]
    fn saving_tokens_picks_a_cheap_model_and_low_effort_for_claude_and_codex() {
        let saving = Saving::default();
        for (kind, model) in [
            (AgentKind::Claude, "haiku"),
            (AgentKind::Codex, "gpt-6-luna"),
        ] {
            let choice = saving.choice_for(kind);
            assert_eq!(choice.model.as_deref(), Some(model), "{kind:?}");
            assert_eq!(choice.effort.as_deref(), Some("low"), "{kind:?}");
        }
    }

    #[test]
    fn a_worker_starts_on_its_own_choice_and_falls_back_to_the_general_one() {
        let mut settings = Settings::default();
        settings.claude.effort = Some("high".into());
        // The model is the worker's own; the effort it doesn't set comes from the general one.
        let claude = settings.worker_defaults_for(AgentKind::Claude);
        assert_eq!(claude.model.as_deref(), Some("sonnet"));
        assert_eq!(claude.effort.as_deref(), Some("high"));
        assert_eq!(
            settings.defaults_for(AgentKind::Claude).model,
            None,
            "a task of its own is not changed"
        );
        settings.workers.claude.model = None;
        assert_eq!(settings.worker_defaults_for(AgentKind::Claude).model, None);
        // Agents with no worker setting use the general one.
        settings.opencode.model = Some("x".into());
        assert_eq!(
            settings.worker_defaults_for(AgentKind::OpenCode),
            settings.defaults_for(AgentKind::OpenCode)
        );
    }

    #[test]
    fn the_language_follows_the_system_until_one_is_chosen() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), r#"{"default_agent":"codex"}"#).unwrap();
        let mut settings = Settings::load(dir.path());
        assert_eq!(settings.language, Language::Auto);

        settings.language = Language::PtBr;
        settings.save(dir.path()).unwrap();
        let json = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert!(json.contains(r#""language": "pt-BR""#));
        assert_eq!(Settings::load(dir.path()).language, Language::PtBr);
    }

    #[test]
    fn templates_are_kept_and_older_settings_have_none() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), r#"{"default_agent":"codex"}"#).unwrap();
        let mut settings = Settings::load(dir.path());
        assert!(settings.templates.is_empty());
        settings.templates.push(Template {
            name: "bug".into(),
            text: "Fix it".into(),
            project: None,
        });
        settings.save(dir.path()).unwrap();
        assert_eq!(Settings::load(dir.path()).templates[0].text, "Fix it");
    }

    #[test]
    fn blank_editor_values_are_dropped_on_save() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::default();
        settings.editor.open_command = Some("  zed  ".into());
        settings.editor.server_path = Some("   ".into());
        let saved = settings.save(dir.path()).unwrap();
        assert_eq!(saved.editor.open_command.as_deref(), Some("zed"));
        assert_eq!(saved.editor.server_path, None);
    }

    #[test]
    fn provider_configs_trim_blank_fields_and_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::default();
        settings.providers.insert(
            "codex".into(),
            ProviderConfig {
                enabled: true,
                display_name: Some("  Personal  ".into()),
                show_in_usage: false,
                command: Some("  /usr/local/bin/codex  ".into()),
                config_dir: Some("   ".into()),
                args: vec!["--yolo".into(), "  ".into()],
                env: BTreeMap::from([
                    ("OPENAI_BASE_URL".into(), "https://api.example.com".into()),
                    (" ".into(), "x".into()),
                ]),
            },
        );
        let saved = settings.save(dir.path()).unwrap();
        let codex = &saved.providers["codex"];
        assert_eq!(codex.display_name.as_deref(), Some("Personal"));
        assert_eq!(codex.command.as_deref(), Some("/usr/local/bin/codex"));
        assert_eq!(codex.config_dir, None);
        assert_eq!(codex.args, ["--yolo"]);
        assert_eq!(codex.env.len(), 1);
        assert!(!codex.show_in_usage);
        assert_eq!(Settings::load(dir.path()).providers["codex"], *codex);
    }

    #[test]
    fn project_overrides_inherit_global_settings_and_prune_empty_entries() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings {
            default_agent: AgentKind::Claude,
            ..Default::default()
        };
        settings.claude.model = Some("sonnet".into());
        settings.claude.effort = Some("high".into());
        settings.providers.insert(
            "codex".into(),
            ProviderConfig {
                enabled: true,
                command: Some("/usr/bin/codex".into()),
                env: BTreeMap::from([("BASE".into(), "global".into())]),
                ..ProviderConfig::default()
            },
        );
        settings.project_overrides.insert(
            "/repo/a".into(),
            ProjectSettings {
                default_agent: Some(AgentKind::Codex),
                permission_mode: Some("accept-edits".into()),
                codex: Some(AgentDefaults {
                    model: Some("gpt-5".into()),
                    effort: None,
                }),
                saving_enabled: Some(true),
                providers: BTreeMap::from([(
                    "codex".into(),
                    ProjectProviderOverride {
                        args: vec!["--project-flag".into()],
                        env: BTreeMap::from([("PROJECT_KEY".into(), "1".into())]),
                        ..ProjectProviderOverride::default()
                    },
                )]),
                ..ProjectSettings::default()
            },
        );
        settings
            .project_overrides
            .insert("/repo/empty".into(), ProjectSettings::default());

        let saved = settings.save(dir.path()).unwrap();
        assert!(!saved.project_overrides.contains_key("/repo/empty"));

        let resolved = saved.for_project(Some("/repo/a"));
        assert_eq!(resolved.default_agent, AgentKind::Codex);
        assert_eq!(resolved.codex.model.as_deref(), Some("gpt-5"));
        assert_eq!(resolved.claude.model.as_deref(), Some("sonnet"));
        assert_eq!(resolved.claude.effort.as_deref(), Some("high"));
        assert!(resolved.saving.enabled);
        assert_eq!(
            resolved.providers["codex"].command.as_deref(),
            Some("/usr/bin/codex")
        );
        assert_eq!(resolved.providers["codex"].args, ["--project-flag"]);
        assert_eq!(resolved.providers["codex"].env["BASE"], "global");
        assert_eq!(resolved.providers["codex"].env["PROJECT_KEY"], "1");
        assert_eq!(
            saved.project_permission_mode(Some("/repo/a")).as_deref(),
            Some("accept-edits")
        );
        assert_eq!(
            saved.for_project(Some("/repo/other")).default_agent,
            AgentKind::Claude
        );
    }
}
