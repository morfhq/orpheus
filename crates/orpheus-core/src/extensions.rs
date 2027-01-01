//! Orpheus-managed MCP servers and Skills across providers and projects.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::secrets;
use crate::settings::write_private;

const MCP_FILE: &str = "mcp_servers.json";
const DISABLED_SKILLS_FILE: &str = "disabled_skills.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct McpServerDef {
    pub id: String,
    pub name: String,
    /// `"stdio"` or `"http"`.
    pub transport: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub url: Option<String>,
    pub env: BTreeMap<String, String>,
    pub headers: BTreeMap<String, String>,
    /// Optional command run in a terminal to authenticate (e.g. `npx @mcp/server login`).
    pub auth_command: Option<String>,
    pub enabled: bool,
    /// Optional project scope; `None` applies to all projects.
    pub project: Option<String>,
}

impl Default for McpServerDef {
    fn default() -> Self {
        McpServerDef {
            id: String::new(),
            name: String::new(),
            transport: "stdio".into(),
            command: None,
            args: Vec::new(),
            url: None,
            env: BTreeMap::new(),
            headers: BTreeMap::new(),
            auth_command: None,
            enabled: true,
            project: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedMcpServer {
    pub def: McpServerDef,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SkillDef {
    pub id: String,
    pub name: String,
    pub description: String,
    pub content: String,
    /// `"orpheus"` (global) or `"project"`.
    pub scope: String,
    pub path: String,
    pub enabled: bool,
}

fn slug(raw: &str) -> Result<String> {
    let out: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let out = out
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    ensure!(!out.is_empty(), "Enter a valid identifier");
    Ok(out)
}

fn opt_text(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

pub fn list_mcp(data_dir: &Path) -> Result<Vec<McpServerDef>> {
    let path = data_dir.join(MCP_FILE);
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).context("reading MCP configuration"),
    };
    let mut items: Vec<McpServerDef> =
        serde_json::from_str(&raw).context("parsing MCP configuration")?;
    items.sort_by_key(|a| a.name.to_lowercase());
    Ok(items)
}

fn write_mcp(data_dir: &Path, items: &[McpServerDef]) -> Result<()> {
    std::fs::create_dir_all(data_dir)?;
    write_private(data_dir, MCP_FILE, &serde_json::to_vec_pretty(items)?)
        .context("writing MCP configuration")
}

pub fn save_mcp(data_dir: &Path, mut def: McpServerDef) -> Result<McpServerDef> {
    def.name = def.name.trim().to_string();
    ensure!(!def.name.is_empty(), "Enter an MCP server name");
    let creating = def.id.trim().is_empty();
    let raw_id = if creating {
        def.name.clone()
    } else {
        def.id.clone()
    };
    def.id = slug(&raw_id)?;
    def.transport = match def.transport.trim().to_lowercase().as_str() {
        "http" | "sse" => "http".into(),
        _ => "stdio".into(),
    };
    def.command = opt_text(def.command);
    def.url = opt_text(def.url);
    def.auth_command = opt_text(def.auth_command);
    def.project = opt_text(def.project);
    def.args.retain(|a| !a.trim().is_empty());
    def.env.retain(|k, _| !k.trim().is_empty());
    def.headers.retain(|k, _| !k.trim().is_empty());
    if def.transport == "stdio" {
        ensure!(
            def.command.is_some(),
            "Enter a command for stdio MCP server"
        );
    } else {
        ensure!(def.url.is_some(), "Enter a URL for HTTP MCP server");
    }

    let mut list = list_mcp(data_dir)?;
    if creating {
        ensure!(
            !list.iter().any(
                |item| item.project == def.project && item.name.eq_ignore_ascii_case(&def.name)
            ),
            "A server with this name already exists here. Edit the existing server."
        );
        let base = def.id.clone();
        let mut suffix = 2;
        while list.iter().any(|item| item.id == def.id) {
            def.id = format!("{base}-{suffix}");
            suffix += 1;
        }
    }
    if let Some(slot) = list.iter_mut().find(|item| item.id == def.id) {
        ensure!(
            slot.project == def.project,
            "Server belongs to a different project"
        );
        *slot = def.clone();
    } else {
        list.push(def.clone());
    }
    write_mcp(data_dir, &list)?;
    Ok(def)
}

pub fn delete_mcp(data_dir: &Path, id: &str) -> Result<()> {
    let id = slug(id)?;
    let mut list = list_mcp(data_dir)?;
    let before = list.len();
    list.retain(|item| item.id != id);
    ensure!(list.len() != before, "MCP server '{id}' was not found");
    write_mcp(data_dir, &list)
}

pub fn toggle_mcp(data_dir: &Path, id: &str, enabled: bool) -> Result<McpServerDef> {
    let id = slug(id)?;
    let mut list = list_mcp(data_dir)?;
    let item = list
        .iter_mut()
        .find(|item| item.id == id)
        .context("MCP server not found")?;
    item.enabled = enabled;
    let updated = item.clone();
    write_mcp(data_dir, &list)?;
    Ok(updated)
}

/// Resolves enabled MCP servers for `project`, interpolating `{{secret:NAME}}`.
pub fn resolve_mcp(data_dir: &Path, project: Option<&str>) -> Result<Vec<McpServerDef>> {
    let list = list_mcp(data_dir)?;
    let mut resolved = Vec::new();
    for mut item in list {
        if !item.enabled {
            continue;
        }
        if let Some(scope) = &item.project
            && project != Some(scope.as_str())
        {
            continue;
        }
        let vault = secrets::resolve_map(data_dir, project, Some(&item.id))?;
        if let Some(url) = &item.url {
            item.url = Some(secrets::interpolate(url, &vault)?);
        }
        for val in item.env.values_mut() {
            *val = secrets::interpolate(val, &vault)?;
        }
        for val in item.headers.values_mut() {
            *val = secrets::interpolate(val, &vault)?;
        }
        resolved.push(item);
    }
    Ok(resolved)
}

fn load_disabled_skills(data_dir: &Path) -> Result<BTreeSet<String>> {
    let path = data_dir.join(DISABLED_SKILLS_FILE);
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeSet::new()),
        Err(e) => return Err(e).context("reading disabled skills"),
    };
    serde_json::from_str(&raw).context("parsing disabled skills")
}

fn save_disabled_skills(data_dir: &Path, disabled: &BTreeSet<String>) -> Result<()> {
    std::fs::create_dir_all(data_dir)?;
    write_private(
        data_dir,
        DISABLED_SKILLS_FILE,
        &serde_json::to_vec_pretty(disabled)?,
    )
    .context("writing disabled skills")
}

fn global_skills_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("skills")
}

