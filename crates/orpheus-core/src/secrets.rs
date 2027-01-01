//! Private credential vault, template interpolation, and secret-leak detection.

use std::collections::BTreeMap;
use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};

use crate::now_ms;
use crate::settings::write_private;

#[cfg(test)]
#[path = "../tests/support/credentials.rs"]
mod credentials;

// Keep the read / modify / persist sequence atomic across concurrent RPCs.
static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

const FILE: &str = "secrets.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct StoredSecret {
    // Older versions keyed by name and wrote a value. Keep those entries readable
    // until the user replaces them. New entries use a random OS credential ID.
    name: String,
    hint: String,
    #[serde(skip_serializing_if = "String::is_empty")]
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
    pub id: String,
    pub protected: bool,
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

fn credential(id: &str) -> Result<keyring::Entry> {
    #[cfg(test)]
    credentials::install();
    uuid::Uuid::parse_str(id).context("invalid credential identifier")?;
    keyring::Entry::new("dev.orpheus.app.secrets", id).context("opening OS credential store")
}

impl StoredSecret {
    fn name<'a>(&'a self, id: &'a str) -> &'a str {
        if self.name.is_empty() { id } else { &self.name }
    }

    fn metadata(&self, id: &str) -> SecretMeta {
        SecretMeta {
            id: id.into(),
            protected: !self.name.is_empty(),
            name: self.name(id).into(),
            scopes: self.scopes.clone(),
            description: self.description.clone(),
            updated_at: self.updated_at,
            hint: if self.name.is_empty() {
                mask_hint(&self.value)
            } else {
                self.hint.clone()
            },
        }
    }

    fn remove_credential(&self, id: &str) -> Result<()> {
        if !self.name.is_empty() {
            match credential(id)?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => (),
                Err(e) => return Err(e).context("deleting OS credential"),
            }
        }
        Ok(())
    }
}

pub fn list_secrets(data_dir: &Path) -> Result<Vec<SecretMeta>> {
    let mut list: Vec<_> = load_vault(data_dir)?
        .entries
        .iter()
        .map(|(id, entry)| entry.metadata(id))
        .collect();
    list.sort_by(|a, b| (&a.name, &a.scopes).cmp(&(&b.name, &b.scopes)));
    Ok(list)
}

fn normalize(mut scopes: Vec<String>) -> Vec<String> {
    scopes = scopes
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    if scopes.iter().any(|s| s == "global") {
        return Vec::new();
    }
    for scope in &mut scopes {
        if !["project:", "mcp:", "tracker:"]
            .iter()
            .any(|kind| scope.starts_with(kind))
        {
            *scope = format!("project:{scope}");
        }
    }
    scopes.sort();
    scopes.dedup();
    scopes
}

pub fn set_secret(
    data_dir: &Path,
    name: &str,
    value: &str,
    description: &str,
    scopes: Vec<String>,
) -> Result<SecretMeta> {
    save_secret(data_dir, name, value, description, scopes, None)
}

/// Replace only the exact record the user saw and confirmed. A stale dialog
/// cannot overwrite a newer value or a secret in another project.
pub fn save_secret(
    data_dir: &Path,
    name: &str,
    value: &str,
    description: &str,
    scopes: Vec<String>,
    replace: Option<&str>,
) -> Result<SecretMeta> {
    let _guard = WRITE.lock().unwrap();
    let name = validate_name(name)?;
    ensure!(!value.is_empty(), "Secret value cannot be empty");
    let scopes = normalize(scopes);
    let mut vault = load_vault(data_dir)?;
    let existing = vault
        .entries
        .iter()
        .find(|(id, s)| s.name(id) == name && normalize(s.scopes.clone()) == scopes)
        .map(|(id, _)| id.as_str());
    ensure!(
        existing == replace,
        "Secret already exists or changed. Refresh and confirm replacement."
    );
    let id = uuid::Uuid::new_v4().to_string();
    let entry = StoredSecret {
        name,
        hint: mask_hint(value),
        value: String::new(),
        description: description.trim().to_owned(),
        scopes,
        updated_at: now_ms(),
    };
    let meta = entry.metadata(&id);
    let store = credential(&id)?;
    store
        .set_password(value)
        .context("Unlock the OS credential store to save this secret")?;
    let previous = replace.and_then(|key| vault.entries.remove_entry(key));
    vault.entries.insert(id, entry);
    if let Err(err) = save_vault(data_dir, &vault) {
        let _ = store.delete_credential();
        return Err(err);
    }
    if let Some((old, record)) = previous {
        record
            .remove_credential(&old)
            .context("Saved new secret but could not remove old OS credential")?;
    }
    Ok(meta)
}

