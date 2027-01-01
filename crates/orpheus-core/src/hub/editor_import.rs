//! Discover and import editor preferences from Zed, VS Code, Cursor,
//! VSCodium, Windsurf, Antigravity, Sublime Text, and Helix configs.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde_json::Value;

use super::Hub;
use crate::platform;
use crate::settings::Settings;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ImportedEditorPreview {
    pub font_family: Option<String>,
    pub font_size: Option<u8>,
    pub tab_size: Option<u8>,
    pub insert_spaces: Option<bool>,
    pub word_wrap: Option<bool>,
    pub relative_line_numbers: Option<bool>,
    pub format_on_save: Option<bool>,
    pub vim_mode: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportableEditor {
    pub id: String,
    pub name: String,
    pub config_path: String,
    pub command: String,
    pub preview: ImportedEditorPreview,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ConfigKind {
    Zed,
    VscodeFamily,
    Sublime,
    Helix,
}

struct EditorSpec {
    id: &'static str,
    name: &'static str,
    command: &'static str,
    kind: ConfigKind,
}

const KNOWN_EDITORS: &[EditorSpec] = &[
    EditorSpec {
        id: "zed",
        name: "Zed",
        command: "zed",
        kind: ConfigKind::Zed,
    },
    EditorSpec {
        id: "code",
        name: "VS Code",
        command: "code",
        kind: ConfigKind::VscodeFamily,
    },
    EditorSpec {
        id: "cursor",
        name: "Cursor",
        command: "cursor",
        kind: ConfigKind::VscodeFamily,
    },
    EditorSpec {
        id: "codium",
        name: "VSCodium",
        command: "codium",
        kind: ConfigKind::VscodeFamily,
    },
    EditorSpec {
        id: "windsurf",
        name: "Windsurf",
        command: "windsurf",
        kind: ConfigKind::VscodeFamily,
    },
    EditorSpec {
        id: "antigravity",
        name: "Antigravity",
        command: "antigravity",
        kind: ConfigKind::VscodeFamily,
    },
    EditorSpec {
        id: "subl",
        name: "Sublime Text",
        command: "subl",
        kind: ConfigKind::Sublime,
    },
    EditorSpec {
        id: "helix",
        name: "Helix",
        command: "hx",
        kind: ConfigKind::Helix,
    },
];

impl Hub {
    pub fn editor_import_sources(&self) -> Vec<ImportableEditor> {
        let mut out = Vec::new();
        for spec in KNOWN_EDITORS {
            for candidate in config_candidates(spec.id) {
                if !candidate.is_file() {
                    continue;
                }
                let Ok(raw) = std::fs::read_to_string(&candidate) else {
                    continue;
                };
                if let Ok(preview) = parse_config(&raw, spec.kind) {
                    out.push(ImportableEditor {
                        id: spec.id.into(),
                        name: spec.name.into(),
                        config_path: candidate.to_string_lossy().into_owned(),
                        command: spec.command.into(),
                        preview,
                    });
                    break;
                }
            }
        }
        out
    }

    pub fn editor_import_apply(
        self: &Arc<Self>,
        source_id: Option<&str>,
        custom_path: Option<&str>,
        set_open_command: bool,
    ) -> Result<Settings> {
        let (name, command, preview) =
            if let Some(path_str) = custom_path.filter(|s| !s.trim().is_empty()) {
                let path = Path::new(path_str.trim());
                let raw = std::fs::read_to_string(path)
                    .with_context(|| format!("reading {}", path.display()))?;
                let kind = infer_kind(path);
                let preview = parse_config(&raw, kind)?;
                let label = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Custom file")
                    .to_string();
                (label, None, preview)
            } else if let Some(id) = source_id {
                let found = self
                    .editor_import_sources()
                    .into_iter()
                    .find(|e| e.id == id)
                    .with_context(|| format!("no config file found for {id}"))?;
                (found.name, Some(found.command), found.preview)
            } else {
                bail!("provide an editor id or config file path");
            };

        let mut settings = self.settings();
        if let Some(font) = preview.font_family {
            settings.editor.font_family = Some(font);
        }
        if let Some(size) = preview.font_size {
            settings.editor.font_size = size;
        }
        if let Some(tab) = preview.tab_size {
            settings.editor.tab_size = tab;
        }
        if let Some(spaces) = preview.insert_spaces {
            settings.editor.insert_spaces = spaces;
        }
        if let Some(wrap) = preview.word_wrap {
            settings.editor.word_wrap = wrap;
        }
        if let Some(rel) = preview.relative_line_numbers {
            settings.editor.relative_line_numbers = rel;
        }
        if let Some(fmt) = preview.format_on_save {
            settings.editor.format_on_save = fmt;
        }
        if let Some(vim) = preview.vim_mode {
            settings.editor.vim_mode = vim;
        }
        if set_open_command && let Some(cmd) = command {
            settings.editor.open_command = Some(cmd);
        }
        settings.editor.imported_from = Some(name);

        self.save_settings(settings)
    }
}

fn config_candidates(id: &str) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let xdg = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| platform::home_dir().map(|h| h.join(".config")));
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let mac_support = platform::home_dir().map(|h| h.join("Library/Application Support"));

    let vscode_rel = match id {
        "code" => Some("Code/User/settings.json"),
        "cursor" => Some("Cursor/User/settings.json"),
        "codium" => Some("VSCodium/User/settings.json"),
        "windsurf" => Some("Windsurf/User/settings.json"),
        "antigravity" => Some("Antigravity/User/settings.json"),
        _ => None,
    };

    if let Some(rel) = vscode_rel {
        if cfg!(target_os = "macos")
            && let Some(base) = &mac_support
        {
            dirs.push(base.join(rel));
        } else if cfg!(windows)
            && let Some(base) = &appdata
        {
            dirs.push(base.join(rel));
        } else if let Some(base) = &xdg {
            dirs.push(base.join(rel));
        }
        return dirs;
    }

    match id {
        "zed" => {
            if cfg!(windows)
                && let Some(base) = &appdata
            {
                dirs.push(base.join("Zed/settings.json"));
            }
            if let Some(base) = &xdg {
                dirs.push(base.join("zed/settings.json"));
            }
        }
        "subl" => {
            if cfg!(target_os = "macos")
                && let Some(base) = &mac_support
            {
                dirs.push(base.join("Sublime Text/Packages/User/Preferences.sublime-settings"));
            } else if cfg!(windows)
                && let Some(base) = &appdata
            {
                dirs.push(base.join("Sublime Text/Packages/User/Preferences.sublime-settings"));
            } else if let Some(base) = &xdg {
                dirs.push(base.join("sublime-text/Packages/User/Preferences.sublime-settings"));
                dirs.push(base.join("sublime-text-3/Packages/User/Preferences.sublime-settings"));
            }
        }
        "helix" => {
            if cfg!(windows)
                && let Some(base) = &appdata
            {
                dirs.push(base.join("helix/config.toml"));
            }
            if let Some(base) = &xdg {
                dirs.push(base.join("helix/config.toml"));
            }
        }
        _ => {}
    }

    dirs
}

