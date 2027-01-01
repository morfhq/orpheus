//! Workspace file browsing, editing, and language linter execution for the
//! built-in Zed-style editor.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;

use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde_json::Value;

use super::Hub;
use crate::{platform, worktree};

const MAX_FILES: usize = 5000;
const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".nuxt",
    "dist",
    "build",
    ".turbo",
    ".cache",
    "out",
];

#[derive(Debug, Clone, Serialize)]
pub struct EditorFile {
    pub path: String,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EditorTree {
    pub root: String,
    pub tools_allowed: bool,
    pub branch: Option<String>,
    pub files: Vec<EditorFile>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct EditorContent {
    pub revision: String,
    pub path: String,
    pub content: String,
    pub size: u64,
    pub binary: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct EditorWriteResult {
    pub revision: String,
    pub path: String,
    pub size: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LintDiagnostic {
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
    pub severity: String,
    pub message: String,
    pub source: String,
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LintReport {
    pub tool: Option<String>,
    pub diagnostics: Vec<LintDiagnostic>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FormatResult {
    pub formatted: bool,
    pub content: String,
    pub tool: Option<String>,
}

impl Hub {
    pub fn editor_allow_tools(&self, id: &str, allow: bool) -> Result<()> {
        let root = dunce::canonicalize(self.agent(id)?.cwd)?;
        let mut inner = self.inner.lock().unwrap();
        if allow {
            inner.editor_tools.insert(root);
        } else {
            inner.editor_tools.remove(&root);
        }
        Ok(())
    }

    fn tools_allowed(&self, root: &Path) -> Result<bool> {
        let path = dunce::canonicalize(root)?;
        Ok(self.inner.lock().unwrap().editor_tools.contains(&path))
    }

    pub fn editor_tree(&self, id: &str) -> Result<EditorTree> {
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        if !root.is_dir() {
            bail!("workspace folder does not exist: {}", a.cwd);
        }
        let git_status = read_git_statuses(root);
        let mut raw_paths = Vec::new();
        let mut truncated = false;
        collect_files(root, root, &mut raw_paths, &mut truncated)?;
        raw_paths.sort();

        let files = raw_paths
            .into_iter()
            .map(|rel| {
                let status = git_status.get(&rel).cloned();
                EditorFile { path: rel, status }
            })
            .collect();

        Ok(EditorTree {
            tools_allowed: self.tools_allowed(root)?,
            root: a.cwd,
            branch: a.branch,
            files,
            truncated,
        })
    }

    pub fn editor_read(&self, id: &str, rel_path: &str) -> Result<EditorContent> {
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let full = resolve_in_root(root, rel_path, false)?;
        let meta = std::fs::metadata(&full).with_context(|| format!("reading {rel_path}"))?;
        let size = meta.len();
        if size > MAX_READ_BYTES {
            return Ok(EditorContent {
                path: rel_path.to_string(),
                content: String::new(),
                size,
                revision: String::new(),
                binary: true,
            });
        }
        let bytes = std::fs::read(&full).with_context(|| format!("reading {rel_path}"))?;
        if bytes.contains(&0) {
            return Ok(EditorContent {
                path: rel_path.to_string(),
                content: String::new(),
                size,
                revision: String::new(),
                binary: true,
            });
        }
        let content = String::from_utf8(bytes)
            .context("Unsupported encoding. Only UTF-8 files can be edited")?;
        Ok(EditorContent {
            revision: crate::reach::sha256_hex(content.as_bytes()),
            path: rel_path.to_string(),
            content,
            size,
            binary: false,
        })
    }

    pub fn editor_write(
        &self,
        id: &str,
        rel_path: &str,
        content: &str,
        expected: &str,
    ) -> Result<EditorWriteResult> {
        use std::io::Write;
        let _guard = self.editor_writes.lock().unwrap();
        let a = self.agent(id)?;
        let full = resolve_in_root(Path::new(&a.cwd), rel_path, false)?;
        anyhow::ensure!(
            content.len() as u64 <= MAX_READ_BYTES && !content.contains('\0'),
            "File cannot be reopened as text"
        );
        let mut tmp = tempfile::NamedTempFile::new_in(full.parent().context("missing parent")?)?;
        tmp.write_all(content.as_bytes())?;
        let meta = full.metadata()?;
        anyhow::ensure!(
            meta.is_file() && !meta.permissions().readonly(),
            "File is read-only"
        );
        tmp.as_file().set_permissions(meta.permissions())?;
        tmp.as_file().sync_all()?;
        let current = self.editor_read(id, rel_path)?;
        anyhow::ensure!(
            !current.binary && current.revision == expected,
            "File changed on disk. Copy your edits before reloading the file."
        );
        tmp.persist(&full)
            .with_context(|| format!("saving {rel_path}"))?;
        Ok(EditorWriteResult {
            revision: crate::reach::sha256_hex(content.as_bytes()),
            path: rel_path.to_string(),
            size: content.len(),
        })
    }

    pub fn editor_lint(&self, id: &str, rel_path: &str) -> Result<LintReport> {
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let full = resolve_in_root(root, rel_path, false)?;
        if !self.tools_allowed(root)? || !full.is_file() {
            return Ok(LintReport {
                tool: None,
                diagnostics: Vec::new(),
            });
        }
        Ok(lint_file(root, &full, rel_path))
    }

    pub fn editor_create(&self, id: &str, rel_path: &str, is_dir: bool) -> Result<()> {
        let _guard = self.editor_writes.lock().unwrap();
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let full = resolve_in_root(root, rel_path, true)?;
        if is_dir {
            std::fs::create_dir_all(&full)
                .with_context(|| format!("creating folder {rel_path}"))?;
        } else {
            if let Some(parent) = full.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::File::create_new(&full).with_context(|| format!("creating {rel_path}"))?;
        }
        Ok(())
    }

    pub fn editor_rename(&self, id: &str, from_rel: &str, to_rel: &str) -> Result<()> {
        let _guard = self.editor_writes.lock().unwrap();
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let from = resolve_in_root(root, from_rel, false)?;
        let to = resolve_in_root(root, to_rel, true)?;
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)?;
        }
        anyhow::ensure!(from.is_file(), "Only files can be renamed");
        // Creating a link fails atomically if the destination already exists.
        std::fs::hard_link(&from, &to)
            .with_context(|| format!("renaming {from_rel} to {to_rel}"))?;
        std::fs::remove_file(&from).with_context(|| format!("removing original {from_rel}"))?;
        Ok(())
    }

    pub fn editor_delete(&self, id: &str, rel_path: &str) -> Result<()> {
        let _guard = self.editor_writes.lock().unwrap();
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let full = resolve_in_root(root, rel_path, false)?;
        anyhow::ensure!(full.is_file(), "Only files can be deleted");
        std::fs::remove_file(&full).with_context(|| format!("removing {rel_path}"))?;
        Ok(())
    }

    pub fn editor_format(&self, id: &str, rel_path: &str, content: &str) -> Result<FormatResult> {
        let a = self.agent(id)?;
        let root = Path::new(&a.cwd);
        let full = resolve_in_root(root, rel_path, true)?;
        if !self.tools_allowed(root)? {
            return Ok(FormatResult {
                formatted: false,
                content: content.into(),
                tool: None,
            });
        }
        Ok(format_buffer(root, &full, rel_path, content))
    }
}

fn run_formatter_stdin(bin: &Path, cwd: &Path, args: &[&str], input: &str) -> Option<String> {
    use std::io::Write;
    let mut child = platform::command(bin)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes());
    }
    let out = child.wait_with_output().ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        None
    }
}

fn format_buffer(root: &Path, file: &Path, rel: &str, content: &str) -> FormatResult {
    let ext = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    match ext.as_str() {
        "rs" => {
            if let Some(bin) = find_tool(root, "rustfmt")
                && let Some(out) = run_formatter_stdin(&bin, root, &["--emit", "stdout"], content)
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("rustfmt".into()),
                };
            }
        }
        "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "css" | "scss" | "html" | "json"
        | "jsonc" | "yaml" | "yml" | "md" => {
            if let Some(bin) = find_tool(root, "biome")
                && let Some(out) =
                    run_formatter_stdin(&bin, root, &["format", "--stdin-file-path", rel], content)
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("biome".into()),
                };
            }
            if let Some(bin) = find_tool(root, "prettier")
                && let Some(out) =
                    run_formatter_stdin(&bin, root, &["--stdin-filepath", rel], content)
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("prettier".into()),
                };
            }
            if matches!(ext.as_str(), "json")
                && let Ok(parsed) = serde_json::from_str::<Value>(content)
                && let Ok(mut pretty) = serde_json::to_string_pretty(&parsed)
            {
                pretty.push('\n');
                return FormatResult {
                    formatted: pretty != content,
                    content: pretty,
                    tool: Some("json".into()),
                };
            }
        }
        "py" | "pyi" => {
            if let Some(bin) = find_tool(root, "ruff")
                && let Some(out) = run_formatter_stdin(
                    &bin,
                    root,
                    &["format", "--stdin-filename", rel, "-"],
                    content,
                )
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("ruff".into()),
                };
            }
        }
        "go" => {
            if let Some(bin) = find_tool(root, "gofmt")
                && let Some(out) = run_formatter_stdin(&bin, root, &[], content)
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("gofmt".into()),
                };
            }
        }
        "sh" | "bash" => {
            if let Some(bin) = find_tool(root, "shfmt")
                && let Some(out) = run_formatter_stdin(&bin, root, &[], content)
            {
                return FormatResult {
                    formatted: out != content,
                    content: out,
                    tool: Some("shfmt".into()),
                };
            }
        }
        _ => {}
    }

    FormatResult {
        formatted: false,
        content: content.to_string(),
        tool: None,
    }
}

