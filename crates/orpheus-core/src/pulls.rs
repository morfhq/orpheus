//! Pull requests of a repository, listed and reviewed through `gh`.

use std::io::Write;
use std::path::Path;
use std::process::Stdio;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::github::{self, Check};
use crate::merge::Method;
use crate::messages::sanitize;

const LIST: &str = "number,title,author,headRefName,baseRefName,isDraft,reviewDecision,updatedAt,url,state,additions,deletions";
const VIEW: &str = "number,title,author,headRefName,baseRefName,isDraft,reviewDecision,updatedAt,url,state,additions,deletions,body,headRefOid,mergeable,isCrossRepository,statusCheckRollup";
const TALK: &str = "query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number){comments(last:50){nodes{databaseId body createdAt author{login}}} reviews(last:50){nodes{databaseId body state submittedAt author{login}}} reviewThreads(last:100){nodes{id isResolved isOutdated path line originalLine diffSide comments(first:50){nodes{databaseId body createdAt author{login}}}}}}}}";
const MAX_PATCH: usize = 2_000_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pull {
    pub number: u64,
    pub title: String,
    pub author: String,
    pub head: String,
    pub base: String,
    pub draft: bool,
    /// `approved`, `changes_requested`, `review_required` or empty.
    pub decision: String,
    /// `open`, `closed` or `merged`.
    pub state: String,
    pub updated: String,
    pub url: String,
    pub added: u64,
    pub removed: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Remark {
    pub id: u64,
    pub author: String,
    pub body: String,
    pub at: String,
    /// What a review decided, in the words of `Pull::decision`.
    pub decision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Thread {
    pub id: String,
    pub path: String,
    pub line: Option<u64>,
    /// On a removed line.
    pub old: bool,
    pub resolved: bool,
    pub outdated: bool,
    pub comments: Vec<Remark>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PullDetail {
    #[serde(flatten)]
    pub pull: Pull,
    pub body: String,
    /// The commit that was read: a review or a merge is about it.
    pub commit: String,
    pub conflicts: bool,
    pub own: bool,
    pub checks: Vec<Check>,
    pub talk: Vec<Remark>,
    pub threads: Vec<Thread>,
    pub patch: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Comment,
    Approve,
    RequestChanges,
}

/// A comment on a line, kept here until the review is sent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Draft {
    pub path: String,
    pub line: u64,
    #[serde(default)]
    pub old: bool,
    pub body: String,
}

fn text(v: &Value) -> String {
    sanitize(v.as_str().unwrap_or_default())
}

fn parse_pull(v: &Value) -> Option<Pull> {
    Some(Pull {
        number: v["number"].as_u64()?,
        title: text(&v["title"]),
        author: text(&v["author"]["login"]),
        head: text(&v["headRefName"]),
        base: text(&v["baseRefName"]),
        draft: v["isDraft"] == true,
        decision: text(&v["reviewDecision"]).to_lowercase(),
        state: text(&v["state"]).to_lowercase(),
        updated: text(&v["updatedAt"]),
        url: text(&v["url"]),
        added: v["additions"].as_u64().unwrap_or(0),
        removed: v["deletions"].as_u64().unwrap_or(0),
    })
}

/// `filter` is `open`, `review` (waiting for me), `mine` or `closed`.
pub fn list(gh: &str, repo: &Path, filter: &str, search: &str) -> Result<Vec<Pull>> {
    let (state, search) = match filter {
        "open" => ("open", search.trim().to_string()),
        "review" => ("open", format!("review-requested:@me {}", search.trim())),
        "mine" => ("open", format!("author:@me {}", search.trim())),
        "closed" => ("closed", search.trim().to_string()),
        other => bail!("unknown filter: {other}"),
    };
    let (state, search) = (
        format!("--state={state}"),
        format!("--search={}", search.trim()),
    );
    let fields = format!("--json={LIST}");
    let mut args = vec!["pr", "list", "--limit=60", &state, &fields];
    if search != "--search=" {
        args.push(&search);
    }
    let all: Vec<Value> = serde_json::from_str(&github::run(gh, repo, &args)?)?;
    Ok(all.iter().filter_map(parse_pull).collect())
}

pub fn detail(gh: &str, repo: &Path, number: u64) -> Result<PullDetail> {
    let id = number.to_string();
    let view = github::run(gh, repo, &["pr", "view", &id, "--json", VIEW])?;
    let view: Value = serde_json::from_str(&view)?;
    let (number, query) = (format!("number={number}"), format!("query={TALK}"));
    let talk = github::run(
        gh,
        repo,
        &[
            "api",
            "graphql",
            "-F",
            "owner={owner}",
            "-F",
            "name={repo}",
            "-F",
            &number,
            "-f",
            &query,
        ],
    )?;
    let patch = github::run(gh, repo, &["pr", "diff", &id, "--color=never"])?;
    parse_detail(&view, &serde_json::from_str(&talk)?, patch)
}

fn parse_detail(view: &Value, reply: &Value, patch: String) -> Result<PullDetail> {
    let pull = parse_pull(view).context("gh did not describe the pull request")?;
    let commit = text(&view["headRefOid"]);
    let pr = &reply["data"]["repository"]["pullRequest"];
    let nodes = |v: &Value| v["nodes"].as_array().cloned().unwrap_or_default();
    let remark = |v: &Value, at: &str| Remark {
        id: v["databaseId"].as_u64().unwrap_or(0),
        author: v["author"]["login"].as_str().unwrap_or("ghost").to_string(),
        body: text(&v["body"]),
        at: text(&v[at]),
        decision: None,
    };
    let mut talk: Vec<Remark> = nodes(&pr["comments"])
        .iter()
        .map(|c| remark(c, "createdAt"))
        .collect();
    for review in nodes(&pr["reviews"]) {
        let state = text(&review["state"]).to_lowercase();
        // One that only holds line comments says nothing by itself.
        let decides = matches!(state.as_str(), "approved" | "changes_requested");
        if decides || !text(&review["body"]).trim().is_empty() {
            talk.push(Remark {
                decision: decides.then_some(state),
                ..remark(&review, "submittedAt")
            });
        }
    }
    talk.sort_by(|a, b| a.at.cmp(&b.at));
    let threads = nodes(&pr["reviewThreads"])
        .iter()
        .map(|t| Thread {
            id: text(&t["id"]),
            path: text(&t["path"]),
            line: t["line"].as_u64().or(t["originalLine"].as_u64()),
            old: t["diffSide"] == "LEFT",
            resolved: t["isResolved"] == true,
            outdated: t["isOutdated"] == true,
            comments: nodes(&t["comments"])
                .iter()
                .map(|c| remark(c, "createdAt"))
                .collect(),
        })
        .collect();
    Ok(PullDetail {
        own: reply["data"]["viewer"]["login"].as_str() == Some(pull.author.as_str()),
        body: text(&view["body"]),
        conflicts: view["mergeable"] == "CONFLICTING",
        checks: github::checks(view, &commit),
        patch: patch.chars().take(MAX_PATCH).collect(),
        pull,
        commit,
        talk,
        threads,
    })
}

/// Runs `gh api` with a body, which is never put on a command line.
fn post(gh: &str, repo: &Path, path: &str, body: &Value) -> Result<Value> {
    let mut child = crate::platform::command(gh)
        .args(["api", "--method=POST", path, "--input", "-"])
        .env("GH_PROMPT_DISABLED", "1")
        .current_dir(repo)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("running gh")?;
    child
        .stdin
        .take()
        .context("no input pipe")?
        .write_all(body.to_string().as_bytes())?;
    let out = child.wait_with_output()?;
    let reply: Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    if !out.status.success() {
        let detail = reply["errors"]
            .as_array()
            .and_then(|e| e.first())
            .and_then(|e| e["message"].as_str().or(e.as_str()))
            .or(reply["message"].as_str())
            .map(String::from)
            .unwrap_or_else(|| String::from_utf8_lossy(&out.stderr).trim().to_string());
        bail!("GitHub: {detail}");
    }
    Ok(reply)
}

fn endpoint(number: u64, rest: &str) -> String {
    format!("repos/{{owner}}/{{repo}}/pulls/{number}/{rest}")
}

/// Sends a review of the commit that was read, with its line comments.
pub fn review(
    gh: &str,
    repo: &Path,
    number: u64,
    commit: &str,
    verdict: Verdict,
    body: &str,
    drafts: &[Draft],
) -> Result<()> {
    ensure!(
        verdict == Verdict::Approve || !body.trim().is_empty() || !drafts.is_empty(),
        "write something in the review"
    );
    let comments: Vec<Value> = drafts
        .iter()
        .map(|d| {
            json!({
                "path": d.path,
                "line": d.line,
                "side": if d.old { "LEFT" } else { "RIGHT" },
                "body": d.body,
            })
        })
        .collect();
    let event = match verdict {
        Verdict::Comment => "COMMENT",
        Verdict::Approve => "APPROVE",
        Verdict::RequestChanges => "REQUEST_CHANGES",
    };
    let review =
        json!({ "commit_id": commit, "event": event, "body": body.trim(), "comments": comments });
    post(gh, repo, &endpoint(number, "reviews"), &review)?;
    Ok(())
}

pub fn reply(gh: &str, repo: &Path, number: u64, comment: u64, body: &str) -> Result<()> {
    ensure!(!body.trim().is_empty(), "write the reply");
    let path = endpoint(number, &format!("comments/{comment}/replies"));
    post(gh, repo, &path, &json!({ "body": body.trim() }))?;
    Ok(())
}

pub fn resolve(gh: &str, repo: &Path, thread: &str, resolved: bool) -> Result<()> {
    let action = if resolved {
        "resolveReviewThread"
    } else {
        "unresolveReviewThread"
    };
    let query =
        format!("query=mutation($id:ID!){{{action}(input:{{threadId:$id}}){{thread{{id}}}}}}");
    let id = format!("id={thread}");
    github::run(gh, repo, &["api", "graphql", "-f", &id, "-f", &query])?;
    Ok(())
}

/// Merges it only if nothing was pushed since it was read.
pub fn merge(gh: &str, repo: &Path, number: u64, commit: &str, method: Method) -> Result<()> {
    let flag = match method {
        Method::Merge => "--merge",
        Method::Squash => "--squash",
        Method::Rebase => "--rebase",
    };
    let id = number.to_string();
    github::run(
        gh,
        repo,
        &["pr", "merge", &id, flag, "--match-head-commit", commit],
    )?;
    Ok(())
}

/// Where the work on a pull request goes on.
pub struct Source {
    /// The local branch, which pushes back to the pull request when it can.
    pub branch: String,
    pub base: String,
    pub title: String,
    pub url: String,
}

/// Brings the branch of a pull request here. One from a fork gets a branch of
/// its own, since its author's can't be pushed to.
pub fn fetch(gh: &str, repo: &Path, number: u64) -> Result<Source> {
    use crate::worktree::git;
    let id = number.to_string();
    let fields = "headRefName,baseRefName,isCrossRepository,title,url,state";
    let view: Value = serde_json::from_str(&github::run(
        gh,
        repo,
        &["pr", "view", &id, "--json", fields],
    )?)?;
    ensure!(view["state"] == "OPEN", "this pull request is not open");
    let fork = view["isCrossRepository"] == true;
    let head = text(&view["headRefName"]);
    ensure!(!head.is_empty(), "gh did not name the branch");
    let branch = if fork {
        format!("pr-{number}")
    } else {
        head.clone()
    };
    let local = format!("refs/heads/{branch}");
    let known = git(repo, &["show-ref", "--verify", "--quiet", &local]).is_ok();
    if fork {
        let from = format!("+refs/pull/{number}/head:{local}");
        if !known {
            git(repo, &["fetch", "origin", &from])?;
        }
    } else {
        let remote = format!("refs/remotes/origin/{head}");
        let from = format!("+refs/heads/{head}:{remote}");
        git(repo, &["fetch", "origin", &from])?;
        if !known {
            let tracked = format!("origin/{head}");
            git(repo, &["branch", "--track", &branch, &tracked])?;
        }
    }
    Ok(Source {
        branch,
        base: text(&view["baseRefName"]),
        title: text(&view["title"]),
        url: text(&view["url"]),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_conversation_in_order_and_who_it_is_for() {
        let view = json!({
            "number": 7, "title": "Fix", "author": { "login": "ana" }, "state": "OPEN",
            "reviewDecision": "CHANGES_REQUESTED", "headRefName": "fix", "baseRefName": "main",
            "headRefOid": "abc", "mergeable": "CONFLICTING", "body": "why",
            "statusCheckRollup": [{ "name": "ci", "status": "COMPLETED", "conclusion": "FAILURE" }],
        });
        let reply = json!({ "data": { "viewer": { "login": "ana" }, "repository": { "pullRequest": {
            "comments": { "nodes": [{ "databaseId": 2, "body": "later", "createdAt": "2027-01-02", "author": null }] },
            "reviews": { "nodes": [
                { "databaseId": 1, "body": "", "state": "CHANGES_REQUESTED", "submittedAt": "2027-01-01", "author": { "login": "bo" } },
                { "databaseId": 3, "body": " ", "state": "COMMENTED", "submittedAt": "2027-01-03", "author": { "login": "bo" } },
            ] },
            "reviewThreads": { "nodes": [{ "id": "T", "isResolved": false, "path": "a.rs", "line": null, "originalLine": 4, "diffSide": "LEFT",
                "comments": { "nodes": [{ "databaseId": 9, "body": "here", "createdAt": "x", "author": { "login": "bo" } }] } }] },
        } } } });
        let d = parse_detail(&view, &reply, "diff".into()).unwrap();
        assert!(d.own && d.conflicts);
        assert_eq!(d.pull.decision, "changes_requested");
        let talk: Vec<_> = d
            .talk
            .iter()
            .map(|r| (r.author.as_str(), r.decision.as_deref()))
            .collect();
        assert_eq!(talk, [("bo", Some("changes_requested")), ("ghost", None)]);
        assert_eq!((d.threads[0].line, d.threads[0].old), (Some(4), true));
        assert_eq!(d.checks.len(), 1);
    }
}
