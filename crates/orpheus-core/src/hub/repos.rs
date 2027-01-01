//! Tasks over more than one repository, and tasks without a project.
use super::*;
use crate::agent::TaskRepo;
use crate::worktree::git;

/// Beyond this many, a task takes only the repositories picked for it.
const ALL_REPOS: usize = 8;
const MAX_FOUND: usize = 64;

/// A repository a task of the project can work in besides the project itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectRepo {
    pub name: String,
    pub path: String,
    /// Added in Settings, rather than found inside the project's folder.
    pub added: bool,
}

/// A checkout of a task, whichever of its repositories it is.
pub(super) struct Place {
    pub project: PathBuf,
    pub tree: Option<PathBuf>,
    pub branch: Option<String>,
    pub base_branch: Option<String>,
    pub cwd: PathBuf,
}

fn is_repo(dir: &Path) -> bool {
    dir.join(".git").exists()
}

/// Repositories directly inside a folder, or one level further down.
fn found(root: &Path) -> Vec<PathBuf> {
    let folders = |dir: &Path| {
        let mut all: Vec<PathBuf> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                let name = p.file_name().unwrap_or_default().to_string_lossy();
                p.is_dir() && !p.is_symlink() && !name.starts_with('.') && name != "node_modules"
            })
            .collect();
        all.sort();
        all
    };
    let mut repos = Vec::new();
    for dir in folders(root) {
        if is_repo(&dir) {
            repos.push(dir);
        } else {
            repos.extend(folders(&dir).into_iter().filter(|d| is_repo(d)));
        }
        if repos.len() >= MAX_FOUND {
            break;
        }
    }
    repos.truncate(MAX_FOUND);
    repos
}

impl Hub {
    /// Where chats without a project keep their folders.
    pub fn scratch(&self) -> Result<String> {
        let root = self.config.data_dir.join("scratch");
        std::fs::create_dir_all(&root)?;
        Ok(crate::platform::canonical(&root)?
            .to_string_lossy()
            .into_owned())
    }

    /// A folder of its own for a chat without a project.
    pub(super) fn scratch_folder(&self, project: &str, prompt: &str) -> Result<Option<String>> {
        if Path::new(project) != self.config.data_dir.join("scratch")
            && self.scratch().ok().as_deref() != Some(project)
        {
            return Ok(None);
        }
        let day = chrono::Local::now().format("%Y-%m-%d");
        let name = worktree::slug(&status::first_line(prompt, 40));
        let mut dir = Path::new(project).join(format!("{day}-{name}"));
        let mut n = 2;
        while dir.exists() {
            dir = Path::new(project).join(format!("{day}-{name}-{n}"));
            n += 1;
        }
        std::fs::create_dir(&dir)?;
        Ok(Some(dir.to_string_lossy().into_owned()))
    }

    /// Makes a project of the folder of a chat without one. Its files stay where they are.
    pub fn adopt_scratch(self: &Arc<Self>, id: &str) -> Result<String> {
        let a = self.agent(id)?;
        anyhow::ensure!(
            a.project == self.scratch()? && a.cwd != a.project,
            "this task already has a project"
        );
        anyhow::ensure!(
            is_free(a.state) || a.state == AgentState::Exited,
            "wait for the turn to end"
        );
        let dir = Path::new(&a.cwd);
        if !is_repo(dir) {
            git(dir, &["init", "-q", "-b", "main"])?;
        }
        let project = self.add_project(&a.cwd)?;
        let branch = worktree::current_branch(dir);
        self.update(id, |a| {
            a.project.clone_from(&project);
            a.branch = branch;
        });
        Ok(project)
    }

    pub fn project_repos(&self, project: &str) -> Vec<ProjectRepo> {
        let root = Path::new(project);
        let inside = if is_repo(root) {
            Vec::new()
        } else {
            found(root)
        };
        let added = self
            .settings()
            .project_overrides
            .get(project)
            .map(|o| o.folders.clone())
            .unwrap_or_default();
        let mut repos: Vec<ProjectRepo> = Vec::new();
        let all = inside
            .into_iter()
            .map(|p| (p, false))
            .chain(added.into_iter().map(|p| (PathBuf::from(p), true)));
        for (path, added) in all {
            if path == root || !path.is_dir() || repos.iter().any(|r| Path::new(&r.path) == path) {
                continue;
            }
            let short = path.strip_prefix(root).map_or_else(
                |_| {
                    path.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                },
                |p| p.to_string_lossy().replace('\\', "/"),
            );
            // Names tell the repositories apart in the diff.
            let mut name = short.clone();
            let mut n = 2;
            while repos.iter().any(|r| r.name == name) {
                name = format!("{short}-{n}");
                n += 1;
            }
            repos.push(ProjectRepo {
                name,
                path: path.to_string_lossy().into_owned(),
                added,
            });
        }
        repos
    }

    /// The repositories a new task takes, each on the task's branch when it has worktrees.
    pub(super) fn open_repos(
        &self,
        project: &str,
        chosen: Option<&[String]>,
        branch: Option<&str>,
        task_dir: &Path,
        worktrees: &Path,
    ) -> Result<Vec<TaskRepo>> {
        let all = self.project_repos(project);
        let wanted: Vec<ProjectRepo> = match chosen {
            Some(names) => all
                .into_iter()
                .filter(|r| names.contains(&r.name))
                .collect(),
            None if all.len() <= ALL_REPOS => all,
            None => Vec::new(),
        };
        let mut opened = Vec::new();
        for repo in wanted {
            let path = Path::new(&repo.path);
            match self.open_repo(&repo, branch, task_dir, worktrees) {
                Ok(task) => opened.push(task),
                Err(e) => {
                    close_repos(&opened, true);
                    return Err(e.context(format!("opening {}", path.display())));
                }
            }
        }
        Ok(opened)
    }

