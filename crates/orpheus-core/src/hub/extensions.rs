//! Hub methods and launch integration for MCP servers, Skills, and Secrets.

use std::collections::BTreeMap;

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

use super::*;
use crate::extensions::{self, McpServerDef, SkillDef};
use crate::secrets::{self, SecretFinding, SecretMeta};
use crate::settings::write_private;

impl Hub {
    pub fn list_secrets(&self) -> Result<Vec<SecretMeta>> {
        // The tokens of the issue trackers are managed where those are connected.
        let mut list = secrets::list_secrets(&self.config.data_dir)?;
        list.retain(|s| !s.scopes.iter().any(|scope| scope.starts_with("tracker:")));
        Ok(list)
    }

    pub fn set_secret(
        &self,
        name: &str,
        value: &str,
        description: &str,
        scopes: Vec<String>,
    ) -> Result<SecretMeta> {
        secrets::set_secret(&self.config.data_dir, name, value, description, scopes)
    }

    pub fn save_scoped_secret(
        &self,
        name: &str,
        value: &str,
        description: &str,
        scopes: Vec<String>,
        replace: Option<&str>,
    ) -> Result<SecretMeta> {
        secrets::save_secret(
            &self.config.data_dir,
            name,
            value,
            description,
            scopes,
            replace,
        )
    }

    pub fn delete_scoped_secret(&self, name: &str, id: &str) -> Result<()> {
        secrets::delete_record(&self.config.data_dir, name, Some(id))
    }

    pub fn delete_secret(&self, name: &str) -> Result<()> {
        secrets::delete_secret(&self.config.data_dir, name)
    }

    pub fn detect_secrets(&self, text: &str, project: Option<&str>) -> Result<Vec<SecretFinding>> {
        let known = secrets::resolve_map(&self.config.data_dir, project, None)?;
        Ok(secrets::detect(text, &known))
    }

    pub fn provide_secret(
        self: &Arc<Self>,
        id: &str,
        name: &str,
        value: &str,
        description: &str,
        _notify: bool, // Kept for older clients. Saving must never act as a user message.
    ) -> Result<SecretMeta> {
        let agent = self.agent(id)?;
        let meta = secrets::set_secret(
            &self.config.data_dir,
            name,
            value,
            description,
            vec![format!("project:{}", agent.project)],
        )?;
        Ok(meta)
    }

    pub fn list_mcp(&self) -> Result<Vec<McpServerDef>> {
        extensions::list_mcp(&self.config.data_dir)
    }

    pub fn save_mcp(&self, def: McpServerDef) -> Result<McpServerDef> {
        extensions::save_mcp(&self.config.data_dir, def)
    }

    pub fn delete_mcp(&self, id: &str) -> Result<()> {
        extensions::delete_mcp(&self.config.data_dir, id)
    }

    pub fn toggle_mcp(&self, id: &str, enabled: bool) -> Result<McpServerDef> {
        extensions::toggle_mcp(&self.config.data_dir, id, enabled)
    }

    pub fn auth_mcp(self: &Arc<Self>, id: &str) -> Result<ProjectTerminal> {
        let servers = extensions::list_mcp(&self.config.data_dir)?;
        let server = servers
            .into_iter()
            .find(|s| s.id == id)
            .context("MCP server not found")?;
        let auth_cmd = server
            .auth_command
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .context("This MCP server has no authentication command configured")?;
        let vault = secrets::resolve_map(
            &self.config.data_dir,
            server.project.as_deref(),
            Some(&server.id),
        )?;
        let mut env = Vec::new();
        for (k, v) in server.env {
            env.push((k, secrets::interpolate(&v, &vault)?));
        }
        let cwd = server
            .project
            .as_deref()
            .filter(|p| Path::new(p).is_dir())
            .map(str::to_string)
            .or_else(|| {
                crate::platform::home_dir()
                    .filter(|d| d.is_dir())
                    .map(|p| p.to_string_lossy().into_owned())
            })
            .unwrap_or_else(|| self.config.data_dir.to_string_lossy().into_owned());

        let mut open = self.terminals.lock().unwrap();
        if self.closing.load(Ordering::Relaxed) {
            bail!("Orpheus is shutting down");
        }
        let info = ProjectTerminal {
            id: uuid::Uuid::new_v4().to_string(),
            project: cwd.clone(),
            name: format!("MCP auth · {}", server.name),
        };
        let (weak, term_id) = (Arc::downgrade(self), info.id.clone());
        let args = if cfg!(windows) {
            vec!["/C".into(), auth_cmd.to_string()]
        } else {
            vec!["-c".into(), auth_cmd.to_string()]
        };
        let program = if cfg!(windows) {
            "cmd"
        } else {
            self.config.programs.shell.as_str()
        };
        let pty = Pty::spawn(
            Spawn {
                program,
                args: &args,
                cwd: &cwd,
                env: &env,
            },
            || {},
            move |_| {
                if let Some(hub) = weak.upgrade() {
                    hub.forget_terminal(&term_id);
                }
            },
        )?;
        open.insert(
            info.id.clone(),
            super::terminals::OpenTerminal {
                info: info.clone(),
                pty,
            },
        );
        self.emit(HubEvent::TerminalOpened {
            terminal: info.clone(),
        });
        Ok(info)
    }

    pub fn list_skills(&self, project: Option<&str>) -> Result<Vec<SkillDef>> {
        extensions::list_skills(&self.config.data_dir, project)
    }

    pub fn save_skill(
        &self,
        name: &str,
        description: &str,
        content: &str,
        project: Option<&str>,
    ) -> Result<SkillDef> {
        extensions::save_skill(&self.config.data_dir, name, description, content, project)
    }

