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
    if host.ssh {
        let out = crate::platform::command("ssh")
            .args([
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=5",
                &host.target,
                "orpheus --version || echo ok",
            ])
            .output();
        let latency_ms = started.elapsed().as_millis() as u64;
        return match out {
            Ok(res) if res.status.success() => ReachHostCheck {
                id: host.id.clone(),
                ok: true,
                latency_ms,
                detail: String::from_utf8_lossy(&res.stdout).trim().to_string(),
            },
            Ok(res) => ReachHostCheck {
                id: host.id.clone(),
                ok: false,
                latency_ms,
                detail: String::from_utf8_lossy(&res.stderr).trim().to_string(),
            },
            Err(e) => ReachHostCheck {
                id: host.id.clone(),
                ok: false,
                latency_ms,
                detail: e.to_string(),
            },
        };
    }
    let addr: Result<SocketAddr, _> = host.target.parse();
    let res = match addr {
        Ok(addr) => TcpStream::connect_timeout(&addr, Duration::from_secs(4)),
        Err(e) => Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, e)),
    };
    let latency_ms = started.elapsed().as_millis() as u64;
    match res {
        Ok(_) => ReachHostCheck {
            id: host.id.clone(),
            ok: true,
            latency_ms,
            detail: format!("Connected to {}", host.target),
        },
        Err(e) => ReachHostCheck {
            id: host.id.clone(),
            ok: false,
            latency_ms,
            detail: e.to_string(),
        },
    }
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
                &host.target,
                "nc -w 5 127.0.0.1 4180",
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
        let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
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
    let v: Value = serde_json::from_str(trimmed).context("invalid JSON response from Reach host")?;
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

/// Minimal FIPS 180-4 SHA-256 hex digest without external crate dependencies.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, b) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        let next = [a, b, c, d, e, f, g, hh];
        for (slot, val) in h.iter_mut().zip(next) {
            *slot = slot.wrapping_add(val);
        }
    }
    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(out, "{word:08x}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_test_vector() {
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
            token_fingerprint: fp,
            token: Some(tok),
            last_seen: None,
        };
        let ok = call_host(&host, "list_projects", &Value::Null).unwrap();
        assert_eq!(ok, json!(["/srv/orpheus"]));

        let bad_host = ReachHost {
            token: Some("wrong".into()),
            ..host
        };
        let err = call_host(&bad_host, "list_projects", &Value::Null).unwrap_err();
        assert!(err.to_string().contains("unauthorized"));
        srv.join().unwrap();
    }
}