/// Ensures `rel` stays strictly inside `root` and never touches `.git`.
fn resolve_in_root(root: &Path, rel: &str, allow_missing: bool) -> Result<PathBuf> {
    if rel.is_empty() || rel.contains('\0') {
        bail!("invalid file path");
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        bail!("path must be relative to the workspace");
    }
    let mut parts = Vec::new();
    for comp in rel_path.components() {
        match comp {
            Component::Normal(s) => {
                if s.eq_ignore_ascii_case(".git") {
                    bail!("editing .git internals is not allowed");
                }
                parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                bail!("path cannot escape the workspace");
            }
        }
    }
    if parts.is_empty() {
        bail!("invalid file path");
    }

    let root_canon = dunce::canonicalize(root).context("workspace root unavailable")?;
    let candidate = parts.iter().fold(root_canon.clone(), |acc, p| acc.join(p));

    for ancestor in candidate.ancestors().take_while(|p| *p != root_canon) {
        anyhow::ensure!(!ancestor.is_symlink(), "Symbolic links cannot be edited");
    }
    if candidate.exists() {
        let resolved = dunce::canonicalize(&candidate)?;
        if !resolved.starts_with(&root_canon) {
            bail!("path escapes workspace root");
        }
        return Ok(resolved);
    }

    if !allow_missing {
        bail!("file does not exist: {rel}");
    }

    // Verify the deepest existing ancestor stays inside `root_canon`.
    let mut ancestor = candidate.parent();
    while let Some(dir) = ancestor {
        if dir.exists() {
            let resolved = dunce::canonicalize(dir)?;
            if !resolved.starts_with(&root_canon) {
                bail!("path escapes workspace root");
            }
            return Ok(candidate);
        }
        ancestor = dir.parent();
    }
    bail!("invalid file path");
}