    pub fn delete_skill(&self, id: &str, project: Option<&str>) -> Result<()> {
        extensions::delete_skill(&self.config.data_dir, id, project)
    }

    pub fn toggle_skill(&self, id: &str, scope: &str, enabled: bool) -> Result<()> {
        extensions::toggle_skill(&self.config.data_dir, id, scope, enabled)
    }

    /// Resolves scoped secrets and interpolates `{{secret:NAME}}` in provider env values.
    pub(super) fn resolved_secret_env(
        &self,
        agent: &Agent,
        cfg_env: &BTreeMap<String, String>,
    ) -> Result<Vec<(String, String)>> {
        let vault = secrets::resolve_map(&self.config.data_dir, Some(&agent.project), None)?;
        let mut out: Vec<(String, String)> =
            vault.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        for (k, v) in cfg_env {
            let resolved = secrets::interpolate(v, &vault)?;
            if let Some(slot) = out.iter_mut().find(|(ek, _)| ek == k) {
                slot.1 = resolved;
            } else {
                out.push((k.clone(), resolved));
            }
        }
        Ok(out)
    }

    /// Prepares provider-specific MCP config files / CLI flags for `agent`.
    pub(super) fn prepare_mcp_launch(
        &self,
        agent: &Agent,
        provider_env: &[(String, String)],
    ) -> Result<Vec<String>> {
        let servers = extensions::resolve_mcp(&self.config.data_dir, Some(&agent.project))?;
        if servers.is_empty() {
            return Ok(Vec::new());
        }
        match agent.kind {
            AgentKind::Claude => {
                let mut map = serde_json::Map::new();
                for s in servers {
                    let entry = if s.transport == "http" {
                        json!({
                            "type": "http",
                            "url": s.url.unwrap_or_default(),
                            "headers": s.headers,
                        })
                    } else {
                        json!({
                            "command": s.command.unwrap_or_default(),
                            "args": s.args,
                            "env": s.env,
                        })
                    };
                    map.insert(s.id, entry);
                }
                let name = format!("mcp-{}.json", agent.id);
                let payload = serde_json::to_vec_pretty(&json!({ "mcpServers": map }))?;
                write_private(&self.config.data_dir, &name, &payload)?;
                let path = self.config.data_dir.join(name);
                Ok(vec![
                    "--mcp-config".into(),
                    path.to_string_lossy().into_owned(),
                ])
            }
            AgentKind::Codex => {
                let mut args = Vec::new();
                for s in servers {
                    if s.transport == "http" {
                        if let Some(url) = s.url {
                            args.push("-c".into());
                            args.push(format!("mcp_servers.{}.url={}", s.id, json!(url)));
                        }
                    } else {
                        if let Some(cmd) = s.command {
                            args.push("-c".into());
                            args.push(format!("mcp_servers.{}.command={}", s.id, json!(cmd)));
                        }
                        if !s.args.is_empty() {
                            args.push("-c".into());
                            args.push(format!("mcp_servers.{}.args={}", s.id, json!(s.args)));
                        }
                        if !s.env.is_empty() {
                            args.push("-c".into());
                            args.push(format!("mcp_servers.{}.env={}", s.id, json!(s.env)));
                        }
                    }
                }
                Ok(args)
            }
            AgentKind::OpenCode => {
                if let Some((_, cfg_path)) =
                    provider_env.iter().find(|(k, _)| k == "OPENCODE_CONFIG")
                    && let Ok(raw) = std::fs::read_to_string(cfg_path)
                    && let Ok(mut doc) = serde_json::from_str::<Value>(&raw)
                {
                    let mut map = serde_json::Map::new();
                    for s in servers {
                        let entry = if s.transport == "http" {
                            json!({
                                "type": "remote",
                                "url": s.url.unwrap_or_default(),
                                "headers": s.headers,
                            })
                        } else {
                            let mut cmd = Vec::new();
                            if let Some(c) = s.command {
                                cmd.push(c);
                            }
                            cmd.extend(s.args);
                            json!({
                                "type": "local",
                                "command": cmd,
                                "environment": s.env,
                            })
                        };
                        map.insert(s.id, entry);
                    }
                    doc["mcp"] = Value::Object(map);
                    if let Some(parent) = Path::new(cfg_path).parent()
                        && let Some(file) = Path::new(cfg_path).file_name().and_then(|n| n.to_str())
                    {
                        write_private(parent, file, &serde_json::to_vec_pretty(&doc)?)?;
                    }
                }
                Ok(Vec::new())
            }
            AgentKind::Antigravity => {
                if let Some((_, home)) = provider_env.iter().find(|(k, _)| k == "ANTIGRAVITY_HOME")
                {
                    let dir = Path::new(home).join(".gemini/antigravity");
                    std::fs::create_dir_all(&dir)?;
                    let mut map = serde_json::Map::new();
                    for s in servers {
                        let entry = if s.transport == "http" {
                            json!({
                                "serverUrl": s.url.unwrap_or_default(),
                                "headers": s.headers,
                            })
                        } else {
                            json!({
                                "command": s.command.unwrap_or_default(),
                                "args": s.args,
                                "env": s.env,
                            })
                        };
                        map.insert(s.id, entry);
                    }
                    write_private(
                        &dir,
                        "mcp_config.json",
                        &serde_json::to_vec_pretty(&json!({ "mcpServers": map }))?,
                    )?;
                }
                Ok(Vec::new())
            }
            AgentKind::Shell => Ok(Vec::new()),
        }
    }
}