fn project_skills_dir(project: &str) -> PathBuf {
    Path::new(project).join(".agents").join("skills")
}

fn parse_skill_md(raw: &str, fallback_name: &str) -> (String, String, String) {
    let mut name = fallback_name.to_string();
    let mut description = String::new();
    let mut body = raw.to_string();
    if let Some(rest) = raw.strip_prefix("---\n")
        && let Some(end) = rest.find("\n---")
    {
        let fm = &rest[..end];
        for line in fm.lines() {
            if let Some((k, v)) = line.split_once(':') {
                let val = v.trim().trim_matches('"').trim_matches('\'');
                match k.trim() {
                    "name" if !val.is_empty() => name = val.to_string(),
                    "description" => description = val.to_string(),
                    _ => {}
                }
            }
        }
        body = rest[end + 4..].trim_start_matches('\n').to_string();
    }
    (name, description, body)
}

fn read_skills_dir(dir: &Path, scope: &str, disabled: &BTreeSet<String>) -> Vec<SkillDef> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let skill_dir = entry.path();
        if !skill_dir.is_dir() {
            continue;
        }
        let Some(id) = entry.file_name().to_str().map(String::from) else {
            continue;
        };
        let file = skill_dir.join("SKILL.md");
        let Ok(raw) = std::fs::read_to_string(&file) else {
            continue;
        };
        let (name, description, content) = parse_skill_md(&raw, &id);
        let key = format!("{scope}:{id}");
        out.push(SkillDef {
            id,
            name,
            description,
            content,
            scope: scope.to_string(),
            path: file.to_string_lossy().into_owned(),
            enabled: !disabled.contains(&key),
        });
    }
    out
}