fn collect_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<String>,
    truncated: &mut bool,
) -> Result<()> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&current) else {
            continue;
        };
        let mut subdirs = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            let path = entry.path();
            if ft.is_dir() {
                if SKIP_DIRS.contains(&name_str.as_ref()) {
                    continue;
                }
                subdirs.push(path);
            } else if ft.is_file()
                && let Ok(rel) = path.strip_prefix(root)
            {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= MAX_FILES {
                    *truncated = true;
                    return Ok(());
                }
            }
        }
        stack.extend(subdirs);
    }
    Ok(())
}

fn read_git_statuses(root: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(raw) = worktree::git(root, &["status", "--porcelain", "-uall"]) else {
        return map;
    };
    for line in raw.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = line[..2].trim();
        let mut file = line[3..].trim();
        if let Some((_, renamed)) = file.split_once(" -> ") {
            file = renamed.trim();
        }
        let unquoted = file.trim_matches('"').replace('\\', "/");
        let badge = if code.contains('?') {
            "?"
        } else if code.contains('A') {
            "A"
        } else if code.contains('D') {
            "D"
        } else if code.contains('R') {
            "R"
        } else {
            "M"
        };
        map.insert(unquoted, badge.to_string());
    }
    map
}

fn find_tool(root: &Path, name: &str) -> Option<PathBuf> {
    let local_node = root.join("node_modules/.bin").join(name);
    if local_node.is_file() {
        return Some(local_node);
    }
    let local_venv = root.join(".venv/bin").join(name);
    if local_venv.is_file() {
        return Some(local_venv);
    }
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            for ext in ["exe", "cmd", "bat"] {
                let with_ext = dir.join(format!("{name}.{ext}"));
                if with_ext.is_file() {
                    return Some(with_ext);
                }
            }
        }
    }
    None
}

