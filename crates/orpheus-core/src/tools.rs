//! Which of the programs Orpheus needs are on this machine.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::agent::AgentKind;
use crate::launch::{self, Programs};
use crate::platform;
use crate::settings::Settings;

/// A program asking its version, or the login of `gh`, answers quickly or not at all.
const LIMIT: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tool {
    /// What it is called in the interface: `git`, `claude`…
    pub name: String,
    /// Whether the system finds it.
    pub found: bool,
    /// The first line of `--version`, when it printed one.
    pub version: Option<String>,
    /// Only for `gh`: whether it is logged in to GitHub.
    pub signed_in: Option<bool>,
}

/// The programs Orpheus runs, looked for the way an agent would be started:
/// the path the user set in the settings, or else `PATH`.
pub fn check(programs: &Programs) -> Vec<Tool> {
    let wanted = [
        ("git", "git"),
        ("gh", programs.gh.as_str()),
        ("claude", programs.claude.as_str()),
        ("codex", programs.codex.as_str()),
        ("opencode", programs.opencode.as_str()),
        ("antigravity", programs.antigravity.as_str()),
    ];
    wanted
        .into_iter()
        .map(|(name, program)| {
            let path = platform::resolve_program(program);
            let version = path.as_deref().and_then(version_of);
            let signed_in = path.as_deref().and_then(|p| match name {
                "gh" => Some(succeeds(p, &["auth", "status"])),
                "antigravity" => Some(succeeds(p, &["models"])),
                _ => None,
            });
            Tool {
                name: name.into(),
                found: path.is_some(),
                version,
                signed_in,
            }
        })
        .collect()
}