fn infer_kind(path: &Path) -> ConfigKind {
    let lower = path.to_string_lossy().to_ascii_lowercase();
    if lower.ends_with(".toml") || lower.contains("helix") {
        ConfigKind::Helix
    } else if lower.contains("sublime") {
        ConfigKind::Sublime
    } else if lower.contains("zed") {
        ConfigKind::Zed
    } else {
        ConfigKind::VscodeFamily
    }
}

fn parse_config(raw: &str, kind: ConfigKind) -> Result<ImportedEditorPreview> {
    if kind == ConfigKind::Helix {
        return parse_helix_toml(raw);
    }
    let clean = strip_jsonc(raw);
    let val: Value = serde_json::from_str(&clean).context("parsing editor JSON/JSONC settings")?;
    Ok(extract_json_settings(&val, kind))
}

fn extract_json_settings(v: &Value, kind: ConfigKind) -> ImportedEditorPreview {
    let font_raw = match kind {
        ConfigKind::Zed => v.get("buffer_font_family").and_then(Value::as_str),
        ConfigKind::Sublime => v.get("font_face").and_then(Value::as_str),
        ConfigKind::VscodeFamily | ConfigKind::Helix => v
            .get("editor.fontFamily")
            .or_else(|| v.get("buffer_font_family"))
            .or_else(|| v.get("font_face"))
            .and_then(Value::as_str),
    };

    let font_size = v
        .get("buffer_font_size")
        .or_else(|| v.get("editor.fontSize"))
        .or_else(|| v.get("font_size"))
        .and_then(Value::as_u64)
        .map(|n| n.clamp(10, 28) as u8);

    let tab_size = v
        .get("tab_size")
        .or_else(|| v.get("editor.tabSize"))
        .and_then(Value::as_u64)
        .map(|n| n.clamp(1, 8) as u8);

    let insert_spaces = v
        .get("hard_tabs")
        .and_then(Value::as_bool)
        .map(|hard| !hard)
        .or_else(|| v.get("editor.insertSpaces").and_then(Value::as_bool))
        .or_else(|| v.get("translate_tabs_to_spaces").and_then(Value::as_bool));

    let word_wrap = v
        .get("soft_wrap")
        .map(|sw| match sw {
            Value::Bool(b) => *b,
            Value::String(s) => s != "none",
            _ => false,
        })
        .or_else(|| {
            v.get("editor.wordWrap")
                .and_then(Value::as_str)
                .map(|s| s != "off")
        })
        .or_else(|| {
            v.get("word_wrap").map(|w| match w {
                Value::Bool(b) => *b,
                Value::String(s) => s == "auto" || s == "true",
                _ => false,
            })
        });

    let relative_line_numbers = v
        .get("relative_line_numbers")
        .map(|r| match r {
            Value::Bool(b) => *b,
            Value::String(s) => s == "enabled" || s == "relative",
            _ => false,
        })
        .or_else(|| {
            v.get("editor.lineNumbers")
                .and_then(Value::as_str)
                .map(|s| s == "relative")
        });

    let format_on_save = v
        .get("format_on_save")
        .map(|f| match f {
            Value::Bool(b) => *b,
            Value::String(s) => s == "on" || s == "true",
            _ => false,
        })
        .or_else(|| v.get("editor.formatOnSave").and_then(Value::as_bool));

    let vim_mode = v
        .get("vim_mode")
        .or_else(|| v.get("vim.enable"))
        .and_then(Value::as_bool);

    ImportedEditorPreview {
        font_family: font_raw.and_then(clean_font_family),
        font_size,
        tab_size,
        insert_spaces,
        word_wrap,
        relative_line_numbers,
        format_on_save,
        vim_mode,
    }
}