fn run_tool(bin: &Path, cwd: &Path, args: &[&str]) -> Option<(bool, String, String)> {
    let out = platform::command(bin)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    Some((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    ))
}

fn lint_file(root: &Path, file: &Path, rel: &str) -> LintReport {
    let ext = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let file_str = file.to_string_lossy();

    match ext.as_str() {
        "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" | "mts" | "cts" | "vue" | "svelte" => {
            if let Some(bin) = find_tool(root, "oxlint")
                && let Some((_, stdout, _)) = run_tool(&bin, root, &["--format", "json", &file_str])
                && let Some(diags) = parse_oxlint(&stdout)
            {
                return LintReport {
                    tool: Some("oxlint".into()),
                    diagnostics: diags,
                };
            }
            if let Some(bin) = find_tool(root, "biome")
                && let Some((_, stdout, _)) =
                    run_tool(&bin, root, &["lint", "--reporter=json", &file_str])
                && let Some(diags) = parse_biome(&stdout)
            {
                return LintReport {
                    tool: Some("biome".into()),
                    diagnostics: diags,
                };
            }
            if let Some(bin) = find_tool(root, "eslint")
                && let Some((_, stdout, _)) = run_tool(&bin, root, &["--format", "json", &file_str])
                && let Some(diags) = parse_eslint(&stdout)
            {
                return LintReport {
                    tool: Some("eslint".into()),
                    diagnostics: diags,
                };
            }
        }
        "rs" => {
            if let Some(cargo) = find_tool(root, "cargo")
                && let Some(manifest_dir) = nearest_file(file, root, "Cargo.toml")
                && let Some((_, stdout, _)) = run_tool(
                    &cargo,
                    manifest_dir,
                    &["check", "--message-format=json", "--quiet"],
                )
            {
                return LintReport {
                    tool: Some("cargo check".into()),
                    diagnostics: parse_cargo_check(&stdout, file, rel),
                };
            }
        }
        "py" | "pyi" => {
            if let Some(ruff) = find_tool(root, "ruff")
                && let Some((_, stdout, _)) =
                    run_tool(&ruff, root, &["check", "--output-format=json", &file_str])
                && let Some(diags) = parse_ruff(&stdout)
            {
                return LintReport {
                    tool: Some("ruff".into()),
                    diagnostics: diags,
                };
            }
            if let Some(py) = find_tool(root, "python3").or_else(|| find_tool(root, "python"))
                && let Some((ok, _, stderr)) = run_tool(&py, root, &["-m", "py_compile", &file_str])
            {
                return LintReport {
                    tool: Some("python".into()),
                    diagnostics: if ok {
                        Vec::new()
                    } else {
                        parse_python_compile(&stderr)
                    },
                };
            }
        }
        "go" => {
            if let Some(go_bin) = find_tool(root, "go")
                && let Some(pkg_dir) = file.parent()
                && let Some((_, _, stderr)) = run_tool(&go_bin, pkg_dir, &["vet", "."])
            {
                return LintReport {
                    tool: Some("go vet".into()),
                    diagnostics: parse_colon_diagnostics(&stderr, file, "go vet"),
                };
            }
        }
        "sh" | "bash" | "zsh" => {
            if let Some(sc) = find_tool(root, "shellcheck")
                && let Some((_, stdout, _)) = run_tool(&sc, root, &["-f", "json", &file_str])
                && let Some(diags) = parse_shellcheck(&stdout)
            {
                return LintReport {
                    tool: Some("shellcheck".into()),
                    diagnostics: diags,
                };
            }
            let shell = if ext == "zsh" { "zsh" } else { "bash" };
            if let Some(sh_bin) = find_tool(root, shell).or_else(|| find_tool(root, "sh"))
                && let Some((ok, _, stderr)) = run_tool(&sh_bin, root, &["-n", &file_str])
            {
                return LintReport {
                    tool: Some(shell.into()),
                    diagnostics: if ok {
                        Vec::new()
                    } else {
                        parse_shell_syntax(&stderr, shell)
                    },
                };
            }
        }
        "css" | "scss" | "json" | "jsonc" => {
            if let Some(bin) = find_tool(root, "biome")
                && let Some((_, stdout, _)) =
                    run_tool(&bin, root, &["lint", "--reporter=json", &file_str])
                && let Some(diags) = parse_biome(&stdout)
            {
                return LintReport {
                    tool: Some("biome".into()),
                    diagnostics: diags,
                };
            }
        }
        "yaml" | "yml" => {
            if let Some(bin) = find_tool(root, "yamllint")
                && let Some((_, stdout, _)) = run_tool(&bin, root, &["-f", "parsable", &file_str])
            {
                return LintReport {
                    tool: Some("yamllint".into()),
                    diagnostics: parse_yamllint(&stdout),
                };
            }
        }
        "rb" => {
            if let Some(bin) = find_tool(root, "ruby")
                && let Some((ok, _, stderr)) = run_tool(&bin, root, &["-c", &file_str])
            {
                return LintReport {
                    tool: Some("ruby".into()),
                    diagnostics: if ok {
                        Vec::new()
                    } else {
                        parse_colon_diagnostics(&stderr, file, "ruby")
                    },
                };
            }
        }
        "php" => {
            if let Some(bin) = find_tool(root, "php")
                && let Some((ok, stdout, stderr)) = run_tool(&bin, root, &["-l", &file_str])
            {
                let combined = format!("{stdout}\n{stderr}");
                return LintReport {
                    tool: Some("php".into()),
                    diagnostics: if ok {
                        Vec::new()
                    } else {
                        parse_php_lint(&combined)
                    },
                };
            }
        }
        _ => {}
    }

    LintReport {
        tool: None,
        diagnostics: Vec::new(),
    }
}

