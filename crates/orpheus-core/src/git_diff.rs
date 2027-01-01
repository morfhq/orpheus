//! Difference between the base commit and what is on disk now.

use std::path::Path;

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::worktree::git;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileStat {
    pub path: String,
    pub added: u32,
    pub removed: u32,
    pub untracked: bool,
}

/// Lines added and removed between two versions of a text.
pub(crate) fn changed_lines(old: &str, new: &str) -> (u32, u32) {
    let (old, new): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let same =
        |pairs: &mut dyn Iterator<Item = (&&str, &&str)>| pairs.take_while(|(a, b)| a == b).count();
    let head = same(&mut old.iter().zip(&new));
    let (old, new) = (&old[head..], &new[head..]);
    let tail = same(&mut old.iter().rev().zip(new.iter().rev()));
    let (old, new) = (&old[..old.len() - tail], &new[..new.len() - tail]);
    // The longest common part of what is left; a huge rewrite counts whole.
    let mut common = 0;
    if old.len() * new.len() <= 4_000_000 {
        let mut row = vec![0u32; new.len() + 1];
        for a in old {
            let mut corner = 0;
            for (i, b) in new.iter().enumerate() {
                let above = row[i + 1];
                row[i + 1] = if a == b {
                    corner + 1
                } else {
                    above.max(row[i])
                };
                corner = above;
            }
        }
        common = row[new.len()];
    }
    (new.len() as u32 - common, old.len() as u32 - common)
}

const MAX_COUNT_BYTES: u64 = 2 * 1024 * 1024;
const MAX_PATCH_BYTES: usize = 1024 * 1024;

fn untracked(dir: &Path) -> Result<Vec<String>> {
    let out = git(dir, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    Ok(out
        .split('\0')
        .filter(|p| !p.is_empty())
        .map(String::from)
        .collect())
}

fn count_lines(path: &Path) -> u32 {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.len() <= MAX_COUNT_BYTES => std::fs::read(path)
            .ok()
            .filter(|b| !b.contains(&0))
            .map_or(0, |b| String::from_utf8_lossy(&b).lines().count() as u32),
        _ => 0,
    }
}

pub fn stats(dir: &Path, base: &str) -> Result<Vec<FileStat>> {
    let out = git(
        dir,
        &["diff", "--numstat", "--no-renames", "-z", base, "--"],
    )?;
    let mut files: Vec<FileStat> = out
        .split('\0')
        .filter_map(|record| {
            let mut parts = record.splitn(3, '\t');
            let added = parts.next()?;
            let removed = parts.next()?;
            let path = parts.next()?;
            Some(FileStat {
                path: path.to_string(),
                // Binary files show up as "-".
                added: added.parse().unwrap_or(0),
                removed: removed.parse().unwrap_or(0),
                untracked: false,
            })
        })
        .collect();
    for path in untracked(dir)? {
        let added = count_lines(&dir.join(&path));
        files.push(FileStat {
            path,
            added,
            removed: 0,
            untracked: true,
        });
    }
    Ok(files)
}

pub fn patch(dir: &Path, base: &str) -> Result<String> {
    patch_in(dir, base, "")
}

/// The patch with `folder` before every path, for one repository among several.
pub fn patch_in(dir: &Path, base: &str, folder: &str) -> Result<String> {
    // The interface reads the `a/` and `b/` prefixes, which `diff.mnemonicPrefix`
    // and `diff.noprefix` would change.
    let (src, dst) = (
        format!("--src-prefix=a/{folder}"),
        format!("--dst-prefix=b/{folder}"),
    );
    let args = [
        "diff",
        "--no-color",
        "--no-ext-diff",
        &src,
        &dst,
        base,
        "--",
    ];
    let mut text = git(dir, &args)?;
    for path in untracked(dir)? {
        if text.len() > MAX_PATCH_BYTES {
            break;
        }
        let lines = count_lines(&dir.join(&path));
        text.push_str(&format!(
            "diff --git a/{folder}{path} b/{folder}{path}\nnew file ({lines} lines)\n"
        ));
        if lines > 0
            && let Ok(content) = std::fs::read_to_string(dir.join(&path))
        {
            for line in content.lines() {
                text.push('+');
                text.push_str(line);
                text.push('\n');
            }
        }
    }
    if text.len() > MAX_PATCH_BYTES {
        let mut cut = MAX_PATCH_BYTES;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n… diff truncated (larger than 1 MiB)\n");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_changed_lines() {
        assert_eq!(changed_lines("", "a\nb\n"), (2, 0));
        assert_eq!(changed_lines("a\nb\nc\n", "a\nx\nc\n"), (1, 1));
        assert_eq!(changed_lines("a\nb\nc\nd", "x\nb\ny\nd"), (2, 2));
        assert_eq!(changed_lines("same", "same"), (0, 0));
    }
}
