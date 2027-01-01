//! Per-turn snapshots use a disposable index. Never stage in the user's index.
use super::*;
use crate::worktree::git;
use anyhow::ensure;
use rusqlite::params;

#[derive(Serialize)]
pub struct Turn {
    pub id: i64,
    pub prompt: String,
    pub created: i64,
    pub complete: bool,
}

fn indexed(cwd: &Path, index: &Path, args: &[&str]) -> Result<String> {
    let out = crate::platform::command("git")
        .current_dir(cwd)
        .env("GIT_INDEX_FILE", index)
        .args(args)
        .output()?;
    ensure!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    Ok(String::from_utf8(out.stdout)?.trim().to_owned())
}

pub(super) fn snapshot(cwd: &Path, index: &Path) -> Result<String> {
    indexed(cwd, index, &["read-tree", "HEAD"])?;
    indexed(cwd, index, &["add", "-A", "--", "."])?;
    let tree = indexed(cwd, index, &["write-tree"])?;
    git(
        cwd,
        &[
            "update-ref",
            &format!("refs/orpheus/checkpoints/{tree}"),
            &tree,
        ],
    )?;
    Ok(tree)
}

impl Hub {
    pub(super) fn capture_turn(&self, a: &Agent, prompt: &str) {
        if prompt.trim().is_empty() || a.base.is_none() || a.kind == AgentKind::Shell {
            return;
        }
        let _lock = self.turn_lock.lock().unwrap();
        let capture = || -> Result<()> {
            let cwd = Path::new(&a.cwd);
            let dir = tempfile::tempdir()?;
            let base = worktree::head(cwd).context("No commit")?;
            let tree = snapshot(cwd, &dir.path().join("index"))?;
            self.store.lock().unwrap().db.execute(
                "INSERT INTO turns(agent,prompt,base,before_tree,created) VALUES (?1,?2,?3,?4,?5)",
                params![a.id, prompt, base, tree, now_ms() as i64],
            )?;
            Ok(())
        };
        if let Err(e) = capture() {
            eprintln!("orpheus: checkpoint unavailable: {e:#}");
        }
    }

    pub(super) fn complete_turn(&self, id: &str) {
        let _lock = self.turn_lock.lock().unwrap();
        let finish = || -> Result<()> {
            let a = self.agent(id)?;
            let turn:Option<i64>=self.store.lock().unwrap().db.query_row(
                "SELECT max(id) FROM turns WHERE agent=?1 AND after_tree IS NULL AND id=(SELECT max(id) FROM turns WHERE agent=?1)",[id],|row|row.get(0))?;
            if let Some(turn) = turn {
                let dir = tempfile::tempdir()?;
                let tree = snapshot(Path::new(&a.cwd), &dir.path().join("index"))?;
                self.store.lock().unwrap().db.execute(
                    "UPDATE turns SET after_tree=?1 WHERE id=?2",
                    params![tree, turn],
                )?;
            }
            Ok(())
        };
        if let Err(e) = finish() {
            eprintln!("orpheus: finishing checkpoint: {e:#}");
        }
    }

    pub fn turns(&self, id: &str) -> Result<Vec<Turn>> {
        self.agent(id)?;
        let store = self.store.lock().unwrap();
        let mut q=store.db.prepare("SELECT id,prompt,created,after_tree IS NOT NULL FROM turns WHERE agent=?1 ORDER BY id DESC LIMIT 100")?;
        Ok(q.query_map([id], |r| {
            Ok(Turn {
                id: r.get(0)?,
                prompt: r.get(1)?,
                created: r.get(2)?,
                complete: r.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?)
    }

    fn trees(&self, id: &str, turn: i64) -> Result<(String, String, Option<String>)> {
        Ok(self.store.lock().unwrap().db.query_row(
            "SELECT base,before_tree,after_tree FROM turns WHERE agent=?1 AND id=?2",
            params![id, turn],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?)
    }
    pub fn turn_diff(&self, id: &str, turn: i64) -> Result<String> {
        let a = self.agent(id)?;
        let (_, before, after) = self.trees(id, turn)?;
        let cwd = Path::new(&a.cwd);
        if let Some(after) = after {
            let patch = git(
                cwd,
                &[
                    "diff",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-textconv",
                    &before,
                    &after,
                    "--",
                ],
            )?;
            Ok(patch.chars().take(1_000_000).collect())
        } else {
            git_diff::patch(cwd, &before)
        }
    }

    /// Restore only the files, never reset a branch or touch the real index.
    pub fn restore_turn(&self, id: &str, turn: i64) -> Result<String> {
        let _lock = self.turn_lock.lock().unwrap();
        let _editor = self.editor_writes.lock().unwrap();
        let a = self.agent(id)?;
        let cwd = Path::new(&a.cwd);
        ensure!(
            a.state == AgentState::Exited && a.worktree.as_deref() == Some(&a.cwd),
            "Stop the task in its isolated worktree first"
        );
        ensure!(
            git(cwd, &["rev-parse", "--show-prefix"])?.trim().is_empty(),
            "Not a worktree root"
        );
        let project = Path::new(&a.project);
        ensure!(
            crate::platform::canonical(cwd)? != crate::platform::canonical(project)?,
            "Cannot restore the primary checkout"
        );
        ensure!(
            self.list_worktrees()?.iter().any(|w| w.path == a.cwd
                && w.project == a.project
                && w.agent_state == Some(AgentState::Exited)),
            "Worktree in use or unmanaged"
        );
        ensure!(
            !self
                .agents()
                .iter()
                .any(|other| other.id != id && Path::new(&other.cwd).starts_with(cwd))
                && !self
                    .terminals()
                    .iter()
                    .any(|t| Path::new(&t.project).starts_with(cwd)),
            "Worktree shared with another task or terminal"
        );
        let (base, target, _) = self.trees(id, turn)?;
        ensure!(
            worktree::head(cwd).as_ref() == Some(&base),
            "HEAD changed since this turn"
        );
        git(cwd, &["diff", "--cached", "--quiet", "HEAD", "--"])
            .context("Commit or unstage changes before restoring")?;
        let temp = tempfile::tempdir()?;
        let index = temp.path().join("index");
        let current = snapshot(cwd, &index)?;
        indexed(cwd, &index, &["read-tree", "-m", "-u", &current, &target])
            .with_context(|| format!("Recovery tree refs/orpheus/checkpoints/{current}"))?;
        Ok(format!("refs/orpheus/checkpoints/{current}"))
    }
}