fn nearest_file<'a>(start: &'a Path, root: &Path, filename: &str) -> Option<&'a Path> {
    let mut cur = start.parent()?;
    loop {
        if cur.join(filename).is_file() {
            return Some(cur);
        }
        if cur == root {
            return None;
        }
        cur = cur.parent()?;
    }
}

fn parse_oxlint(stdout: &str) -> Option<Vec<LintDiagnostic>> {
    let v: Value = serde_json::from_str(stdout.trim()).ok()?;
    let items = v.get("diagnostics")?.as_array()?;
    let mut out = Vec::new();
    for item in items {
        let severity = match item["severity"].as_str().unwrap_or("warning") {
            "error" => "error",
            "advice" | "info" => "info",
            _ => "warning",
        };
        let label = item["labels"].as_array().and_then(|l| l.first());
        let span = label.and_then(|l| l.get("span"));
        let line = span.and_then(|s| s["line"].as_u64()).unwrap_or(1).max(1) as u32;
        let col = span.and_then(|s| s["column"].as_u64()).unwrap_or(1).max(1) as u32;
        let len = span.and_then(|s| s["length"].as_u64()).unwrap_or(1).max(1) as u32;
        out.push(LintDiagnostic {
            line,
            col,
            end_line: line,
            end_col: col.saturating_add(len),
            severity: severity.into(),
            message: item["message"].as_str().unwrap_or("").to_string(),
            source: "oxlint".into(),
            code: item["code"].as_str().map(str::to_string),
        });
    }
    Some(out)
}

fn parse_eslint(stdout: &str) -> Option<Vec<LintDiagnostic>> {
    let arr: Vec<Value> = serde_json::from_str(stdout.trim()).ok()?;
    let mut out = Vec::new();
    for file in arr {
        let Some(msgs) = file["messages"].as_array() else {
            continue;
        };
        for m in msgs {
            let sev = match m["severity"].as_u64().unwrap_or(1) {
                2 => "error",
                0 => "info",
                _ => "warning",
            };
            let line = m["line"].as_u64().unwrap_or(1).max(1) as u32;
            let col = m["column"].as_u64().unwrap_or(1).max(1) as u32;
            let end_line = m["endLine"].as_u64().unwrap_or(line as u64).max(1) as u32;
            let end_col = m["endColumn"].as_u64().unwrap_or(col as u64 + 1).max(1) as u32;
            out.push(LintDiagnostic {
                line,
                col,
                end_line,
                end_col,
                severity: sev.into(),
                message: m["message"].as_str().unwrap_or("").to_string(),
                source: "eslint".into(),
                code: m["ruleId"].as_str().map(str::to_string),
            });
        }
    }
    Some(out)
}

