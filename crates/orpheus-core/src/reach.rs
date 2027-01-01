//! Orpheus Reach: authenticated remote daemon access and SSH/TCP host pairing.

use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::Stdio;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::agent::Agent;
use crate::settings::{ReachConfig, ReachHost};

/// Starting a task there can take a worktree and a fetch.
const REPLY_WAIT: Duration = Duration::from_secs(90);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReachStatus {
    pub enabled: bool,
    pub device_name: String,
    pub port: u16,
    pub has_token: bool,
    pub hosts: Vec<ReachHost>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairToken {
    pub token: String,
    pub fingerprint: String,
    pub ssh_tunnel: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReachHostCheck {
    pub id: String,
    pub ok: bool,
    pub latency_ms: u64,
    pub detail: String,
}

pub fn status(config: &ReachConfig) -> ReachStatus {
    ReachStatus {
        enabled: config.enabled,
        device_name: config.device_name.clone(),
        port: config.port,
        has_token: config.token_hash.is_some(),
        hosts: config.hosts.clone(),
    }
}

/// Generates a fresh pairing token (`orph_reach_<uuid>`), its SHA-256 hex digest,
/// and an 8-char fingerprint.
pub fn generate_token() -> (String, String, String) {
    let token = format!("orph_reach_{}", uuid::Uuid::new_v4().simple());
    let digest = sha256_hex(token.as_bytes());
    let fingerprint = digest.chars().take(8).collect();
    (token, digest, fingerprint)
}

pub fn verify_token(candidate: &str, expected_hex: &str) -> bool {
    let actual = sha256_hex(candidate.as_bytes());
    let a = actual.as_bytes();
    let b = expected_hex.as_bytes();
    if a.len() != b.len() || a.is_empty() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn test_host(host: &ReachHost) -> ReachHostCheck {
    let started = Instant::now();
    let result = call_host(host, "list_projects", &Value::Null)
        .and_then(|v| Ok(serde_json::from_value::<Vec<String>>(v)?));
    ReachHostCheck {
        id: host.id.clone(),
        ok: result.is_ok(),
        latency_ms: started.elapsed().as_millis() as u64,
        detail: match result {
            Ok(_) => format!("Authenticated with {}", host.name),
            Err(e) => {
                let msg = format!("{e:#}");
                let hint = if msg.contains("Pairing token")
                    || msg.contains("token")
                    || msg.contains("Unauthorized")
                {
                    "Generate a fresh pairing token on the remote machine and re-pair."
                } else if host.ssh {
                    "Ensure SSH key auth (`BatchMode=yes`) works and the remote daemon is listening on 127.0.0.1."
                } else {
                    "Ensure the remote daemon is reachable on the configured host:port."
                };
                format!("{msg} — {hint}")
            }
        },
    }
}

fn ssh_forward(host: &ReachHost) -> String {
    format!("nc -w 8 127.0.0.1 {}", host.port.unwrap_or(4180))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReachSnapshot {
    pub host_id: String,
    pub host_name: String,
    pub target: String,
    pub ok: bool,
    pub error: Option<String>,
    pub projects: Vec<String>,
    pub agents: Vec<Agent>,
}

/// Calls a method on a remote Orpheus Reach daemon over direct TCP or SSH.
pub fn call_host(host: &ReachHost, method: &str, params: &Value) -> Result<Value> {
    anyhow::ensure!(
        host.token.as_deref().is_some_and(|t| !t.trim().is_empty()),
        "Pairing token required"
    );
    anyhow::ensure!(host.port != Some(0), "Invalid Reach port");
    let payload = json!({
        "token": host.token.as_deref().unwrap_or(""),
        "method": method,
        "params": params,
    });
    let mut line = payload.to_string();
    line.push('\n');

    let response_line = if host.ssh {
        let mut child = crate::platform::command("ssh")
            .args([
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=6",
                "--",
                &host.target,
                &ssh_forward(host),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .with_context(|| format!("connecting over SSH to {}", host.target))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(line.as_bytes())?;
        }
        let out = child.wait_with_output()?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            bail!(
                "{}",
                if err.is_empty() {
                    format!("SSH exited with {}", out.status)
                } else {
                    err
                }
            );
        }
        String::from_utf8_lossy(&out.stdout).to_string()
    } else {
        let addr: SocketAddr = host
            .target
            .parse()
            .with_context(|| format!("invalid host:port target: {}", host.target))?;
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5))
            .with_context(|| format!("connecting to {}", host.target))?;
        let _ = stream.set_read_timeout(Some(REPLY_WAIT));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));
        stream.write_all(line.as_bytes())?;
        stream.flush()?;
        let mut reader = BufReader::new(stream);
        let mut resp = String::new();
        reader.read_line(&mut resp)?;
        resp
    };

    let trimmed = response_line.lines().next().unwrap_or("").trim();
    if trimmed.is_empty() {
        bail!("empty response from {}", host.name);
    }
    let v: Value =
        serde_json::from_str(trimmed).context("invalid JSON response from Reach host")?;
    if let Some(err) = v["error"].as_str() {
        bail!("{err}");
    }
    Ok(v["result"].clone())
}

