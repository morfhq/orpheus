<img src="app/src-tauri/icons/icon.png" width="200" height="200" align="right" alt="Orpheus logo">

# Orpheus

[![License: MIT](https://img.shields.io/github/license/morfhq/orpheus)](LICENSE) [![Platform: Linux | macOS | Windows](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-informational)](#installation)

_Step in when it's your turn._

Orpheus is a free, open-source desktop workspace for AI coding agents on Linux, macOS and Windows. Each task runs Claude Code, Codex or a plain terminal, in its own git worktree if you want. A kanban board shows which ones are waiting for you, the bots you create can talk to each other, and agents keep running when you close the window.

> Early stage. Linux, macOS and Windows.

**English** · [Português](README.pt-BR.md)

[Download](https://github.com/morfhq/orpheus/releases/latest) · [User guide](docs/guide.md) · [Roadmap](ROADMAP.md)

![The Orpheus board with made-up tasks in the Your turn, Working, Done and Idle columns](docs/images/board.png)

## At a glance

- **See who needs you:** Cards are grouped into Your turn, Working, Done and Idle. Answer permission requests, questions and Claude's plans from the card, or go through everything that waits for you, one item after another, with the keyboard.
- **A board that stays readable:** Short cards for what is running or idle, an Idle column that folds away, and the next step (review the diff, open or view the PR) on finished cards.
- **One branch per task:** Give each task its own git worktree, prepared by the project's `.orpheus.toml`, and start it from a prompt or a GitHub issue.
- **Checked after each turn:** Set `check = "npm test"` in `.orpheus.toml`; a failure goes back to the agent, up to 3 times.
- **Review and ship:** Comment on the diff, open a pull request, send failing checks and review comments back to the agent, then approve and merge.
- **Streaming chat:** Claude Code, Codex, OpenCode and Antigravity answer as they write, with questions, images and goals; their own terminal is one switch away; a finished task keeps its history. Type `/` for commands and skills.
- **Sessions from outside:** Claude Code sessions you opened in other terminals show up, can be read, and can be continued in Orpheus.
- **Agents that work together:** Create bots with their own instructions and memory, let a coordinator split a task between workers or a team of your bots, or race 2 to 4 agents on the same task.
- **Run without watching:** Schedule prompts as automations, and let Auto-fix CI send new failures to the agent.
- **From anywhere:** Follow and start tasks from your phone, share one with a link, and run or move tasks on other machines.
- **Every repository and site:** Review any pull request, work over several repositories at once, start from GitHub, Linear or Jira issues, and browse any site beside the task.
- **Know what you spend:** Estimated spend per task, bot and project, your Claude and Codex plan limits, and a mode that saves tokens.

## Installation

Download Orpheus from the [latest release](https://github.com/morfhq/orpheus/releases/latest):

| System | File |
|---|---|
| Linux (x86-64) | `.AppImage`, `.deb` or `.rpm` |
| macOS, Apple silicon | `_aarch64.dmg` |
| macOS, Intel | `_x64.dmg` |
| Windows (x64) | `_x64-setup.exe` |

- **AppImage:** make it executable (`chmod +x Orpheus_*.AppImage`) and run it.
- **macOS:** drag Orpheus to Applications. It isn't signed by Apple yet, so the first time macOS blocks it: go to **System Settings → Privacy & Security** and choose **Open Anyway**.

- **Windows:** run the installer. It isn't signed yet, so SmartScreen may block it the first time: choose **More info → Run anyway**. You also need [Git for Windows](https://gitforwindows.org/): Orpheus runs project commands (`.orpheus.toml`) in its Git Bash, and Claude Code needs it too.

Orpheus updates itself: new versions download in the background and install when you restart it.

You also need `git`, plus [Claude Code](https://docs.claude.com/en/docs/claude-code) and/or [Codex](https://github.com/openai/codex) on your `PATH`. Optional: [`gh`](https://cli.github.com/) for issues and pull requests and, on Linux, `libayatana-appindicator` for the tray icon.

### Build from source

You need the [Tauri system dependencies](https://tauri.app/start/prerequisites/), a recent stable Rust toolchain (edition 2024) and Node.js 22.12 or later.

```sh
git clone https://github.com/morfhq/orpheus.git
cd orpheus/app
npm install
npm run tauri build -- --no-bundle
../target/release/orpheus-app
```

On Windows you also need [Git for Windows](https://gitforwindows.org/): Orpheus runs project commands (`.orpheus.toml`) in its Git Bash, and Claude Code needs it too. The build is `..\target\release\orpheus-app.exe`, and the `npm` commands above work in PowerShell.

A build from source doesn't update itself. See the [installation guide](docs/guide.md#installation) for first-launch setup, updates and where your data is kept.

## Documentation

- [Features](docs/guide.md#features)
- [Usage](docs/guide.md#usage)
- [Bots and messaging](docs/guide.md#bots-and-messaging)
- [Keyboard shortcuts](docs/guide.md#keyboard-shortcuts)
- [Configuration](docs/guide.md#configuration)
- [Troubleshooting](docs/guide.md#troubleshooting)
- [Limitations](docs/guide.md#limitations)

## Contributing

Want to help build Orpheus? The [contributing guide](CONTRIBUTING.md) covers local setup, the project layout, tests and pull requests.

## Support

Found a bug or have an idea? [Open an issue](https://github.com/morfhq/orpheus/issues/new).

## License

Copyright © 2026 Morf. Licensed under the [MIT License](LICENSE). The agent icons come from [Lobe Icons](https://github.com/lobehub/lobe-icons), also MIT ([notice](app/src/assets/agents/LICENSE)); the brands are trademarks of their owners.