fn parse_biome(stdout: &str) -> Option<Vec<LintDiagnostic>> {
    let v: Value = serde_json::from_str(stdout.trim()).ok()?;
    let items = v.get("diagnostics")?.as_array()?;
    let mut out = Vec::new();
    for item in items {
        let sev = match item["severity"].as_str().unwrap_or("warning") {
            "error" | "fatal" => "error",
            "information" | "hint" => "info",
            _ => "warning",
        };
        let message = item["description"]
            .as_str()
            .or_else(|| item["message"].as_str())
            .unwrap_or("Lint issue")
            .to_string();
        out.push(LintDiagnostic {
            line: 1,
            col: 1,
            end_line: 1,
            end_col: 1,
            severity: sev.into(),
            message,
            source: "biome".into(),
            code: item["category"].as_str().map(str::to_string),
        });
    }
    Some(out)
}

fn parse_ruff(stdout: &str) -> Option<Vec<LintDiagnostic>> {
    let arr: Vec<Value> = serde_json::from_str(stdout.trim()).ok()?;
    let mut out = Vec::new();
    for item in arr {
        let line = item["location"]["row"].as_u64().unwrap_or(1).max(1) as u32;
        let col = item["location"]["column"].as_u64().unwrap_or(1).max(1) as u32;
        let end_line = item["end_location"]["row"]
            .as_u64()
            .unwrap_or(line as u64)
            .max(1) as u32;
        let end_col = item["end_location"]["column"]
            .as_u64()
            .unwrap_or(col as u64 + 1)
            .max(1) as u32;
        let code = item["code"].as_str().map(str::to_string);
        let severity = if code
            .as_deref()
            .is_some_and(|c| c.starts_with('E') || c.starts_with('F'))
        {
            "error"
        } else {
            "warning"
        };
        out.push(LintDiagnostic {
            line,
            col,
            end_line,
            end_col,
            severity: severity.into(),
            message: item["message"].as_str().unwrap_or("").to_string(),
            source: "ruff".into(),
            code,
        });
    }
    Some(out)
}

fn parse_shellcheck(stdout: &str) -> Option<Vec<LintDiagnostic>> {
    let arr: Vec<Value> = serde_json::from_str(stdout.trim()).ok()?;
    let mut out = Vec::new();
    for item in arr {
        let sev = match item["level"].as_str().unwrap_or("warning") {
            "error" => "error",
            "info" | "style" => "info",
            _ => "warning",
        };
        let line = item["line"].as_u64().unwrap_or(1).max(1) as u32;
        let col = item["column"].as_u64().unwrap_or(1).max(1) as u32;
        let end_line = item["endLine"].as_u64().unwrap_or(line as u64).max(1) as u32;
        let end_col = item["endColumn"].as_u64().unwrap_or(col as u64 + 1).max(1) as u32;
        let code = item["code"].as_u64().map(|c| format!("SC{c}"));
        out.push(LintDiagnostic {
            line,
            col,
            end_line,
            end_col,
            severity: sev.into(),
            message: item["message"].as_str().unwrap_or("").to_string(),
            source: "shellcheck".into(),
            code,
        });
    }
    Some(out)
}

fn parse_cargo_check(stdout: &str, target_file: &Path, rel: &str) -> Vec<LintDiagnostic> {
    let mut out = Vec::new();
    let target_name = target_file
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let norm_rel = rel.replace('\\', "/");

    for line in stdout.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if v["reason"].as_str() != Some("compiler-message") {
            continue;
        }
        let msg = &v["message"];
        let level = msg["level"].as_str().unwrap_or("warning");
        if level == "note" || level == "help" {
            continue;
        }
        let severity = match level {
            "error" | "failure-note" => "error",
            _ => "warning",
        };
        let Some(spans) = msg["spans"].as_array() else {
            continue;
        };
        let primary = spans
            .iter()
            .find(|s| s["is_primary"].as_bool() == Some(true))
            .or_else(|| spans.first());
        let Some(span) = primary else {
            continue;
        };
        let file_name = span["file_name"].as_str().unwrap_or("").replace('\\', "/");
        if !norm_rel.ends_with(&file_name) && !file_name.ends_with(&norm_rel) {
            // Also check filename match when cargo is run from workspace member dir
            if !file_name.ends_with(target_name) || file_name.is_empty() {
                continue;
            }
            if !norm_rel.contains(&file_name) && file_name != target_name {
                continue;
            }
        }
        out.push(LintDiagnostic {
            line: span["line_start"].as_u64().unwrap_or(1).max(1) as u32,
            col: span["column_start"].as_u64().unwrap_or(1).max(1) as u32,
            end_line: span["line_end"].as_u64().unwrap_or(1).max(1) as u32,
            end_col: span["column_end"].as_u64().unwrap_or(1).max(1) as u32,
            severity: severity.into(),
            message: msg["message"].as_str().unwrap_or("").to_string(),
            source: "rustc".into(),
            code: msg["code"]["code"].as_str().map(str::to_string),
        });
    }
    out
}

