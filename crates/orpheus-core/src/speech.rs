//! Reads a text aloud with the voice of the system.

use std::io::Write;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result, bail, ensure};

use crate::platform::{self, Tree};

const MAX_TEXT: usize = 20_000;

#[derive(Default)]
pub struct Speech {
    speaking: Mutex<Option<(u64, Child, Tree)>>,
    count: std::sync::atomic::AtomicU64,
}

/// The program that speaks what it reads from its input. `language` is two letters.
fn program(language: &str) -> Result<Command> {
    if cfg!(target_os = "macos") {
        let mut c = platform::command("say");
        c.args(["-f", "-"]);
        return Ok(c);
    }
    if cfg!(windows) {
        let mut c = platform::command("powershell");
        c.args([
            "-NoProfile",
            "-Command",
            "Add-Type -AssemblyName System.Speech; \
             [Console]::InputEncoding = [Text.Encoding]::UTF8; \
             (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak([Console]::In.ReadToEnd())",
        ]);
        return Ok(c);
    }
    for name in ["espeak-ng", "espeak"] {
        if let Some(path) = platform::resolve_program(name) {
            let mut c = platform::command(path);
            c.args(["--stdin", "-v", language]);
            return Ok(c);
        }
    }
    if let Some(path) = platform::resolve_program("flite") {
        let mut c = platform::command(path);
        c.args(["-f", "/dev/stdin"]);
        return Ok(c);
    }
    bail!("install espeak-ng to hear replies")
}

impl Speech {
    /// Returns when it was all said, or when something else was asked for.
    pub fn say(&self, text: &str, language: &str) -> Result<()> {
        ensure!(!text.trim().is_empty(), "there is nothing to read");
        ensure!(
            language.len() == 2 && language.bytes().all(|b| b.is_ascii_lowercase()),
            "unknown language"
        );
        let text: String = text.chars().take(MAX_TEXT).collect();
        self.stop();
        let mut command = program(language)?;
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let (mut child, tree) = platform::spawn_tree(&mut command).context("starting the voice")?;
        let mut input = child.stdin.take().context("no input pipe")?;
        let turn = self
            .count
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        *self.speaking.lock().unwrap() = Some((turn, child, tree));
        // Apart: a voice reads on as it speaks, and may be stopped before the end.
        std::thread::spawn(move || {
            let _ = input.write_all(text.as_bytes());
        });
        loop {
            {
                let mut speaking = self.speaking.lock().unwrap();
                let Some((_, child, _)) = speaking.as_mut().filter(|(t, ..)| *t == turn) else {
                    return Ok(());
                };
                if let Some(status) = child.try_wait()? {
                    *speaking = None;
                    ensure!(status.success(), "the voice failed: {status}");
                    return Ok(());
                }
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }

    pub fn stop(&self) {
        if let Some((_, mut child, tree)) = self.speaking.lock().unwrap().take() {
            tree.kill(&mut child);
            let _ = child.wait();
        }
    }
}
