//! Private credential vault, template interpolation, and secret-leak detection.

use std::collections::BTreeMap;
use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};

use crate::now_ms;
use crate::settings::write_private;

const FILE: &str = "secrets.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct StoredSecret {
    value: String,
    description: String,
    scopes: Vec<String>,
    updated_at: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct SecretVault {
    entries: BTreeMap<String, StoredSecret>,
}

/// Safe public metadata returned to the UI and RPC clients. Never contains `value`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretMeta {
    pub name: String,
    pub description: String,
    pub scopes: Vec<String>,
    pub updated_at: u64,
    pub hint: String,
}

/// A potential leaked secret detected in a prompt, message, or log line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretFinding {
    pub kind: String,
    pub preview: String,
    pub start: usize,
    pub end: usize,
}

fn load_vault(data_dir: &Path) -> Result<SecretVault> {
    let path = data_dir.join(FILE);
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SecretVault::default()),
        Err(e) => return Err(e).context("reading secrets vault"),
    };
    serde_json::from_str(&raw).context("parsing secrets vault")
}

fn save_vault(data_dir: &Path, vault: &SecretVault) -> Result<()> {
    std::fs::create_dir_all(data_dir)?;
    write_private(data_dir, FILE, &serde_json::to_vec_pretty(vault)?)
        .context("writing secrets vault")
}

fn mask_hint(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= 4 {
        return "••••".into();
    }
    if chars.len() <= 8 {
        let tail: String = chars[chars.len() - 2..].iter().collect();
        return format!("••••{tail}");
    }
    let head: String = chars[..3].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

pub fn validate_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    ensure!(!name.is_empty(), "Enter a secret name");
    let mut chars = name.chars();
    let first = chars.next().unwrap();
    ensure!(
        first.is_ascii_alphabetic() || first == '_',
        "Secret name must start with a letter or underscore"
    );
    ensure!(
        chars.all(|c| c.is_ascii_alphanumeric() || c == '_'),
        "Secret name may contain only letters, digits, and underscores"
    );
    Ok(name.to_string())
}

pub fn list_secrets(data_dir: &Path) -> Result<Vec<SecretMeta>> {
    let vault = load_vault(data_dir)?;
    Ok(vault
        .entries
        .into_iter()
        .map(|(name, s)| SecretMeta {
            name,
            description: s.description,
            scopes: s.scopes,
            updated_at: s.updated_at,
            hint: mask_hint(&s.value),
        })
        .collect())
}

pub fn set_secret(
    data_dir: &Path,
    name: &str,
    value: &str,
    description: &str,
    scopes: Vec<String>,
) -> Result<SecretMeta> {
    let name = validate_name(name)?;
    ensure!(!value.is_empty(), "Secret value cannot be empty");
    let mut vault = load_vault(data_dir)?;
    let cleaned_scopes: Vec<String> = scopes
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let entry = StoredSecret {
        value: value.to_string(),
        description: description.trim().to_string(),
        scopes: cleaned_scopes.clone(),
        updated_at: now_ms(),
    };
    let meta = SecretMeta {
        name: name.clone(),
        description: entry.description.clone(),
        scopes: cleaned_scopes,
        updated_at: entry.updated_at,
        hint: mask_hint(&entry.value),
    };
    vault.entries.insert(name, entry);
    save_vault(data_dir, &vault)?;
    Ok(meta)
}

pub fn delete_secret(data_dir: &Path, name: &str) -> Result<()> {
    let name = validate_name(name)?;
    let mut vault = load_vault(data_dir)?;
    ensure!(
        vault.entries.remove(&name).is_some(),
        "Secret '{name}' was not found"
    );
    save_vault(data_dir, &vault)
}

fn scope_matches(scopes: &[String], project: Option<&str>, server: Option<&str>) -> bool {
    if scopes.is_empty() {
        return true;
    }
    scopes.iter().any(|scope| {
        scope == "global"
            || project.is_some_and(|p| scope == p || scope == &format!("project:{p}"))
            || server.is_some_and(|s| scope == &format!("mcp:{s}"))
    })
}

/// Returns all secret key/value pairs visible in `project` and/or `server` scope.
pub fn resolve_map(
    data_dir: &Path,
    project: Option<&str>,
    server: Option<&str>,
) -> Result<BTreeMap<String, String>> {
    let vault = load_vault(data_dir)?;
    Ok(vault
        .entries
        .into_iter()
        .filter(|(_, entry)| scope_matches(&entry.scopes, project, server))
        .map(|(name, entry)| (name, entry.value))
        .collect())
}

/// Replaces `{{secret:NAME}}` placeholders using `secrets`. Fails if any named secret is missing.
pub fn interpolate(template: &str, secrets: &BTreeMap<String, String>) -> Result<String> {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(idx) = rest.find("{{secret:") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + 9..];
        let Some(end) = after.find("}}") else {
            bail!("Malformed secret placeholder in template");
        };
        let key = after[..end].trim();
        let val = secrets
            .get(key)
            .with_context(|| format!("Secret '{key}' is not configured or out of scope"))?;
        out.push_str(val);
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    Ok(out)
}