fn parse_python_compile(stderr: &str) -> Vec<LintDiagnostic> {
    let mut line_num = 1u32;
    for l in stderr.lines() {
        if let Some((_, rest)) = l.split_once(", line ")
            && let Some(n) = rest.split(|c: char| !c.is_ascii_digit()).next()
            && let Ok(parsed) = n.parse::<u32>()
        {
            line_num = parsed.max(1);
        }
    }
    let message = stderr
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("Python syntax error")
        .trim()
        .to_string();
    vec![LintDiagnostic {
        line: line_num,
        col: 1,
        end_line: line_num,
        end_col: 1,
        severity: "error".into(),
        message,
        source: "python".into(),
        code: None,
    }]
}

fn parse_shell_syntax(stderr: &str, tool: &str) -> Vec<LintDiagnostic> {
    let mut out = Vec::new();
    for raw in stderr.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Pattern: "<file>: line <n>: <msg>"
        if let Some((_, rest)) = trimmed.split_once(": line ")
            && let Some((num, msg)) = rest.split_once(':')
            && let Ok(line) = num.trim().parse::<u32>()
        {
            out.push(LintDiagnostic {
                line: line.max(1),
                col: 1,
                end_line: line.max(1),
                end_col: 1,
                severity: "error".into(),
                message: msg.trim().to_string(),
                source: tool.into(),
                code: None,
            });
        }
    }
    if out.is_empty() && !stderr.trim().is_empty() {
        out.push(LintDiagnostic {
            line: 1,
            col: 1,
            end_line: 1,
            end_col: 1,
            severity: "error".into(),
            message: stderr
                .lines()
                .next()
                .unwrap_or("Syntax error")
                .trim()
                .into(),
            source: tool.into(),
            code: None,
        });
    }
    out
}

fn parse_colon_diagnostics(stderr: &str, target_file: &Path, source: &str) -> Vec<LintDiagnostic> {
    let name = target_file
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let mut out = Vec::new();
    for raw in stderr.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let parts: Vec<&str> = line.splitn(4, ':').collect();
        if parts.len() >= 3
            && (parts[0].ends_with(name) || parts[0].is_empty())
            && let Ok(ln) = parts[1].trim().parse::<u32>()
        {
            let (col, msg) = if parts.len() == 4
                && let Ok(c) = parts[2].trim().parse::<u32>()
            {
                (c.max(1), parts[3].trim().to_string())
            } else {
                (1, parts[2..].join(":").trim().to_string())
            };
            let sev = if msg.to_lowercase().contains("warning") {
                "warning"
            } else {
                "error"
            };
            out.push(LintDiagnostic {
                line: ln.max(1),
                col,
                end_line: ln.max(1),
                end_col: col + 1,
                severity: sev.into(),
                message: msg,
                source: source.into(),
                code: None,
            });
        }
    }
    out
}

fn parse_yamllint(stdout: &str) -> Vec<LintDiagnostic> {
    let mut out = Vec::new();
    for line in stdout.lines() {
        // "<path>:<line>:<col>: [warning|error] <msg>"
        let parts: Vec<&str> = line.splitn(4, ':').collect();
        if parts.len() == 4
            && let Ok(ln) = parts[1].trim().parse::<u32>()
            && let Ok(col) = parts[2].trim().parse::<u32>()
        {
            let rest = parts[3].trim();
            let (sev, msg) = if let Some(m) = rest.strip_prefix("[error]") {
                ("error", m.trim())
            } else if let Some(m) = rest.strip_prefix("[warning]") {
                ("warning", m.trim())
            } else {
                ("warning", rest)
            };
            out.push(LintDiagnostic {
                line: ln.max(1),
                col: col.max(1),
                end_line: ln.max(1),
                end_col: col.max(1) + 1,
                severity: sev.into(),
                message: msg.into(),
                source: "yamllint".into(),
                code: None,
            });
        }
    }
    out
}

