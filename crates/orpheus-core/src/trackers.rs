//! Issues from Linear and Jira, to start tasks from.

use std::time::Duration;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::github::Issue;
use crate::messages::sanitize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tracker {
    Linear,
    Jira,
}

impl Tracker {
    /// What its token is saved as. No agent or server has this scope, so the
    /// token is never handed to one.
    pub fn scope(self) -> &'static str {
        match self {
            Tracker::Linear => "tracker:linear",
            Tracker::Jira => "tracker:jira",
        }
    }
}

/// What is known of a connected tracker, besides its token.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Connection {
    /// Jira: where it is.
    pub site: String,
    /// Jira Cloud: whose token it is. A server's token needs none.
    pub email: String,
    /// As the tracker calls the user.
    pub name: String,
}

const MAX_ISSUES: u32 = 50;
const LINEAR: &str = "https://api.linear.app/graphql";
const LINEAR_FIELDS: &str = "nodes{identifier title description url labels{nodes{name}}}";

fn http() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .build()
        .into()
}

fn read(
    who: &str,
    reply: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
) -> Result<Value> {
    let mut reply = reply.with_context(|| format!("asking {who}"))?;
    let status = reply.status().as_u16();
    let text = reply
        .body_mut()
        .read_to_string()
        .with_context(|| format!("reading the answer of {who}"))?;
    let body: Value = serde_json::from_str(&text).unwrap_or_default();
    let why = body["errors"][0]["message"]
        .as_str()
        .or(body["errorMessages"][0].as_str())
        .or(body["message"].as_str());
    match status {
        401 | 403 => bail!("{who} refused the token"),
        200..=299 if body["errors"].is_null() && !body.is_null() => Ok(body),
        _ => bail!(
            "{who}: {}",
            why.map_or_else(|| format!("HTTP {status}"), sanitize)
        ),
    }
}

fn linear(url: &str, token: &str, query: &str, variables: Value) -> Result<Value> {
    let body = json!({ "query": query, "variables": variables });
    let reply = http()
        .post(url)
        .header("Authorization", token)
        .header("Content-Type", "application/json")
        .send(body.to_string());
    read("Linear", reply)
}

/// The address of a Jira site. The token goes there, so it has to be encrypted.
pub fn site(raw: &str) -> Result<String> {
    let raw = raw.trim().trim_end_matches('/');
    let url = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    let host = url.strip_prefix("https://");
    let local = cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:");
    ensure!(
        local || host.is_some_and(|h| h.contains('.') && !h.contains(['@', '?', '#', ' '])),
        "enter the address of the Jira site, such as https://team.atlassian.net"
    );
    Ok(url)
}

fn jira(c: &Connection, token: &str, path: &str, query: &[(&str, &str)]) -> Result<Value> {
    use base64::Engine;
    let auth = if c.email.is_empty() {
        format!("Bearer {token}")
    } else {
        let pair = format!("{}:{token}", c.email);
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(pair)
        )
    };
    let reply = http()
        .get(format!("{}{path}", c.site))
        .query_pairs(query.iter().copied())
        .header("Authorization", auth)
        .header("Accept", "application/json")
        .call();
    read("Jira", reply)
}

/// Whose token it is, which also says that it works.
pub fn whoami(tracker: Tracker, c: &Connection, token: &str) -> Result<String> {
    let name = match tracker {
        Tracker::Linear => {
            let reply = linear(LINEAR, token, "{viewer{name}}", json!({}))?;
            reply["data"]["viewer"]["name"].as_str().map(String::from)
        }
        Tracker::Jira => {
            let reply = jira(c, token, "/rest/api/2/myself", &[])?;
            reply["displayName"].as_str().map(String::from)
        }
    };
    Ok(sanitize(
        &name.context("the tracker did not say who you are")?,
    ))
}

pub fn issues(tracker: Tracker, c: &Connection, token: &str, search: &str) -> Result<Vec<Issue>> {
    let search = search.trim();
    match tracker {
        Tracker::Linear => linear_issues(LINEAR, token, search),
        Tracker::Jira => {
            // The cloud and the servers have different searches.
            let cloud = c.site.ends_with(".atlassian.net");
            let path = if cloud {
                "/rest/api/2/search/jql"
            } else {
                "/rest/api/2/search"
            };
            let (jql, max) = (jql(search), MAX_ISSUES.to_string());
            let query = [
                ("jql", jql.as_str()),
                ("fields", "summary,description,labels"),
                ("maxResults", &max),
            ];
            Ok(parse_jira(&jira(c, token, path, &query)?, &c.site))
        }
    }
}

fn linear_issues(url: &str, token: &str, search: &str) -> Result<Vec<Issue>> {
    let (query, variables) = if search.is_empty() {
        (
            format!(
                "query($n:Int){{found:issues(first:$n,orderBy:updatedAt,filter:{{state:{{type:{{nin:[\"completed\",\"canceled\"]}}}}}}){{{LINEAR_FIELDS}}}}}"
            ),
            json!({ "n": MAX_ISSUES }),
        )
    } else {
        (
            format!(
                "query($n:Int,$term:String!){{found:searchIssues(first:$n,term:$term){{{LINEAR_FIELDS}}}}}"
            ),
            json!({ "n": MAX_ISSUES, "term": search }),
        )
    };
    let reply = linear(url, token, &query, variables)?;
    let nodes = reply["data"]["found"]["nodes"].as_array();
    Ok(nodes
        .into_iter()
        .flatten()
        .filter_map(|i| {
            let labels = i["labels"]["nodes"].as_array();
            issue(
                i["identifier"].as_str()?,
                &i["title"],
                &i["description"],
                i["url"].as_str()?.into(),
                labels.into_iter().flatten().map(|l| &l["name"]),
            )
        })
        .collect())
}

