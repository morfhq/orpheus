//! Pull requests of a project, whether or not a task made them.
use super::*;
use crate::pulls::{self, Draft, Pull, PullDetail, Verdict};

impl Hub {
    /// A project, or one of the repositories its tasks work in.
    fn repo_dir(&self, dir: &str) -> Result<PathBuf> {
        let projects = self.projects()?;
        anyhow::ensure!(
            projects.iter().any(|p| p == dir)
                || projects
                    .iter()
                    .any(|p| self.project_repos(p).iter().any(|r| r.path == dir)),
            "this folder is not a project"
        );
        Ok(dir.into())
    }

    pub fn pulls(&self, dir: &str, filter: &str, search: &str) -> Result<Vec<Pull>> {
        pulls::list(
            &self.config.programs.gh,
            &self.repo_dir(dir)?,
            filter,
            search,
        )
    }

    pub fn pull(&self, dir: &str, number: u64) -> Result<PullDetail> {
        pulls::detail(&self.config.programs.gh, &self.repo_dir(dir)?, number)
    }

    pub fn review_pull(
        &self,
        dir: &str,
        number: u64,
        commit: &str,
        verdict: Verdict,
        body: &str,
        drafts: &[Draft],
    ) -> Result<()> {
        let gh = &self.config.programs.gh;
        pulls::review(
            gh,
            &self.repo_dir(dir)?,
            number,
            commit,
            verdict,
            body,
            drafts,
        )
    }

    pub fn reply_pull(&self, dir: &str, number: u64, comment: u64, body: &str) -> Result<()> {
        pulls::reply(
            &self.config.programs.gh,
            &self.repo_dir(dir)?,
            number,
            comment,
            body,
        )
    }

    pub fn resolve_pull(&self, dir: &str, thread: &str, resolved: bool) -> Result<()> {
        pulls::resolve(
            &self.config.programs.gh,
            &self.repo_dir(dir)?,
            thread,
            resolved,
        )
    }

    pub fn merge_pull(&self, dir: &str, number: u64, commit: &str, method: Method) -> Result<()> {
        pulls::merge(
            &self.config.programs.gh,
            &self.repo_dir(dir)?,
            number,
            commit,
            method,
        )
    }
}