pub fn list_skills(data_dir: &Path, project: Option<&str>) -> Result<Vec<SkillDef>> {
    let disabled = load_disabled_skills(data_dir)?;
    let mut skills = read_skills_dir(&global_skills_dir(data_dir), "orpheus", &disabled);
    if let Some(proj) = project {
        skills.extend(read_skills_dir(
            &project_skills_dir(proj),
            "project",
            &disabled,
        ));
    }
    skills.sort_by_key(|a| a.name.to_lowercase());
    Ok(skills)
}

pub fn save_skill(
    data_dir: &Path,
    name: &str,
    description: &str,
    content: &str,
    project: Option<&str>,
) -> Result<SkillDef> {
    let clean_name = name.trim();
    ensure!(!clean_name.is_empty(), "Enter a skill name");
    ensure!(
        !content.trim().is_empty(),
        "Enter skill instructions (SKILL.md content)"
    );
    let id = slug(clean_name)?;
    let (scope, base_dir) = match project.map(str::trim).filter(|s| !s.is_empty()) {
        Some(proj) => ("project", project_skills_dir(proj)),
        None => ("orpheus", global_skills_dir(data_dir)),
    };
    let dir = base_dir.join(&id);
    std::fs::create_dir_all(&dir)?;
    let file = dir.join("SKILL.md");
    let clean_desc = description.trim();
    let escaped_name = clean_name.replace('"', "\\\"");
    let escaped_desc = clean_desc.replace('"', "\\\"");
    let markdown = format!(
        "---\nname: \"{escaped_name}\"\ndescription: \"{escaped_desc}\"\n---\n\n{}",
        content.trim()
    );
    std::fs::write(&file, markdown)?;
    let disabled = load_disabled_skills(data_dir)?;
    let key = format!("{scope}:{id}");
    Ok(SkillDef {
        id,
        name: clean_name.to_string(),
        description: clean_desc.to_string(),
        content: content.trim().to_string(),
        scope: scope.to_string(),
        path: file.to_string_lossy().into_owned(),
        enabled: !disabled.contains(&key),
    })
}

pub fn delete_skill(data_dir: &Path, id: &str, project: Option<&str>) -> Result<()> {
    let id = slug(id)?;
    let dir = match project.map(str::trim).filter(|s| !s.is_empty()) {
        Some(proj) => project_skills_dir(proj).join(&id),
        None => global_skills_dir(data_dir).join(&id),
    };
    ensure!(dir.is_dir(), "Skill '{id}' was not found");
    std::fs::remove_dir_all(&dir).context("removing skill directory")?;
    let mut disabled = load_disabled_skills(data_dir)?;
    let scope = if project.is_some_and(|s| !s.trim().is_empty()) {
        "project"
    } else {
        "orpheus"
    };
    if disabled.remove(&format!("{scope}:{id}")) {
        save_disabled_skills(data_dir, &disabled)?;
    }
    Ok(())
}

pub fn toggle_skill(data_dir: &Path, id: &str, scope: &str, enabled: bool) -> Result<()> {
    let id = slug(id)?;
    let mut disabled = load_disabled_skills(data_dir)?;
    let key = format!("{scope}:{id}");
    if enabled {
        disabled.remove(&key);
    } else {
        disabled.insert(key);
    }
    save_disabled_skills(data_dir, &disabled)
}