/// Scans `text` for common credential formats and known vault values.
pub fn detect(text: &str, known: &BTreeMap<String, String>) -> Vec<SecretFinding> {
    let mut findings = Vec::new();
    for (name, val) in known {
        if val.len() < 8 {
            continue;
        }
        let mut from = 0;
        while let Some(pos) = text[from..].find(val) {
            let start = from + pos;
            let end = start + val.len();
            findings.push(SecretFinding {
                kind: format!("stored:{name}"),
                preview: mask_hint(val),
                start,
                end,
            });
            from = end;
        }
    }

    const PREFIXES: &[(&str, &str, usize)] = &[
        ("Anthropic key", "sk-ant-", 20),
        ("OpenAI key", "sk-proj-", 20),
        ("API key", "sk-", 24),
        ("GitHub token", "github_pat_", 24),
        ("GitHub token", "ghp_", 24),
        ("GitHub OAuth", "gho_", 24),
        ("Slack token", "xoxb-", 20),
        ("Slack token", "xoxp-", 20),
        ("AWS access key", "AKIA", 20),
    ];

    for &(kind, prefix, min_len) in PREFIXES {
        let mut from = 0;
        while let Some(pos) = text[from..].find(prefix) {
            let start = from + pos;
            let boundary_ok = start == 0
                || !text[..start]
                    .chars()
                    .next_back()
                    .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
            let tail = &text[start..];
            let token_len = tail
                .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')))
                .unwrap_or(tail.len());
            let end = start + token_len;
            if boundary_ok
                && token_len >= min_len
                && !findings.iter().any(|f| f.start <= start && end <= f.end)
            {
                findings.push(SecretFinding {
                    kind: kind.into(),
                    preview: mask_hint(&text[start..end]),
                    start,
                    end,
                });
            }
            from = start + prefix.len();
        }
    }

    if let Some(pos) = text.find("-----BEGIN ")
        && let Some(end_line) = text[pos..].find("PRIVATE KEY-----")
    {
        let end = pos + end_line + "PRIVATE KEY-----".len();
        findings.push(SecretFinding {
            kind: "Private key".into(),
            preview: "-----BEGIN … PRIVATE KEY-----".into(),
            start: pos,
            end,
        });
    }

    findings.sort_by_key(|f| f.start);
    findings
}

/// Masks any known stored secret values occurring inside `text`.
pub fn redact(text: &str, known: &BTreeMap<String, String>) -> String {
    let mut out = text.to_string();
    for (name, val) in known {
        if val.len() >= 4 && out.contains(val) {
            out = out.replace(val, &format!("[REDACTED:{name}]"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(unix)]
    fn vault_stores_secrets_privately_and_masks_metadata() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let meta = set_secret(
            dir.path(),
            "OPENAI_API_KEY",
            "sk-test-secret-1234567890",
            "Team key",
            vec!["/repo/a".into()],
        )
        .unwrap();
        assert_eq!(meta.name, "OPENAI_API_KEY");
        assert!(!meta.hint.contains("1234567890"));
        assert!(meta.hint.ends_with("7890"));

        let mode = std::fs::metadata(dir.path().join(FILE))
            .unwrap()
            .permissions()
            .mode()
            & 0o077;
        assert_eq!(mode, 0);

        let listed = list_secrets(dir.path()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].description, "Team key");

        let scoped = resolve_map(dir.path(), Some("/repo/a"), None).unwrap();
        assert_eq!(scoped["OPENAI_API_KEY"], "sk-test-secret-1234567890");
        let other = resolve_map(dir.path(), Some("/repo/b"), None).unwrap();
        assert!(!other.contains_key("OPENAI_API_KEY"));

        let interpolated = interpolate("Bearer {{secret:OPENAI_API_KEY}}", &scoped).unwrap();
        assert_eq!(interpolated, "Bearer sk-test-secret-1234567890");
        assert!(interpolate("Bearer {{secret:MISSING}}", &scoped).is_err());

        delete_secret(dir.path(), "OPENAI_API_KEY").unwrap();
        assert!(list_secrets(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn detects_and_redacts_common_and_stored_secrets() {
        let known = BTreeMap::from([("CUSTOM_TOKEN".into(), "secret_token_abcdef".into())]);
        let input = "Use ghp_1234567890abcdefghijklmnop and secret_token_abcdef";
        let findings = detect(input, &known);
        assert_eq!(findings.len(), 2);
        assert_eq!(findings[0].kind, "GitHub token");
        assert_eq!(findings[1].kind, "stored:CUSTOM_TOKEN");
        assert_eq!(
            redact(input, &known),
            "Use ghp_1234567890abcdefghijklmnop and [REDACTED:CUSTOM_TOKEN]"
        );
    }
}
