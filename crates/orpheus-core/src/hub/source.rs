//! Git actions bound to the task checkout. Only literal paths returned by Git are accepted.
use super::*;
use crate::worktree::git;
use anyhow::ensure;

#[derive(Serialize)]
pub struct Source {
    pub branch: Option<String>,
    pub branches: Vec<String>,
    pub changes: Vec<Change>,
    pub history: Vec<(String, String)>,
    pub upstream: Option<String>,
    pub patch: Option<String>,
}
#[derive(Serialize)]
pub struct Change {
    pub path: String,
    pub index: String,
    pub working: String,
}

fn changes(cwd: &Path) -> Result<Vec<Change>> {
    git(
        cwd,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--no-renames",
        ],
    )?
    .split_terminator('\0')
    .map(|s| {
        ensure!(
            s.as_bytes().get(2) == Some(&b' ') && s.is_char_boundary(1) && s.is_char_boundary(2),
            "Unreadable Git status"
        );
        Ok(Change {
            index: s[..1].into(),
            working: s[1..2].into(),
            path: s[3..].into(),
        })
    })
    .collect()
}
impl Hub {
    pub fn source(
        self: &Arc<Self>,
        id: &str,
        repo: Option<&str>,
        action: &str,
        value: &str,
    ) -> Result<Source> {
        let _lock = self.turn_lock.lock().unwrap();
        let _editor = self.editor_writes.lock().unwrap();
        let place = self.place(id, repo)?;
        let cwd = place.cwd.as_path();
        ensure!(
            git(cwd, &["rev-parse", "--show-prefix"])?.trim().is_empty(),
            "Open the repository root to manage Git"
        );
        let branches = worktree::branches(cwd)?;
        let current = worktree::current_branch(cwd);
        let upstream = || {
            git(cwd, &["rev-parse", "--abbrev-ref", "@{upstream}"])
                .ok()
                .map(|s| s.trim().to_owned())
        };
        if !matches!(action, "list" | "show") {
            ensure!(
                !self
                    .agents()
                    .iter()
                    .any(|other| Path::new(&other.cwd).starts_with(cwd)
                        && other.state != AgentState::Exited
                        && !is_free(other.state)),
                "Wait for tasks in this checkout to finish first"
            );
        }
        match action {
            "list" | "show" => {}
            "stage" | "unstage" => {
                let change = changes(cwd)?
                    .into_iter()
                    .find(|f| f.path == value)
                    .context("Select a changed file")?;
                if action == "stage" {
                    git(cwd, &["--literal-pathspecs", "add", "--", value])?;
                } else {
                    ensure!(
                        !matches!(change.index.as_str(), "?" | " "),
                        "No staged change"
                    );
                    if worktree::head(cwd).is_some() {
                        git(
                            cwd,
                            &["--literal-pathspecs", "restore", "--staged", "--", value],
                        )?;
                    } else {
                        git(cwd, &["--literal-pathspecs", "rm", "--cached", "--", value])?;
                    }
                }
            }
            "commit" => {
                ensure!(
                    !value.trim().is_empty() && value.len() < 64000,
                    "Enter a commit message"
                );
                git(cwd, &["commit", "-m", value])?;
            }
            "switch" | "pull" => {
                ensure!(
                    changes(cwd)?.is_empty(),
                    "Commit or stash local changes first"
                );
                if action == "switch" {
                    ensure!(branches.iter().any(|b| b == value), "Choose a local branch");
                    git(cwd, &["switch", "--", value])?;
                    for other in self.agents() {
                        self.update(&other.id, |o| {
                            for r in o.repos.iter_mut().filter(|r| Path::new(&r.cwd) == cwd) {
                                r.branch = Some(value.into());
                            }
                            if Path::new(&o.cwd) != cwd {
                                return;
                            }
                            o.branch = Some(value.into());
                            o.auto_pr = None;
                            o.auto_fix = false;
                            o.pr_sent.clear()
                        });
                    }
                } else {
                    ensure!(upstream().is_some(), "Configure an upstream first");
                    git(cwd, &["pull", "--ff-only"])?;
                }
            }
            "push" => {
                let branch = current.context("Select a branch first")?;
                if upstream().is_some() {
                    git(cwd, &["-c", "push.default=simple", "push"])?;
                } else {
                    git(
                        cwd,
                        &[
                            "push",
                            "--set-upstream",
                            "origin",
                            &format!("refs/heads/{branch}:refs/heads/{branch}"),
                        ],
                    )?;
                }
            }
            _ => bail!("Unknown Git action"),
        }
        let history: Vec<_> = if worktree::head(cwd).is_some() {
            git(cwd, &["log", "-50", "--format=%H%x09%s"])?
                .lines()
                .filter_map(|s| s.split_once('\t'))
                .map(|(h, s)| (h.to_string(), s.to_string()))
                .collect()
        } else {
            vec![]
        };
        let patch = if action == "show" {
            ensure!(
                history.iter().any(|(sha, _)| sha == value),
                "Select a commit from the history"
            );
            Some(
                git(
                    cwd,
                    &[
                        "show",
                        "--no-ext-diff",
                        "--no-color",
                        "--format=fuller",
                        value,
                        "--",
                    ],
                )?
                .chars()
                .take(500000)
                .collect(),
            )
        } else {
            None
        };
        Ok(Source {
            branch: worktree::current_branch(cwd),
            branches,
            upstream: upstream(),
            changes: changes(cwd)?,
            history,
            patch,
        })
    }
}