fn is_key(text: &str) -> bool {
    text.split_once('-').is_some_and(|(team, number)| {
        team.starts_with(|c: char| c.is_ascii_alphabetic())
            && team.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !number.is_empty()
            && number.chars().all(|c| c.is_ascii_digit())
    })
}

fn jql(search: &str) -> String {
    const OPEN: &str = "statusCategory != Done ORDER BY updated DESC";
    if search.is_empty() {
        return OPEN.into();
    }
    if is_key(search) {
        return format!("key = \"{}\"", search.to_uppercase());
    }
    let quoted = search.replace('\\', "\\\\").replace('"', "\\\"");
    format!("text ~ \"{quoted}\" AND {OPEN}")
}

fn parse_jira(reply: &Value, site: &str) -> Vec<Issue> {
    let found = reply["issues"].as_array();
    found
        .into_iter()
        .flatten()
        .filter_map(|i| {
            let (key, fields) = (i["key"].as_str()?, &i["fields"]);
            let labels = fields["labels"].as_array();
            issue(
                key,
                &fields["summary"],
                &fields["description"],
                format!("{site}/browse/{key}"),
                labels.into_iter().flatten(),
            )
        })
        .collect()
}

fn issue<'a>(
    key: &str,
    title: &Value,
    body: &Value,
    url: String,
    labels: impl Iterator<Item = &'a Value>,
) -> Option<Issue> {
    let text = |v: &Value| sanitize(v.as_str().unwrap_or_default());
    // The key becomes part of a branch name.
    let number = is_key(key).then(|| key.rsplit('-').next()?.parse().ok())??;
    Some(Issue {
        number,
        key: Some(key.into()),
        title: text(title),
        body: text(body),
        url: sanitize(&url),
        labels: labels.map(text).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_search_never_leaves_its_quotes() {
        assert_eq!(jql("eng-12"), "key = \"ENG-12\"");
        assert_eq!(
            jql(r#"login" OR project = X \"#),
            r#"text ~ "login\" OR project = X \\" AND statusCategory != Done ORDER BY updated DESC"#
        );
        assert!(jql("").starts_with("statusCategory"));
    }

    #[test]
    fn a_site_is_https() {
        assert_eq!(
            site("team.atlassian.net/").unwrap(),
            "https://team.atlassian.net"
        );
        for no in [
            "http://jira.corp.com",
            "",
            "https://a@evil.com",
            "ftp://x.y",
        ] {
            assert!(site(no).is_err(), "{no}");
        }
    }

    #[test]
    fn trackers_answer_with_the_same_issues() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.server_addr().to_ip().unwrap());
        let seen = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for mut r in server.incoming_requests().take(4) {
                let auth = r
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("Authorization"))
                    .map(|h| h.value.to_string())
                    .unwrap_or_default();
                let mut body = String::new();
                r.as_reader().read_to_string(&mut body).unwrap();
                seen.push(format!("{} {auth} {body}", r.url()));
                let reply = match seen.len() {
                    1 => {
                        r#"{"data":{"found":{"nodes":[{"identifier":"ENG-4","title":"Fix","description":null,"url":"u","labels":{"nodes":[{"name":"bug"}]}},{"identifier":"../x","title":"no","url":"u"}]}}}"#
                    }
                    2 => r#"{"displayName":"Ana"}"#,
                    3 => {
                        r#"{"issues":[{"key":"WEB-7","fields":{"summary":"Slow","description":"why","labels":["p1"]}}]}"#
                    }
                    _ => {
                        let _ = r.respond(tiny_http::Response::empty(401));
                        continue;
                    }
                };
                let _ = r.respond(tiny_http::Response::from_string(reply));
            }
            seen
        });
        let found = linear_issues(&url, "lin_key", "log\"in").unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(
            (found[0].key.as_deref(), found[0].number),
            (Some("ENG-4"), 4)
        );
        let c = Connection {
            site: url.clone(),
            email: "a@b.c".into(),
            ..Default::default()
        };
        assert_eq!(whoami(Tracker::Jira, &c, "tok").unwrap(), "Ana");
        let found = issues(Tracker::Jira, &c, "tok", "slow page").unwrap();
        assert_eq!(found[0].url, format!("{url}/browse/WEB-7"));
        let refused = issues(Tracker::Jira, &c, "tok", "").unwrap_err();
        assert!(refused.to_string().contains("refused the token"));
        let seen = seen.join().unwrap();
        assert!(seen[0].contains("lin_key") && seen[0].contains(r#""term":"log\"in""#));
        assert!(seen[1].contains("Basic YUBiLmM6dG9r"), "{}", seen[1]);
        assert!(seen[2].contains("text%20~%20%22slow%20page%22") || seen[2].contains("slow+page"));
    }
}