pub fn snapshot_host(host: &ReachHost) -> ReachSnapshot {
    let projects_res = call_host(host, "list_projects", &Value::Null)
        .and_then(|v| Ok(serde_json::from_value::<Vec<String>>(v)?));
    let agents_res = call_host(host, "list_agents", &Value::Null)
        .and_then(|v| Ok(serde_json::from_value::<Vec<Agent>>(v)?));

    match (projects_res, agents_res) {
        (Ok(projects), Ok(mut agents)) => {
            for a in &mut agents {
                if a.machine.as_deref().is_none_or(|m| m.is_empty()) {
                    a.machine = Some(host.name.clone());
                }
            }
            ReachSnapshot {
                host_id: host.id.clone(),
                host_name: host.name.clone(),
                target: host.target.clone(),
                ok: true,
                error: None,
                projects,
                agents,
            }
        }
        (Err(e), _) | (_, Err(e)) => ReachSnapshot {
            host_id: host.id.clone(),
            host_name: host.name.clone(),
            target: host.target.clone(),
            ok: false,
            error: Some(format!("{e:#}")),
            projects: Vec::new(),
            agents: Vec::new(),
        },
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_test_vector() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn tokens_verify_against_their_hash_and_reject_others() {
        let (tok, hash, fp) = generate_token();
        assert!(tok.starts_with("orph_reach_"));
        assert_eq!(fp.len(), 8);
        assert!(verify_token(&tok, &hash));
        assert!(!verify_token("orph_reach_wrong", &hash));
    }

    #[test]
    fn rejects_non_orpheus_responses_and_forwards_the_selected_port() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let host = ReachHost {
            target: listener.local_addr().unwrap().to_string(),
            token: Some("example".into()),
            port: Some(7777),
            ..Default::default()
        };
        assert_eq!(ssh_forward(&host), "nc -w 8 127.0.0.1 7777");
        let srv = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&socket).read_line(&mut line).unwrap();
            socket.write_all(b"{}\n").unwrap();
        });
        assert!(!test_host(&host).ok);
        srv.join().unwrap();
    }

    #[test]
    fn call_host_roundtrips_json_rpc_over_tcp() {
        use std::net::TcpListener;

        let (tok, hash, fp) = generate_token();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let srv = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let req: Value = serde_json::from_str(&line).unwrap();
                let valid = verify_token(req["token"].as_str().unwrap_or(""), &hash);
                let reply = if !valid {
                    json!({ "error": "unauthorized" })
                } else if req["method"] == "list_projects" {
                    json!({ "result": ["/srv/orpheus"] })
                } else {
                    json!({ "result": [] })
                };
                let mut out = reply.to_string();
                out.push('\n');
                stream.write_all(out.as_bytes()).unwrap();
            }
        });

        let host = ReachHost {
            id: "h1".into(),
            name: "Dev VPS".into(),
            target: addr.to_string(),
            ssh: false,
            port: None,
            token_fingerprint: fp,
            token: Some(tok),
            last_seen: None,
        };
        assert!(test_host(&host).ok);

        let bad_host = ReachHost {
            token: Some("wrong".into()),
            ..host
        };
        let err = test_host(&bad_host);
        assert!(!err.ok && err.detail.contains("unauthorized"));
        srv.join().unwrap();
    }
}
