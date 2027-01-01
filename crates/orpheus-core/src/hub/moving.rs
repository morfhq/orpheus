//! A task moved to another machine: its commits and uncommitted work go as a
//! git bundle, and its conversation as the history of a new session.
use super::*;
use crate::chat::Entry;
use crate::worktree::git;
use anyhow::ensure;
use base64::Engine;

const MAX_BUNDLE: u64 = 40 * 1024 * 1024;
/// How far back the two repositories are compared.
const ANCESTORS: &str = "--max-count=3000";

/// What another machine needs to go on with a task.
#[derive(Debug, Serialize, Deserialize)]
pub struct Package {
    pub kind: AgentKind,
    pub title: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission_mode: Option<String>,
    pub native: bool,
    pub issue: Option<IssueRef>,
    pub branch: String,
    pub base_branch: Option<String>,
    /// Commit its diff is computed from.
    pub base: String,
    pub head: String,
    /// A commit over `head` with what was not committed.
    pub work: Option<String>,
    /// Absent when the other repository has every commit already.
    pub bundle: Option<String>,
    pub history: Vec<Entry>,
}

fn is_commit(id: &str) -> bool {
    (40..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A ref that is gone when the move ends, however it ends.
struct Ref<'a> {
    repo: &'a Path,
    name: String,
}

impl<'a> Ref<'a> {
    fn new(repo: &'a Path, label: &str) -> Self {
        let name = format!("refs/orpheus/moves/{}-{label}", uuid::Uuid::new_v4());
        Ref { repo, name }
    }

    fn at(repo: &'a Path, label: &str, commit: &str) -> Result<Self> {
        let r = Ref::new(repo, label);
        git(repo, &["update-ref", &r.name, commit])?;
        Ok(r)
    }
}

impl Drop for Ref<'_> {
    fn drop(&mut self) {
        let _ = git(self.repo, &["update-ref", "-d", &self.name]);
    }
}

impl Hub {
    /// The commits a task stands on, for the other machine to say which it has.
    pub fn move_commits(&self, id: &str) -> Result<Vec<String>> {
        let a = self.movable(id)?;
        let out = git(Path::new(&a.cwd), &["rev-list", ANCESTORS, "HEAD"])?;
        Ok(out.lines().map(String::from).collect())
    }

    /// The newest of these commits that a project has.
    pub fn known_commit(&self, project: &str, commits: &[String]) -> Result<Option<String>> {
        ensure!(
            self.projects()?.iter().any(|p| p == project),
            "this folder is not a project here"
        );
        let has = |c: &String| {
            let object = format!("{c}^{{commit}}");
            git(Path::new(project), &["cat-file", "-e", &object]).is_ok()
        };
        // Once one is known its ancestors are too, so halving finds the first.
        let commits: Vec<String> = commits.iter().filter(|c| is_commit(c)).cloned().collect();
        let at = commits.partition_point(|c| !has(c));
        Ok(commits.get(at).cloned())
    }

    fn movable(&self, id: &str) -> Result<Agent> {
        let a = self.agent(id)?;
        ensure!(a.kind != AgentKind::Shell, "a terminal can't be moved");
        ensure!(
            is_free(a.state) || a.state == AgentState::Exited,
            "wait for the turn to end before moving the task"
        );
        ensure!(
            a.parent.is_none() && !a.coordinator && a.race.is_none(),
            "a task of a team or a race can't be moved"
        );
        ensure!(
            a.repos.is_empty(),
            "a task over several repositories can't be moved yet"
        );
        ensure!(
            a.base.is_some(),
            "only a task in a git repository can be moved"
        );
        Ok(a)
    }

    /// Packs a task for a repository that has the commit `known`.
    pub fn export_task(&self, id: &str, known: &str) -> Result<Package> {
        ensure!(is_commit(known), "invalid commit");
        let a = self.movable(id)?;
        let cwd = Path::new(&a.cwd);
        let head = worktree::head(cwd).context("the task has no commit")?;
        let temp = tempfile::tempdir()?;
        let tree = turns::snapshot(cwd, &temp.path().join("index"))?;
        let clean = git(cwd, &["rev-parse", "HEAD^{tree}"])?.trim() == tree;
        let work = if clean {
            None
        } else {
            let who = ["-c", "user.name=Orpheus", "-c", "user.email=orpheus@local"];
            let args = ["commit-tree", &tree, "-p", &head, "-m", "Uncommitted work"];
            Some(
                git(cwd, &[&who[..], &args[..]].concat())?
                    .trim()
                    .to_string(),
            )
        };
        let tip = work.as_ref().unwrap_or(&head);
        let bundle = if tip == known {
            None
        } else {
            let tip = Ref::at(cwd, "tip", tip)?;
            let file = temp.path().join("bundle");
            let path = file.to_str().context("path is not UTF-8")?;
            let without = format!("^{known}");
            git(cwd, &["bundle", "create", "-q", path, &tip.name, &without])?;
            ensure!(
                std::fs::metadata(&file)?.len() <= MAX_BUNDLE,
                "the task has more than {} MB of changes: push its branch instead",
                MAX_BUNDLE / 1024 / 1024
            );
            Some(base64::engine::general_purpose::STANDARD.encode(std::fs::read(&file)?))
        };
        let branch = match a.branch.filter(|b| a.base_branch.as_ref() != Some(b)) {
            Some(branch) if a.worktree.is_some() => branch,
            // In the project's own folder: there it gets a branch of its own.
            _ => naming::keywords(&a.title),
        };
        Ok(Package {
            kind: a.kind,
            title: a.title,
            model: a.model,
            effort: a.effort,
            permission_mode: a.permission_mode,
            native: a.native,
            issue: a.issue,
            branch,
            base_branch: a.base_branch.or_else(|| worktree::current_branch(cwd)),
            base: a.base.unwrap_or_else(|| head.clone()),
            head,
            work,
            bundle,
            history: self.chat(id, None, None)?.entries,
        })
    }