fn parse_helix_toml(raw: &str) -> Result<ImportedEditorPreview> {
    let val: toml::Value = toml::from_str(raw).context("parsing Helix config.toml")?;
    let ed = val.get("editor");
    let word_wrap = ed
        .and_then(|e| e.get("soft-wrap"))
        .and_then(|s| s.get("enable"))
        .and_then(toml::Value::as_bool);
    let relative_line_numbers = ed
        .and_then(|e| e.get("line-number"))
        .and_then(toml::Value::as_str)
        .map(|s| s == "relative");
    let tab_size = ed
        .and_then(|e| e.get("indent"))
        .and_then(|i| i.get("tab-width"))
        .and_then(toml::Value::as_integer)
        .map(|n| n.clamp(1, 8) as u8);

    Ok(ImportedEditorPreview {
        font_family: None,
        font_size: None,
        tab_size,
        insert_spaces: None,
        word_wrap,
        relative_line_numbers,
        format_on_save: None,
        vim_mode: None,
    })
}

fn clean_font_family(raw: &str) -> Option<String> {
    let first = raw
        .split(',')
        .next()
        .map(str::trim)
        .map(|s| s.trim_matches(|c| c == '\'' || c == '"').trim())
        .filter(|s| !s.is_empty())?;
    Some(first.to_string())
}

