//! User-defined CLI agents read from `~/.orpheus/agents/*.toml`.

use std::path::Path;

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
    }
}