pub fn delete_secret(data_dir: &Path, name: &str) -> Result<()> {
    delete_record(data_dir, name, None)
}

pub fn delete_record(data_dir: &Path, name: &str, id: Option<&str>) -> Result<()> {
    let _guard = WRITE.lock().unwrap();
    let name = validate_name(name)?;
    let mut vault = load_vault(data_dir)?;
    let mut matches = vault
        .entries
        .iter()
        .filter(|(k, s)| s.name(k) == name && id.is_none_or(|id| id == *k));
    let key = matches
        .next()
        .context("Secret already changed or removed")?
        .0
        .clone();
    ensure!(
        matches.next().is_none(),
        "Choose the secret's project before deleting"
    );
    let old = vault.entries.remove(&key).unwrap();
    save_vault(data_dir, &vault)?;
    if let Err(error) = old.remove_credential(&key) {
        vault.entries.insert(key, old);
        save_vault(data_dir, &vault)?;
        return Err(error);
    }
    Ok(())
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

/// The value of a secret saved for exactly one scope, which agents don't get.
pub(crate) fn scoped(data_dir: &Path, name: &str, scope: &str) -> Result<Option<String>> {
    let _guard = WRITE.lock().unwrap();
    let vault = load_vault(data_dir)?;
    let found = vault
        .entries
        .iter()
        .find(|(id, s)| s.name(id) == name && s.scopes == [scope]);
    found
        .map(|(id, _)| {
            credential(id)?
                .get_password()
                .context("Unlock the OS credential store to read the token")
        })
        .transpose()
}

/// Returns all secret key/value pairs visible in `project` and/or `server` scope.
pub fn resolve_map(
    data_dir: &Path,
    project: Option<&str>,
    server: Option<&str>,
) -> Result<BTreeMap<String, String>> {
    let _guard = WRITE.lock().unwrap();
    // A project value shadows a global default. Server-specific values win last.
    let vault = load_vault(data_dir)?;
    let mut selected = BTreeMap::new();
    for (id, entry) in &vault.entries {
        if scope_matches(&entry.scopes, project, server) {
            let priority = if scope_matches(&entry.scopes, None, None) {
                0
            } else if scope_matches(&entry.scopes, None, server) {
                2
            } else {
                1
            };
            let name = entry.name(id);
            let current = selected.entry(name).or_insert((priority, id, entry));
            if priority > current.0 {
                *current = (priority, id, entry);
            }
        }
    }
    selected
        .into_iter()
        .map(|(name, (_, id, entry))| {
            let value = if entry.name.is_empty() {
                entry.value.clone()
            } else {
                credential(id)?
                    .get_password()
                    .with_context(|| format!("Unlock the OS credential store to access {name}"))?
            };
            Ok((name.into(), value))
        })
        .collect()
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
    fn scoped_credentials_shadow_defaults_and_preserve_legacy_records() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join(FILE), r#"{"entries":{"KEY":{"value":"old"}}}"#).unwrap();
        assert_eq!(resolve_map(root, Some("/a"), None).unwrap()["KEY"], "old");
        let a = set_secret(root, "KEY", "alpha-private", "", vec!["/a".into()]).unwrap();
        let b = set_secret(root, "KEY", "bravo-private", "", vec!["project:/b".into()]).unwrap();
        assert!(a.protected && b.protected);
        assert!(set_secret(root, "KEY", "replace", "", a.scopes.clone()).is_err());
        assert!(save_secret(root, "KEY", "replace", "", a.scopes.clone(), Some(&b.id)).is_err());
        assert!(delete_secret(root, "KEY").is_err());
        assert_eq!(
            resolve_map(root, Some("/a"), None).unwrap()["KEY"],
            "alpha-private"
        );
        assert_eq!(
            resolve_map(root, Some("/b"), None).unwrap()["KEY"],
            "bravo-private"
        );
        save_secret(root, "KEY", "new-global", "", vec![], Some("KEY")).unwrap();
        let raw = std::fs::read_to_string(root.join(FILE)).unwrap();
        assert!(
            !raw.contains("alpha-private")
                && !raw.contains("new-global")
                && !raw.contains("\"value\"")
        );
        delete_record(root, "KEY", Some(&a.id)).unwrap();
        assert!(credential(&a.id).unwrap().get_password().is_err());
        assert_eq!(
            resolve_map(root, Some("/a"), None).unwrap()["KEY"],
            "new-global"
        );
        assert_eq!(
            resolve_map(root, Some("/b"), None).unwrap()["KEY"],
            "bravo-private"
        );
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