fn version_of(program: &Path) -> Option<String> {
    let out = crate::models::capture(
        &program.to_string_lossy(),
        &["--version"],
        "",
        &std::env::temp_dir(),
        LIMIT,
    )
    .ok()?;
    let line = out.lines().next()?.trim();
    (!line.is_empty()).then(|| line.chars().take(80).collect())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderDiagnostic {
    pub provider: String,
    pub account: Option<String>,
    pub enabled: bool,
    pub command: String,
    pub resolved_path: Option<String>,
    pub config_dir: Option<String>,
    pub config_dir_exists: bool,
    pub version: Option<String>,
    pub latency_ms: u64,
    pub auth_ok: Option<bool>,
    pub catalog_source: String,
    pub catalog_count: usize,
    pub issues: Vec<String>,
    pub suggestions: Vec<String>,
}

/// Runs a live diagnostic probe for `kind` (optionally scoped to `account`) and returns
/// binary resolution, version, config directory status, auth check, catalog probe, and fixes.
pub fn diagnose_provider(
    kind: AgentKind,
    account: Option<&str>,
    settings: &Settings,
    programs: &Programs,
    data_dir: &Path,
) -> ProviderDiagnostic {
    let started = Instant::now();
    let enabled = settings.enabled(kind, account);
    let mut issues = Vec::new();
    let mut suggestions = Vec::new();

    if !enabled {
        issues.push("Provider is currently disabled in Settings.".into());
        suggestions.push("Enable the provider toggle to launch tasks with it.".into());
    }

    let cfg = settings.provider(kind, account).ok();
    let configured_programs =
        programs.configured(kind, cfg.as_ref().and_then(|c| c.command.as_deref()));
    let command = match kind {
        AgentKind::Claude => configured_programs.claude.clone(),
        AgentKind::Codex => configured_programs.codex.clone(),
        AgentKind::OpenCode => configured_programs.opencode.clone(),
        AgentKind::Antigravity => configured_programs.antigravity.clone(),
        AgentKind::Shell => configured_programs.shell.clone(),
    };
    let resolved = platform::resolve_program(&command);
    if resolved.is_none() {
        issues.push(format!(
            "Executable '{command}' was not found on PATH or at that path."
        ));
        suggestions.push(match kind {
            AgentKind::Claude => "Install Claude Code (`npm i -g @anthropic-ai/claude-code`) or set its path under Launch settings.".into(),
            AgentKind::Codex => "Install Codex (`npm i -g @openai/codex`) or set its path under Launch settings.".into(),
            AgentKind::OpenCode => "Install OpenCode from opencode.ai or set its binary path under Launch settings.".into(),
            AgentKind::Antigravity => "Install Antigravity (`agy`) or set its binary path under Launch settings.".into(),
            AgentKind::Shell => "Configure a valid shell path.".into(),
        });
    }

    let config_dir = cfg.as_ref().and_then(|c| c.config_dir.clone());
    let config_dir_exists = config_dir.as_deref().is_some_and(|d| Path::new(d).is_dir());
    if let Some(dir) = &config_dir
        && !config_dir_exists
    {
        issues.push(format!("Configured folder '{dir}' does not exist yet."));
        suggestions.push("Click Sign in to initialize this account profile folder.".into());
    }

    let version = resolved.as_deref().and_then(version_of);
    if resolved.is_some() && version.is_none() {
        issues.push(format!(
            "'{command} --version' did not return version output."
        ));
        suggestions
            .push("Verify the binary is executable and matches the expected provider CLI.".into());
    }

    let mut env: Vec<(String, String)> = cfg
        .as_ref()
        .map(|c| c.env.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
        .unwrap_or_default();
    env.extend(launch::account_environment(
        kind,
        config_dir.as_deref().map(Path::new),
    ));

    let auth_ok = resolved.as_deref().and_then(|p| match kind {
        AgentKind::Antigravity => Some(succeeds_with_env(p, &["models"], &env)),
        AgentKind::OpenCode => Some(succeeds_with_env(p, &["models"], &env)),
        AgentKind::Codex => Some(
            succeeds_with_env(p, &["login", "status"], &env)
                || env
                    .iter()
                    .any(|(k, v)| k == "OPENAI_API_KEY" && !v.is_empty()),
        ),
        AgentKind::Claude => {
            let has_key = env
                .iter()
                .any(|(k, v)| k == "ANTHROPIC_API_KEY" && !v.is_empty());
            let home = config_dir
                .as_deref()
                .map(PathBuf::from)
                .or_else(|| platform::home_dir().map(|h| h.join(".claude")));
            let has_creds = home.is_some_and(|d| {
                d.join(".credentials.json").exists() || d.join("credentials.json").exists()
            });
            Some(has_key || has_creds)
        }
        AgentKind::Shell => None,
    });
    if auth_ok == Some(false) {
        issues.push("Provider credentials were not detected for this profile.".into());
        suggestions
            .push("Use Sign in or add an API key in Environment variables / Secrets.".into());
    }

    let catalog = if enabled && resolved.is_some() {
        crate::models::list_with_environment(kind, &configured_programs, data_dir, &env)
    } else {
        crate::models::built_in(kind)
    };
    if let Some(prob) = catalog.problem {
        issues.push(format!("Model discovery issue: {prob}"));
    }

    ProviderDiagnostic {
        provider: kind.key().to_string(),
        account: account.map(str::to_string),
        enabled,
        command,
        resolved_path: resolved.map(|p| p.to_string_lossy().into_owned()),
        config_dir,
        config_dir_exists,
        version,
        latency_ms: started.elapsed().as_millis() as u64,
        auth_ok,
        catalog_source: match catalog.source {
            crate::models::Source::Cli => "cli".into(),
            crate::models::Source::BuiltIn => "built_in".into(),
            crate::models::Source::Missing => "missing".into(),
        },
        catalog_count: catalog.models.len(),
        issues,
        suggestions,
    }
}

/// Whether the program runs `args` and exits with success within the limit.
fn succeeds(program: &Path, args: &[&str]) -> bool {
    succeeds_with_env(program, args, &[])
}

fn succeeds_with_env(program: &Path, args: &[&str], env: &[(String, String)]) -> bool {
    let (target, leading) = platform::launch_target(&program.to_string_lossy());
    let mut cmd = std::process::Command::new(target);
    cmd.args(leading)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for (k, v) in env {
        cmd.env(k, v);
    }
    let spawned = platform::spawn_tree(&mut cmd);
    let Ok((mut child, tree)) = spawned else {
        return false;
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if started.elapsed() < LIMIT => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                tree.kill(&mut child);
                return false;
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::test_support::script;

    fn programs(dir: &Path) -> Programs {
        let ok = dir.join("claude");
        script(
            &ok,
            "#!/bin/sh\necho 'claude 9.9.9 (test)'\necho second line\n",
        );
        let gh = dir.join("gh");
        script(&gh, "#!/bin/sh\n[ \"$1\" = auth ] && exit 1\nexit 0\n");
        let agy = dir.join("agy");
        script(
            &agy,
            "#!/bin/sh\n[ \"$1\" = models ] && exit 1\necho '1.6.7'\n",
        );
        Programs {
            claude: ok.to_string_lossy().into_owned(),
            gh: gh.to_string_lossy().into_owned(),
            antigravity: agy.to_string_lossy().into_owned(),
            codex: dir.join("missing").to_string_lossy().into_owned(),
            ..Programs::default()
        }
    }

    #[test]
    fn it_tells_what_is_installed_and_what_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let tools = check(&programs(dir.path()));
        let get = |name: &str| tools.iter().find(|t| t.name == name).unwrap();
        assert!(get("claude").found);
        assert_eq!(
            get("claude").version.as_deref(),
            Some("claude 9.9.9 (test)")
        );
        assert!(get("antigravity").found);
        assert_eq!(get("antigravity").version.as_deref(), Some("1.6.7"));
        assert_eq!(get("antigravity").signed_in, Some(false));
        assert!(!get("codex").found);
        assert_eq!(get("codex").version, None);
        assert_eq!(get("codex").signed_in, None);
    }

    #[test]
    fn gh_says_whether_it_is_signed_in() {
        let dir = tempfile::tempdir().unwrap();
        let tools = check(&programs(dir.path()));
        let gh = tools.iter().find(|t| t.name == "gh").unwrap();
        assert!(gh.found);
        // The script fails `auth status`.
        assert_eq!(gh.signed_in, Some(false));
    }

    #[test]
    fn diagnose_provider_reports_missing_and_healthy_profiles() {
        let dir = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let profile_dir = dir.path().join("codex-work");
        std::fs::create_dir_all(&profile_dir).unwrap();
        let p = programs(dir.path());
        let mut settings = Settings::default();
        settings.accounts.push(crate::settings::AccountProfile {
            id: "codex-work".into(),
            provider: AgentKind::Codex,
            label: "Work".into(),
            config_dir: profile_dir.to_string_lossy().into_owned(),
        });

        let missing = diagnose_provider(
            AgentKind::Codex,
            Some("codex-work"),
            &settings,
            &p,
            data.path(),
        );
        assert!(missing.resolved_path.is_none());
        assert!(missing.config_dir_exists);
        assert!(!missing.issues.is_empty());

        let fake_codex = dir.path().join("codex-ok");
        script(&fake_codex, "#!/bin/sh\necho 'codex 1.2.3'\n");
        let p_ok = Programs {
            codex: fake_codex.to_string_lossy().into_owned(),
            ..p
        };
        let healthy = diagnose_provider(
            AgentKind::Codex,
            Some("codex-work"),
            &settings,
            &p_ok,
            data.path(),
        );
        assert!(healthy.resolved_path.is_some());
        assert_eq!(healthy.version.as_deref(), Some("codex 1.2.3"));
        assert_eq!(healthy.auth_ok, Some(true));
    }
}