    fn open_repo(
        &self,
        repo: &ProjectRepo,
        branch: Option<&str>,
        task_dir: &Path,
        worktrees: &Path,
    ) -> Result<TaskRepo> {
        let path = Path::new(&repo.path);
        let head = worktree::head(path);
        let mut task = TaskRepo {
            name: repo.name.clone(),
            project: repo.path.clone(),
            cwd: repo.path.clone(),
            worktree: None,
            branch: worktree::current_branch(path),
            base: head.clone(),
            base_branch: None,
        };
        // Without a commit there is nothing to branch from, so it is used in place.
        let (Some(branch), Some(_)) = (branch, head) else {
            return Ok(task);
        };
        task.base_branch = worktree::current_branch(path);
        let (dir, name) = if repo.added {
            worktree::create(path, worktrees, branch, "HEAD")?
        } else {
            // Inside the project's folder it keeps its place in the task's folder.
            let dir = task_dir.join(&repo.name);
            (
                dir.clone(),
                worktree::create_at(path, &dir, branch, "HEAD")?,
            )
        };
        let dir = dir.to_string_lossy().into_owned();
        task.base = worktree::head(Path::new(&dir));
        task.cwd.clone_from(&dir);
        task.worktree = Some(dir);
        task.branch = Some(name);
        Ok(task)
    }

    /// One of the checkouts of a task; the task's own without a name.
    pub(super) fn place(&self, id: &str, repo: Option<&str>) -> Result<Place> {
        let a = self.agent(id)?;
        let Some(name) = repo.filter(|r| !r.is_empty()) else {
            return Ok(Place {
                project: a.project.into(),
                tree: a.worktree.map(Into::into),
                branch: a.branch,
                base_branch: a.base_branch,
                cwd: a.cwd.into(),
            });
        };
        let r = a
            .repos
            .into_iter()
            .find(|r| r.name == name)
            .context("this task does not use that repository")?;
        Ok(Place {
            project: r.project.into(),
            tree: r.worktree.map(Into::into),
            branch: r.branch,
            base_branch: r.base_branch,
            cwd: r.cwd.into(),
        })
    }

    /// What an agent is told about the other repositories of its task.
    pub(super) fn repos_guide(a: &Agent) -> Option<String> {
        if a.repos.is_empty() {
            return None;
        }
        let lines: Vec<String> = a
            .repos
            .iter()
            .map(|r| {
                let branch = r.branch.as_deref().unwrap_or("no branch");
                format!("- {}: {} (on {branch})", r.name, r.cwd)
            })
            .collect();
        Some(format!(
            "# Repositories\nThis task covers more than one git repository. Each has its own history: commit in the one you changed.\n{}",
            lines.join("\n")
        ))
    }
}

/// Prepares the folder of a task in a project that is not a repository itself:
/// its repositories get worktrees in it, and the rest of it is linked.
pub(super) fn task_folder(
    project: &Path,
    worktrees: &Path,
    branch: &str,
    repos: &[ProjectRepo],
) -> Result<(PathBuf, String)> {
    let name = project
        .file_name()
        .map_or("project".into(), |n| n.to_string_lossy().into_owned());
    let free = |b: &str| {
        !worktrees.join(&name).join(b.replace('/', "-")).exists()
            && repos.iter().all(|r| {
                let at = format!("refs/heads/{b}");
                git(
                    Path::new(&r.path),
                    &["show-ref", "--verify", "--quiet", &at],
                )
                .is_err()
            })
    };
    let (mut chosen, mut n) = (branch.to_string(), 2);
    while !free(&chosen) {
        chosen = format!("{branch}-{n}");
        n += 1;
    }
    let dir = worktrees.join(&name).join(chosen.replace('/', "-"));
    std::fs::create_dir_all(&dir)?;
    for entry in std::fs::read_dir(project)?.flatten() {
        let holds_repo = repos
            .iter()
            .any(|r| Path::new(&r.path).starts_with(entry.path()));
        if !holds_repo {
            crate::platform::link(&entry.path(), &dir.join(entry.file_name()))?;
        }
    }
    Ok((dir, chosen))
}

/// Removes the worktrees of a task's other repositories. The branches stay.
pub(super) fn close_repos(repos: &[TaskRepo], force: bool) {
    for repo in repos {
        if let Some(dir) = &repo.worktree
            && let Err(e) = worktree::remove(Path::new(&repo.project), Path::new(dir), force)
        {
            eprintln!("orpheus: removing {dir}: {e:#}");
        }
    }
}

/// Removes the folder [`task_folder`] made. What it links to is not followed.
pub(super) fn remove_task_folder(dir: &Path) -> Result<()> {
    for entry in std::fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        if crate::platform::is_link(&path) {
            crate::platform::unlink(&path)?;
        } else if path.is_dir() {
            // Only empty once its worktrees are gone; anything else left is kept.
            let _ = remove_task_folder(&path);
        }
    }
    std::fs::remove_dir(dir).context("the task's folder still has files")
}