/// Builds a concise prompt section for enabled Orpheus skills.
pub fn skills_prompt(data_dir: &Path, project: Option<&str>) -> Option<String> {
    let skills = list_skills(data_dir, project).ok()?;
    let active: Vec<_> = skills.into_iter().filter(|s| s.enabled).collect();
    if active.is_empty() {
        return None;
    }
    let mut out = String::from("<orpheus_skills>\n");
    for s in active {
        out.push_str(&format!("## {}\n", s.name));
        if !s.description.is_empty() {
            out.push_str(&format!("{}\n\n", s.description));
        }
        out.push_str(&s.content);
        out.push_str("\n\n");
    }
    out.push_str("</orpheus_skills>");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_new_entries_and_edits_preserve_other_scopes() {
        let dir = tempfile::tempdir().unwrap();
        let server = McpServerDef {
            name: "Build".into(),
            command: Some("build".into()),
            ..Default::default()
        };
        let global = save_mcp(dir.path(), server.clone()).unwrap();
        assert!(save_mcp(dir.path(), server.clone()).is_err());
        let mut local = save_mcp(
            dir.path(),
            McpServerDef {
                project: Some("/repo".into()),
                ..server
            },
        )
        .unwrap();
        assert_ne!(global.id, local.id);
        local.env.insert("ONE".into(), "alpha=1".into());
        local.env.insert("TWO".into(), "{{secret:KEY}}".into());
        save_mcp(dir.path(), local.clone()).unwrap();
        let all = list_mcp(dir.path()).unwrap();
        assert_eq!(all.len(), 2);
        assert!(all.contains(&global) && all.contains(&local));
        local.id = global.id;
        assert!(save_mcp(dir.path(), local).is_err());
    }

    #[test]
    fn mcp_servers_save_toggle_resolve_secrets_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        secrets::set_secret(dir.path(), "MCP_KEY", "s3cr3t-val", "", vec![]).unwrap();

        let saved = save_mcp(
            dir.path(),
            McpServerDef {
                name: "Linear MCP".into(),
                transport: "http".into(),
                url: Some("https://mcp.example.com".into()),
                headers: BTreeMap::from([(
                    "Authorization".into(),
                    "Bearer {{secret:MCP_KEY}}".into(),
                )]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved.id, "linear-mcp");
        assert!(saved.enabled);

        let resolved = resolve_mcp(dir.path(), None).unwrap();
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].headers["Authorization"], "Bearer s3cr3t-val");

        toggle_mcp(dir.path(), "linear-mcp", false).unwrap();
        assert!(resolve_mcp(dir.path(), None).unwrap().is_empty());

        delete_mcp(dir.path(), "linear-mcp").unwrap();
        assert!(list_mcp(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn skills_save_toggle_inject_prompt_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let proj = tempfile::tempdir().unwrap();
        let saved = save_skill(
            dir.path(),
            "Code Review",
            "Check edge cases first",
            "Always read the full diff before approving.",
            Some(&proj.path().to_string_lossy()),
        )
        .unwrap();
        assert_eq!(saved.id, "code-review");
        assert_eq!(saved.scope, "project");
        assert!(Path::new(&saved.path).exists());

        let prompt = skills_prompt(dir.path(), Some(&proj.path().to_string_lossy())).unwrap();
        assert!(prompt.contains("Always read the full diff"));

        toggle_skill(dir.path(), "code-review", "project", false).unwrap();
        assert!(skills_prompt(dir.path(), Some(&proj.path().to_string_lossy())).is_none());

        delete_skill(
            dir.path(),
            "code-review",
            Some(&proj.path().to_string_lossy()),
        )
        .unwrap();
        assert!(
            list_skills(dir.path(), Some(&proj.path().to_string_lossy()))
                .unwrap()
                .is_empty()
        );
    }
}
