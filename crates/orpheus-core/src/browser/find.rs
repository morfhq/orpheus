//! Which Chromium to use.
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::platform;

pub const MISSING: &str = "install Chrome, Chromium, Brave or Edge to browse other sites here";

pub enum Program {
    File(PathBuf),
    /// Runs in a sandbox that has to be let into the profile's folder.
    Flatpak(&'static str),
}

const NAMES: [&str; 9] = [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "brave-browser",
    "brave",
    "microsoft-edge",
    "microsoft-edge-stable",
    "vivaldi",
];

const FLATPAKS: [&str; 5] = [
    "com.google.Chrome",
    "org.chromium.Chromium",
    "com.brave.Browser",
    "com.microsoft.Edge",
    "com.vivaldi.Vivaldi",
];

/// Where the systems without a `PATH` for applications keep them.
fn usual_places() -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        [
            "Google Chrome",
            "Chromium",
            "Brave Browser",
            "Microsoft Edge",
            "Vivaldi",
        ]
        .iter()
        .map(|n| PathBuf::from(format!("/Applications/{n}.app/Contents/MacOS/{n}")))
        .collect()
    } else if cfg!(windows) {
        let roots = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"];
        let apps = [
            r"Google\Chrome\Application\chrome.exe",
            r"BraveSoftware\Brave-Browser\Application\brave.exe",
            r"Microsoft\Edge\Application\msedge.exe",
            r"Chromium\Application\chrome.exe",
        ];
        apps.iter()
            .flat_map(|app| {
                roots
                    .iter()
                    .filter_map(move |r| Some(PathBuf::from(std::env::var_os(r)?).join(app)))
            })
            .collect()
    } else {
        Vec::new()
    }
}

fn flatpak() -> Option<&'static str> {
    platform::resolve_program("flatpak")?;
    let home = platform::home_dir().unwrap_or_default();
    let roots = [
        PathBuf::from("/var/lib/flatpak/app"),
        home.join(".local/share/flatpak/app"),
    ];
    FLATPAKS
        .into_iter()
        .find(|id| roots.iter().any(|r| r.join(id).is_dir()))
}

/// The copy Playwright downloads, which many developers have.
fn playwright() -> Option<PathBuf> {
    let root = platform::home_dir()?.join(".cache/ms-playwright");
    let mut builds: Vec<PathBuf> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with("chromium-"))
        })
        .collect();
    builds.sort();
    builds
        .into_iter()
        .rev()
        .map(|b| b.join("chrome-linux64/chrome"))
        .find(|p| p.is_file())
}

pub fn program() -> Option<Program> {
    if let Some(chosen) = std::env::var_os("ORPHEUS_BROWSER").filter(|v| !v.is_empty()) {
        return platform::resolve_program(&chosen.to_string_lossy()).map(Program::File);
    }
    NAMES
        .iter()
        .find_map(|n| platform::resolve_program(n))
        .or_else(|| usual_places().into_iter().find(|p| p.is_file()))
        .map(Program::File)
        .or_else(|| flatpak().map(Program::Flatpak))
        .or_else(|| playwright().map(Program::File))
}

impl Program {
    /// The command with what both a window and a hidden browser need.
    pub fn command(&self, profile: &Path) -> Command {
        let mut command = match self {
            Program::File(path) => platform::command(path),
            Program::Flatpak(id) => {
                let mut c = platform::command("flatpak");
                c.arg("run")
                    .arg(format!("--filesystem={}", profile.display()))
                    .arg(id);
                c
            }
        };
        command
            .arg(format!("--user-data-dir={}", profile.display()))
            .args(["--no-first-run", "--no-default-browser-check"]);
        // The same store with and without a window, or a login made in one would
        // not be readable in the other. The folder is closed to other users.
        if cfg!(target_os = "linux") {
            command.arg("--password-store=basic");
        }
        command
    }
}