    /// Puts a task from another machine here, stopped, on a worktree of its own.
    pub fn import_task(self: &Arc<Self>, project: &str, package: Package) -> Result<Agent> {
        let project = self.add_project(project)?;
        let repo = Path::new(&project);
        let commits = [&package.base, &package.head];
        ensure!(
            commits
                .into_iter()
                .chain(&package.work)
                .all(|c| is_commit(c)),
            "the package is not valid"
        );
        ensure!(package.kind != AgentKind::Shell, "the package is not valid");
        launch::validate_mode(package.kind, package.permission_mode.as_deref())?;
        let settings = self.settings().for_project(Some(&project));
        ensure!(
            settings.enabled(package.kind, None),
            "{} is disabled on this machine",
            package.kind.key()
        );
        let config = self.approved_config(&project)?;
        let temp = tempfile::tempdir()?;
        // Keeps what arrived from being collected until the branch holds it.
        let arrived = Ref::new(repo, "arrived");
        if let Some(bundle) = &package.bundle {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(bundle)
                .context("the package is not valid")?;
            let file = temp.path().join("bundle");
            std::fs::write(&file, bytes)?;
            let path = file.to_str().context("path is not UTF-8")?;
            let from = format!("+refs/orpheus/moves/*:{}/*", arrived.name);
            git(repo, &["fetch", "-q", "--no-tags", path, &from])
                .context("this project doesn't have the history of the task")?;
        }
        let root = settings
            .worktrees_dir
            .as_ref()
            .map_or_else(|| self.config.worktrees_dir.clone(), PathBuf::from);
        let made = worktree::create(repo, &root, &package.branch, &package.head);
        let restored = made.and_then(|(dir, branch)| {
            let fill = || -> Result<()> {
                project_config::prepare(repo, &dir, &config)?;
                if let Some(work) = &package.work {
                    let source = format!("--source={work}");
                    git(
                        &dir,
                        &["restore", &source, "--staged", "--worktree", "--", "."],
                    )?;
                    git(&dir, &["reset", "-q"])?;
                }
                Ok(())
            };
            fill().inspect_err(|_| {
                let _ = worktree::remove(repo, &dir, true);
                let _ = git(repo, &["branch", "-D", &branch]);
            })?;
            Ok((dir, branch))
        });
        let listed = git(
            repo,
            &["for-each-ref", "--format=%(refname)", &arrived.name],
        );
        for name in listed.unwrap_or_default().lines() {
            let _ = git(repo, &["update-ref", "-d", name]);
        }
        let (dir, branch) = restored?;

        let base_branch = package
            .base_branch
            .filter(|b| worktree::branches(repo).is_ok_and(|all| all.contains(b)));
        let mut agent: Agent = serde_json::from_value(serde_json::json!({
            "id": uuid::Uuid::new_v4().to_string(), "kind": package.kind, "bot": null,
            "project": project, "cwd": dir, "branch": branch, "worktree": dir,
            "base": package.base, "state": AgentState::Exited,
            "title": crate::messages::sanitize(&package.title), "last_message": "",
            "state_since": now_ms(), "session_id": null, "subagents": 0, "added": 0,
            "removed": 0, "waiting_on": null, "exit_code": null, "created_at": now_ms(),
        }))?;
        agent.native = package.native;
        agent.base_branch = base_branch;
        agent.model = package.model;
        agent.effort = package.effort;
        agent.permission_mode = package.permission_mode;
        agent.issue = package.issue;
        agent.machine = Some(settings.reach.device_name.clone());
        let key = uuid::Uuid::new_v4().to_string();
        self.store.lock().unwrap().db.execute(
            "INSERT INTO continuations VALUES (?1,?2)",
            rusqlite::params![key, serde_json::to_string(&package.history)?],
        )?;
        agent.continuation = Some(key);
        self.inner
            .lock()
            .unwrap()
            .agents
            .insert(agent.id.clone(), agent.clone());
        self.persist(&agent);
        self.refresh_diff(&agent.id);
        self.agent(&agent.id)
    }

    /// Moves a task between two machines, either of them this one (`None`).
    /// Where it was, it is archived with its worktree, so nothing is lost.
    pub fn move_task(
        self: &Arc<Self>,
        from: Option<&str>,
        id: &str,
        to: Option<&str>,
        project: &str,
    ) -> Result<Agent> {
        ensure!(from != to, "the task is already on that machine");
        let on = |host: Option<&str>, method: &str, params: serde_json::Value| match host {
            Some(host) => self.reach_remote_call(host, method, &params),
            None => crate::rpc::dispatch(self, method, &params),
        };
        use serde_json::json;
        let commits = on(from, "move_commits", json!({ "id": id }))?;
        let known = on(
            to,
            "known_commit",
            json!({ "project": project, "commits": commits }),
        )?;
        ensure!(
            known.is_string(),
            "that project doesn't share any commit with the task: pick a copy of the same repository"
        );
        let package = on(from, "export_task", json!({ "id": id, "known": known }))?;
        let moved = on(
            to,
            "import_task",
            json!({ "project": project, "package": package }),
        )?;
        on(
            from,
            "archive_agent",
            json!({ "id": id, "remove_worktree": false, "force": false }),
        )
        .context("the task is on the other machine, but is still on the first one too")?;
        Ok(serde_json::from_value(moved)?)
    }
}