fn parse_php_lint(text: &str) -> Vec<LintDiagnostic> {
    let mut line = 1u32;
    if let Some((_, rest)) = text.rsplit_once(" on line ")
        && let Some(n) = rest.split(|c: char| !c.is_ascii_digit()).next()
        && let Ok(parsed) = n.parse::<u32>()
    {
        line = parsed.max(1);
    }
    let msg = text
        .lines()
        .find(|l| l.contains("error:"))
        .unwrap_or("PHP syntax error")
        .trim()
        .to_string();
    vec![LintDiagnostic {
        line,
        col: 1,
        end_line: line,
        end_col: 1,
        severity: "error".into(),
        message: msg,
        source: "php".into(),
        code: None,
    }]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_paths_only_inside_workspace() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();

        let ok = resolve_in_root(dir.path(), "src/main.rs", false).unwrap();
        assert!(ok.ends_with("src/main.rs"));

        let new_file = resolve_in_root(dir.path(), "src/new_mod/lib.rs", true).unwrap();
        assert!(new_file.ends_with("src/new_mod/lib.rs"));

        assert!(resolve_in_root(dir.path(), "../escape.txt", true).is_err());
        assert!(resolve_in_root(dir.path(), "/etc/passwd", false).is_err());
        assert!(resolve_in_root(dir.path(), ".git/config", false).is_err());
    }

    #[test]
    fn parses_oxlint_json() {
        let sample = r#"{"diagnostics":[{"message":"unused variable","code":"eslint(no-unused-vars)","severity":"warning","labels":[{"span":{"line":4,"column":9,"length":3}}]}]}"#;
        let out = parse_oxlint(sample).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].line, 4);
        assert_eq!(out[0].col, 9);
        assert_eq!(out[0].end_col, 12);
        assert_eq!(out[0].severity, "warning");
        assert_eq!(out[0].source, "oxlint");
    }

    #[test]
    fn parses_ruff_json() {
        let sample = r#"[{"code":"F401","message":"`os` imported but unused","location":{"row":1,"column":8},"end_location":{"row":1,"column":10}}]"#;
        let out = parse_ruff(sample).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].severity, "error");
        assert_eq!(out[0].line, 1);
        assert_eq!(out[0].col, 8);
    }

    #[test]
    fn parses_cargo_check_json() {
        let sample = r#"{"reason":"compiler-message","message":{"code":{"code":"E0425"},"level":"error","message":"cannot find value `x`","spans":[{"file_name":"src/main.rs","line_start":3,"line_end":3,"column_start":5,"column_end":6,"is_primary":true}]}}"#;
        let out = parse_cargo_check(sample, Path::new("/repo/src/main.rs"), "src/main.rs");
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].line, 3);
        assert_eq!(out[0].code.as_deref(), Some("E0425"));
    }

    #[test]
    fn parses_shellcheck_json() {
        let sample = r#"[{"line":2,"column":6,"endLine":2,"endColumn":10,"level":"warning","code":2086,"message":"Double quote to prevent globbing."}]"#;
        let out = parse_shellcheck(sample).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].code.as_deref(), Some("SC2086"));
    }

    #[test]
    fn creates_renames_deletes_and_formats_in_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pkg.json");
        let res = format_buffer(dir.path(), &path, "pkg.json", "{\"b\":1,\"a\":2}");
        assert!(res.formatted);
        assert!(res.content.contains("\n  \"a\": 2"));
        assert!(res.content.contains("\n  \"b\": 1"));

        let created = resolve_in_root(dir.path(), "sub/file.txt", true).unwrap();
        std::fs::create_dir_all(created.parent().unwrap()).unwrap();
        std::fs::write(&created, b"hi").unwrap();
        let renamed = resolve_in_root(dir.path(), "sub/renamed.txt", true).unwrap();
        std::fs::rename(&created, &renamed).unwrap();
        assert!(renamed.is_file());
        std::fs::remove_file(&renamed).unwrap();
        assert!(!renamed.exists());
    }
}