/// Removes `//` and `/* */` comments plus trailing commas outside string
/// literals so standard Zed/VS Code JSONC files parse with `serde_json`.
pub(crate) fn strip_jsonc(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut no_comments = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_str = false;
    let mut escaped = false;

    while i < bytes.len() {
        let b = bytes[i];
        if in_str {
            let ch = input[i..].chars().next().unwrap();
            no_comments.push(ch);
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
            i += ch.len_utf8();
            continue;
        }
        if b == b'"' {
            in_str = true;
            no_comments.push('"');
            i += 1;
        } else if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
        } else {
            let ch = input[i..].chars().next().unwrap();
            no_comments.push(ch);
            i += ch.len_utf8();
        }
    }

    // Second pass: drop trailing commas immediately preceding `}` or `]`.
    let chars: Vec<char> = no_comments.chars().collect();
    let mut out = String::with_capacity(no_comments.len());
    in_str = false;
    escaped = false;
    let mut idx = 0;
    while idx < chars.len() {
        let c = chars[idx];
        if in_str {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_str = false;
            }
            idx += 1;
            continue;
        }
        if c == '"' {
            in_str = true;
            out.push(c);
            idx += 1;
            continue;
        }
        if c == ',' {
            let mut j = idx + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if matches!(chars.get(j), Some('}' | ']')) {
                idx += 1;
                continue;
            }
        }
        out.push(c);
        idx += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_unicode_in_jsonc_strings() {
        let parsed = parse_config(
            r#"{ "buffer_font_family": "Código 日本語", }"#,
            ConfigKind::Zed,
        )
        .unwrap();
        assert_eq!(parsed.font_family.as_deref(), Some("Código 日本語"));
    }

    #[test]
    fn parses_zed_jsonc_with_comments_and_trailing_commas() {
        let zed = r#"{
            // My Zed config
            "buffer_font_family": "JetBrains Mono",
            "buffer_font_size": 15,
            "tab_size": 4,
            "hard_tabs": false,
            "soft_wrap": "editor_width",
            "relative_line_numbers": "enabled", /* inline */
            "format_on_save": "on",
            "vim_mode": true,
            "url": "https://example.com//keep",
        }"#;
        let p = parse_config(zed, ConfigKind::Zed).unwrap();
        assert_eq!(p.font_family.as_deref(), Some("JetBrains Mono"));
        assert_eq!(p.font_size, Some(15));
        assert_eq!(p.tab_size, Some(4));
        assert_eq!(p.insert_spaces, Some(true));
        assert_eq!(p.word_wrap, Some(true));
        assert_eq!(p.relative_line_numbers, Some(true));
        assert_eq!(p.format_on_save, Some(true));
        assert_eq!(p.vim_mode, Some(true));
    }

    #[test]
    fn parses_vscode_settings_with_font_fallback_list() {
        let code = r#"{
            "editor.fontFamily": "'Fira Code', 'Droid Sans Mono', monospace",
            "editor.fontSize": 14,
            "editor.tabSize": 4,
            "editor.insertSpaces": false,
            "editor.wordWrap": "on",
            "editor.lineNumbers": "relative",
            "editor.formatOnSave": true,
            "vim.enable": true
        }"#;
        let p = parse_config(code, ConfigKind::VscodeFamily).unwrap();
        assert_eq!(p.font_family.as_deref(), Some("Fira Code"));
        assert_eq!(p.font_size, Some(14));
        assert_eq!(p.tab_size, Some(4));
        assert_eq!(p.insert_spaces, Some(false));
        assert_eq!(p.word_wrap, Some(true));
        assert_eq!(p.relative_line_numbers, Some(true));
        assert_eq!(p.format_on_save, Some(true));
        assert_eq!(p.vim_mode, Some(true));
    }

    #[test]
    fn parses_sublime_and_helix_configs() {
        let subl = r#"{ "font_face": "IBM Plex Mono", "tab_size": 2, "translate_tabs_to_spaces": true, "word_wrap": "auto" }"#;
        let s = parse_config(subl, ConfigKind::Sublime).unwrap();
        assert_eq!(s.font_family.as_deref(), Some("IBM Plex Mono"));
        assert_eq!(s.word_wrap, Some(true));

        let hx = r#"
[editor]
line-number = "relative"

[editor.soft-wrap]
enable = true

[editor.indent]
tab-width = 4
"#;
        let h = parse_config(hx, ConfigKind::Helix).unwrap();
        assert_eq!(h.relative_line_numbers, Some(true));
        assert_eq!(h.word_wrap, Some(true));
        assert_eq!(h.tab_size, Some(4));
    }
}
