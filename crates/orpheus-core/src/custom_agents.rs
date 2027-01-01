//! User-defined CLI agents read from `~/.orpheus/agents/*.toml`.

use std::collections::BTreeMap;
use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CustomAgentDef {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub model_flag: Option<String>,
    pub prompt_flag: Option<String>,
    pub models: Vec<String>,
    pub env: BTreeMap<String, String>,
}

pub fn load_all(dir: &Path) -> Vec<CustomAgentDef> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().is_none_or(|e| e != "toml") {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(mut def) = toml::from_str::<CustomAgentDef>(&raw) else {
            continue;
        };
        if def.id.trim().is_empty()
            && let Some(stem) = path.file_stem().and_then(|s| s.to_str())
        {
            def.id = stem.to_string();
        }
        if def.name.trim().is_empty() {
            def.name = def.id.clone();
        }
        if !def.command.trim().is_empty() {
            out.push(def);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn load_one(dir: &Path, id: &str) -> Result<CustomAgentDef> {
    load_all(dir)
        .into_iter()
        .find(|d| d.id == id)
        .with_context(|| format!("unknown custom agent: {id}"))
}

pub fn save(dir: &Path, mut def: CustomAgentDef) -> Result<CustomAgentDef> {
    let raw_id = if def.id.trim().is_empty() {
        &def.name
    } else {
        &def.id
    };
    let clean_id: String = raw_id
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    anyhow::ensure!(!clean_id.is_empty(), "custom agent id is required");
    anyhow::ensure!(
        !def.command.trim().is_empty(),
        "custom agent command is required"
    );

    def.id = clean_id.clone();
    def.command = def.command.trim().to_string();
    if def.name.trim().is_empty() {
        def.name = clean_id.clone();
    } else {
        def.name = def.name.trim().to_string();
    }
    def.args.retain(|a| !a.trim().is_empty());
    def.models = def
        .models
        .into_iter()
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
        .collect();
    def.model_flag = def
        .model_flag
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    def.prompt_flag = def
        .prompt_flag
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    def.env = def
        .env
        .into_iter()
        .map(|(k, v)| (k.trim().to_string(), v))
        .filter(|(k, _)| !k.is_empty())
        .collect();

    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let toml_text = toml::to_string_pretty(&def).context("serializing custom agent TOML")?;
    crate::settings::write_private(dir, &format!("{clean_id}.toml"), toml_text.as_bytes())
        .with_context(|| format!("saving custom agent {clean_id}"))?;
    Ok(def)
}

pub fn delete(dir: &Path, id: &str) -> Result<()> {
    let clean: String = id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    anyhow::ensure!(!clean.is_empty(), "invalid custom agent id");
    let path = dir.join(format!("{clean}.toml"));
    if path.is_file() {
        std::fs::remove_file(&path).with_context(|| format!("deleting {}", path.display()))?;
    }
    Ok(())
}

pub fn command_and_args(
    def: &CustomAgentDef,
    prompt: &str,
    model: Option<&str>,
) -> (String, Vec<String>) {
    let mut args = def.args.clone();
    if let Some(m) = model.filter(|s| !s.trim().is_empty()) {
        if let Some(flag) = def.model_flag.as_deref().filter(|s| !s.trim().is_empty()) {
            args.push(flag.to_string());
        }
        args.push(m.to_string());
    }
    if !prompt.trim().is_empty() {
        if let Some(flag) = def.prompt_flag.as_deref().filter(|s| !s.trim().is_empty()) {
            args.push(flag.to_string());
            args.push(prompt.to_string());
        } else {
            args.push(prompt.to_string());
        }
    }
    (def.command.clone(), args)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_valid_custom_agent_toml_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("aider.toml"),
            r#"
name = "Aider"
command = "aider"
args = ["--no-auto-commits"]
model_flag = "--model"
models = ["sonnet", "gpt-4o"]
"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("broken.toml"), "not valid = [").unwrap();
        let list = load_all(dir.path());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "aider");
        assert_eq!(list[0].name, "Aider");
        assert_eq!(list[0].command, "aider");
        assert_eq!(list[0].models, ["sonnet", "gpt-4o"]);

        let one = load_one(dir.path(), "aider").unwrap();
        let (prog, argv) = command_and_args(&one, "Fix bug", Some("sonnet"));
        assert_eq!(prog, "aider");
        assert_eq!(argv, ["--no-auto-commits", "--model", "sonnet", "Fix bug"]);
        assert!(load_one(dir.path(), "missing").is_err());
    }

    #[test]
    fn custom_agent_uses_prompt_flag_when_configured() {
        let def = CustomAgentDef {
            id: "qwen".into(),
            name: "Qwen Code".into(),
            command: "qwen".into(),
            args: vec!["--yolo".into()],
            model_flag: Some("--model".into()),
            prompt_flag: Some("-p".into()),
            models: vec![],
            env: BTreeMap::new(),
        };
        let (prog, argv) = command_and_args(&def, "Refactor auth", None);
        assert_eq!(prog, "qwen");
        assert_eq!(argv, ["--yolo", "-p", "Refactor auth"]);
    }

    #[test]
    fn saves_and_deletes_custom_agent_toml() {
        let dir = tempfile::tempdir().unwrap();
        let saved = save(
            dir.path(),
            CustomAgentDef {
                id: "My Goose!".into(),
                name: "Goose CLI".into(),
                command: "goose".into(),
                args: vec!["session".into(), " ".into()],
                model_flag: Some("--model".into()),
                prompt_flag: Some("-p".into()),
                models: vec!["claude-sonnet-4-6".into(), "".into()],
                env: BTreeMap::from([
                    ("OPENROUTER_API_KEY".into(), "sk-test".into()),
                    ("".into(), "drop".into()),
                ]),
            },
        )
        .unwrap();
        assert_eq!(saved.id, "my-goose");
        assert_eq!(saved.args, ["session"]);
        assert_eq!(saved.models, ["claude-sonnet-4-6"]);
        assert_eq!(saved.env.len(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file = std::fs::metadata(dir.path().join("my-goose.toml")).unwrap();
            assert_eq!(file.permissions().mode() & 0o077, 0);
        }
        assert_eq!(load_all(dir.path()).len(), 1);

        delete(dir.path(), "my-goose").unwrap();
        assert!(load_all(dir.path()).is_empty());
    }
}
