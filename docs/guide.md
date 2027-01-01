# Orpheus user guide

**English** · [Português](guide.pt-BR.md) · [Back to README](../README.md)

## Features

- **Board:** Cards in Your turn, Working, Done and Idle. A coordinator and its workers share a card, and so do the agents of a race.
- **Your turn:** A queue of everything waiting for you: first the agents that ask something, the longest waiting first, then finished changes to review. Answer, comment or merge and it moves to the next item; skipping does not mark anything as seen.
- **Orchestration:** A canvas with each main agent linked to the ones it started, and their chat beside it.
- **Agents:** Claude Code, Codex, OpenCode, Antigravity and a plain terminal, each in the project folder or in a git worktree of its own.
- **Project terminals:** Shells at the root of a project, apart from its tasks.
- **Review:** A diff with line comments, pull requests, checks and review comments, and merging.
- **Bots:** Agents you define, with their own instructions and memory, that message each other.
- **Teams:** Coordinators with workers, and races between 2 to 4 agents.
- **Automations:** Prompts that run on a schedule.
- **Spend:** Estimated spend, plan limits and a token saving mode.

![A finished task, with the agent's terminal beside the diff, using made-up data](images/review.png)

## Installation

Download the package for your system from the [latest release](https://github.com/morfhq/orpheus/releases/latest); see [which file to take](../README.md#installation). You can also [build Orpheus from source](../README.md#build-from-source).

### First launch

1. **Add a project:** pick a folder with a git repository.
2. **Create a task:** describe what you want and the agent starts on a separate branch.
3. **Answer when it lights up:** when an agent needs you, the lyre string turns amber.

Codex asks you to review hooks it hasn't seen: choose to trust them the first time, or its states and questions won't reach the card.

There are no built-in bots: create yours on the Bots screen.

### Updates

Installed from a release, Orpheus looks for a new version when it opens and every 6 hours, downloads it in the background and shows “Restart to update” in the sidebar. Nothing restarts until you click it. A `.deb` or `.rpm` install asks for your password. A build from source doesn't update itself: pull the repository and build again.

Updating doesn't stop agents or project terminals. If some are still running on the previous version, Orpheus says so: use “Quit and stop agents” in the tray when they finish, then open it again.

## Usage

### New tasks

- Choose the provider, model, effort, execution mode and base branch under the prompt. Orpheus never starts a model you did not pick: the first task of a project asks for one, and later tasks remember it. Select a named account here if you have configured one. Workers using the same provider inherit that account.
- A worktree starts from the repository’s main branch by default. You can enter a branch name yourself. Orpheus uses local keywords for races, named accounts and providers with overrides. For an unconfigured Claude or Codex account it can use the provider CLI to generate the name.
- Each project remembers the last agent or bot, model, effort, mode and worktree choice. “Create and continue” (`Ctrl Shift Enter`, `Cmd` on macOS) creates the task and keeps the dialog open for the next one.
- “Templates” inserts a text you saved at the cursor, and saves what you wrote as one, for that project or for all of them. Rename, edit and delete them in Settings.
- The model lists, on a new task and in Settings, come from the installed CLI (`codex debug models`, and a `list_models` request to Claude Code, which makes no API turn), with a built-in list when it can't be asked. Antigravity lists each model once per effort level (`agy models`); Orpheus shows the model once, with its levels under **Reasoning**. A name can be typed when the search matches nothing.
- "From an issue" fills the prompt with an open issue of the project (through `gh`), names the branch `issue-<n>-<title>` and makes the pull request close it.
- Files dropped on the new task prompt or on an agent's terminal are written there as paths; a pasted image is saved in `attachments/`, in the data folder, first. In an agent's terminal `Ctrl V` pastes; a plain terminal keeps that key for the program in it, so paste with `Ctrl Shift V` there. Claude may ask before reading a file outside the task folder.

### States and questions

- Agent states come from the agent's own hooks, passed in through `--settings` (Claude) or `-c` (Codex), so your user configuration is never touched.
- Claude's permission requests and questions can be answered on the card or on the agent screen, and the terminal dialog keeps working. On the agent screen, “Deny with a note…” and “Answer with a note…” send your own text back.
- When Claude presents a plan, it shows as text on the agent screen, in the chat and in the queue: **Approve**, **Ask for changes** (with what to change; a chat message does the same) or **Answer in terminal** for its other choices. The card offers Approve only when the whole plan fits. A plan approved in Orpheus continues with manual approval of edits (the `default` permission mode), whatever mode the task was in before planning.
- Codex's permission requests can be answered there too. Codex shows its own dialog only after "Answer in terminal". Plain terminals are answered in the terminal only.
- A conversation that ended can be resumed from its card.

### The board, the sidebar and search

- Cards in Working and Idle are short: title, latest activity and one line with the agent, project and time. A question, a plan limit, a failed setup, a full context, Resume or a worker that needs you always shows. "Comfortable" in the board header shows every card whole.
- Idle collapses to a narrow strip; click it to open it. In a window too narrow for four columns it starts collapsed.
- A finished card offers "Review diff" when there are changes, then "Open PR", or "View PR" once Orpheus knows the pull request.
- The sidebar keeps Office, Automations, Spend and Archived under "More". A project with many tasks shows 6 of them (all that wait for you, then working, done and the newest) and "N more" for the rest.
- With an agent on screen, the search (`Ctrl K`) offers its diff, pull request, Pause, End and Resume first. It also finds the sessions open outside Orpheus.

### The agent screen

- The side panel includes **Info**, **Diff** and **PR**. Drag its edge to resize it. **Info** shows the task’s folder, branch, spend, workers, messages and the context the provider uses. It hides MCP arguments, environment variables and headers.
- Open **Split** in the side panel to read and reply to a second chat alongside the current task. Terminal-only tasks are excluded from the list.
- Claude Code, Codex, OpenCode and Antigravity support **Chat** and **Terminal** for the same session. Chat reads the provider’s transcript and sends messages to the terminal. Click a tool call to see its output. Answer permissions and questions in chat, and use the terminal for login, folder trust and interactive menus. Stop (`Esc`) interrupts the turn.
- You can open a stopped task to read the conversation without starting the provider. Sending a message resumes a supported session with a saved session ID, including after the daemon restarts.
- Typing `/` at the start of a chat message opens a menu of commands (and, on Claude, its skills): arrows to move, `Enter` or `Tab` to complete, `Esc` to close. Commands that open a dialog are left to the terminal.
- When a task has stopped, **On resume** lets you change its model, effort and supported permissions for the next launch. **CLI default** leaves permission selection to the provider. Codex offers read-only access, workspace writes with approval on request, and automatic workspace writes.
- Open **Editor** for the built-in editor or **Open in editor** to use an external program. You can also install code-server in Settings. In the built-in editor, follow a file and line link from chat, a tool result or a diff to jump to the file.
- The built-in editor keeps unsaved tabs while you switch tasks or open Settings. Save before quitting the app. If the file changed on disk, copy your edits before choosing **Reload from disk**. Binary files and invalid UTF-8 cannot be saved as text.
- Built-in diagnostics work immediately. **Allow workspace tools** permits external linters, formatters and build scripts to run code in this workspace. Review the project before granting access. You can turn it off at any time, and restarting the daemon clears the permission.

### Sessions opened outside Orpheus

A Claude Code session started in another terminal appears within about 5 seconds: under Sessions in the sidebar, below the projects, with a working or idle dot and its folder. Outside Orpheus, there, opens the whole list, which also has the sessions that ended in the last 7 days, including those of folders that aren't projects. Opening one shows its conversation, read only.

"Continue here" makes a task of an ended session and resumes it in the same folder, without a worktree. For a session that is still open the button is "Continue a copy here": it forks the conversation, so the original goes on by itself, and both edit the same folder. Orpheus reads the files Claude Code keeps in `~/.claude` (or `CLAUDE_CONFIG_DIR`). External Codex and Antigravity conversations are read-only because Orpheus cannot verify whether another process is still using them.

### Project terminals

- The terminal icon on a project in the sidebar, “New terminal” in its right-click menu, or “New terminal in \<project\>” in the search (`Ctrl K`) opens a shell at the root of the project. A project can have several; they are listed under it, after its tasks.
- They are not tasks: they have no card, don't count towards the limit of agents and never notify you. For a terminal in a worktree or with a card of its own, create a task with the agent Terminal.
- “Close” on its screen, or the X in the sidebar, ends the shell and what runs in it at once, without asking. A shell that exits leaves the list by itself. Terminals stay open when you close the window, but not when the daemon stops.

### Review, pull requests and merging

- Comments left on the diff are sent to the agent as one instruction.
- The PR tab of a task with a worktree lists the checks of its pull request and the unresolved review comments, read with `gh`. What you pick is sent as one instruction, with the end of each failed GitHub Actions log, and an agent that has exited is resumed to receive it. Comments from people who are not collaborators start unchecked.
- "Approve and merge" uses `gh pr merge` when there is an open pull request. Otherwise it runs `git merge --no-ff` into the branch the worktree was created from, and aborts the merge on conflict.
- With "Auto-fix CI" on (per task, or for new tasks in Settings), GitHub is asked every 3 minutes (changeable in Settings) and new failed checks and collaborators' comments are sent to the agent once it is free and every check has finished. It stops after 3 rounds, or when the pull request is merged or closed. An exited agent is left alone.

### Coordinators and races

- A coordinator (“Coordinate” on a new task) splits its task between worker agents with `orpheus worker`, then ends its turn. Each worker reports once with `orpheus worker done`, which wakes the coordinator; so does a worker that exits, stays silent, waits 10 minutes for an answer or prints nothing for 30 minutes mid-turn (both times can be changed in Settings). Workers share its folder or get a branch of their own, at most 4 at once (2 when saving tokens).
- With bots of your own, “Coordinate” lists them as the task's team, all checked. The coordinator is told their names and roles, picks by role, and can't start a bot you unchecked; common agents are always allowed. “Coordinate with this bot” on a bot opens a new task with it as the coordinator.
- A race gives the same task to 2 to 4 agents (2 when saving tokens), each on its own `race/` branch. Picking one stops and archives the others and removes their worktrees; their branches stay.

### The Orchestration screen

- It draws every coordinator with its workers, and every bot with the sessions it opened by messaging another bot, from top to bottom: the main agent above, its workers below. When they talk, a label goes along the line from the one who sends to the one who gets it: a task, a question, an answer or a report (green, or red when something went wrong). A solid line is a worker, a dashed one a message or a hand-off. Agents with no links stay on the board only.
- Drag the background to move around and use the wheel to zoom. Cards can be dragged too, and stay where you leave them; the buttons in the corner zoom, fit everything, or put the moved cards back in place.
- Click a card to open that agent in a sidebar, without leaving the canvas: Claude's chat, with a switch to its terminal, or the terminal of any other agent. While the terminal shows there, it takes the width of the sidebar. `Esc` closes the sidebar, except while you type.

### Automations

Automations run a prompt on a schedule (hourly, daily, weekdays, weekly or cron, in the computer's time), while the daemon is up. An optional precheck command skips the run when it fails. A run is also skipped while the previous one is still at work or the limit of agents is reached; a finished one is stopped to make room, and its card can be resumed. A run missed by less than 30 minutes happens when the daemon starts. The project's `.orpheus.toml` commands must already be trusted.

### Spend and limits

- Spend is read from the transcripts at the end of each turn, subagents included. Amounts are estimates from list prices, which you can change in Settings; a subscription is not billed per token.
- "Plan limits", on the Spend screen, shows how much of the Claude and Codex plan limits is used and when each window resets, with a warning from 80% there and in the sidebar; at 100% the cards of stopped agents say when. The numbers are the ones the agents get with their answers: Claude Code hands them to a status line that Orpheus sets (claude.ai Pro and Max plans; yours still runs and is what you see), and Codex writes them in its transcripts, read at the end of each turn. No credentials are read.
- "Save tokens" (per task, or by default in Settings) picks a cheaper model and effort, asks for short answers and limits messages between bots. With it on by default, fewer agents can run at once. Spend can be filtered to compare the two.
- A Claude card with a context at 70% or more has a "Compact" button while the agent is free. Settings, Token saving has two more options, both off by default: **Compact by itself at** 70, 80 or 90% sends `/compact` to a free Claude agent, once each time it crosses the limit; **Warn when a task spends over** an amount in dollars notifies you once, notes it on the card, and stops the automatic resends of `check` and Auto-fix CI for that task until you send it a message.

## Bots and messaging

Each bot lives in `~/.orpheus/bots/<name>/` (`bot.json`, `SOUL.md`, `MEMORY.md`). Deleting a bot moves its folder to `~/.orpheus/deleted-bots/`.

From inside an agent:

```sh
orpheus send --to bot:<name> --type question --subject "..." --body "..."
orpheus send --to bot:<name> --type handoff --worktree my-branch --body-file PLAN.md
orpheus ls
```

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl N` | new task |
| `Ctrl K` | search |
| `Alt N` | open Your turn; again for the next item |
| `Alt B` | board |
| `Alt A` | automations |
| `Ctrl Shift B` | show or hide the agent's sidebar |
| `Alt Shift Y` | allow the permission request on screen |
| `Alt Shift N` | deny it |
| `Alt Shift J` | skip to the next item of Your turn |
| `j` / `k` | next or previous file of the diff |
| `v` | mark the file as viewed and go to the next one not viewed |

They can be changed in Settings.

## Background daemon

- Agents run in a background daemon (`orpheus-app daemon`), started by the app and reached through `orpheus.sock` in the data folder. Its log is `daemon.log`, next to it.
- "Quit" in the tray, or closing the window, leaves the agents and project terminals running. "Quit and stop agents" ends them and the daemon. Notifications are only shown while the app is open.

## Configuration

### Providers, accounts and backups

- In **Settings → Providers**, choose what new tasks start with (or **Ask each time**), configure the executable, and add account profiles. Use a separate absolute folder or a path under `~` for each account. Sign in from the profile. OpenCode and Antigravity profiles that previously shared the default home may need a fresh sign-in.
- Disabling a provider blocks launches and resumes. **Show in Usage** controls whether its plan limits and spending appear in reports. Select another account manually when you reach a limit.
- You can add custom CLIs and select them in races. Quote launch arguments that contain spaces. Aider presets send one message and exit after the reply.
- **Export JSON** includes language, notifications, shortcuts and editor preferences. Restore these preferences from a versioned Orpheus backup. Configure commands, custom providers, credentials, accounts and remote hosts separately.

### Worktree cleanup

**Settings → Worktrees** lists managed worktrees. Stop all tasks using the tree before removal. Orpheus checks the actual commit against the task’s base and blocks removal if it cannot determine the status. Keep unique detached commits on a branch first. Forced removal requires confirmation and discards local changes and untracked files. Git branches remain available.

### Orpheus Reach

Enable Reach on the remote machine, generate a pairing token and restart its daemon to start the listener. Copy the token while it is visible. Add a host on this computer using its SSH destination, the remote Reach port and the pairing token. For a manually forwarded connection, enter the local tunnel address and port instead. **Test** checks authentication through the same connection used for tasks.

Select a remote task in the sidebar to read chat, send messages, use its terminal or edit files. Use an updated daemon on both machines. The SSH option requires `nc` on the remote host. Anyone with a valid pairing token and access to the listener can operate tasks and edit files. Keep tokens private.

### Where things are kept

- Worktrees live in `~/.orpheus/worktrees/` (configurable in Settings), bots in `~/.orpheus/bots/`, and the database and settings in `~/.local/share/orpheus/`. On Windows, `~` is your user folder and the database and settings are in `%LOCALAPPDATA%\orpheus\`.
- The app is in English or Brazilian Portuguese. It follows the system's language until you pick one in Settings, Language; the tray and the notifications follow the same choice.
- `ORPHEUS_HOME=<folder>` keeps everything inside a single folder.

### Project setup: `.orpheus.toml`

A `.orpheus.toml` at the project root prepares each new worktree. Home and New Task show a confirmation before trusting project commands. Changes to the command set require approval again. The setup command runs with a limited environment before the agent launches. If it fails, Enter retries it and `s` then Enter skips it. The archive command runs before worktree removal. Orpheus links `shared` paths from the main checkout and copies `copy` files. Git ignores both.

```toml
setup = "npm install"
archive = "docker compose down"
check = "npm test"
shared = ["node_modules"]
copy = [".env"]
```

#### `check`: run after each turn

`check` needs the same approval as `setup`, and also applies to tasks without a worktree. It is always read from the project's main checkout, never from a worktree, and runs in the agent's folder. An unapproved or changed command does not run; the card says it needs approval.

- It runs when an agent's turn ends (not for plain terminals), if the diff differs from the one last checked. It is stopped, with everything it started, after 10 minutes, or when the task is ended or archived or the daemon stops. One runs at a time in each folder.
- It is skipped while the agent has workers at work or waits on another agent, and for a worker that shares its coordinator's folder.
- On failure the end of the output (last 4 KB) goes to the agent, at most **3 rounds** in a row; then the card shows “Check failed”. A pass, or a message from you, starts the count again. A timeout is only shown.
- A result is dropped if the agent starts working again or the diff changes while it runs, so a check should not change files that git sees.
- A worker with a branch of its own has its report held until the check ends; the coordinator gets one report with a line on the result.

The result shows on the card, the queue, the task's screen (with “Run the check again”) and the merge dialog, where it warns but does not block. The “done” notification waits for it.

## Troubleshooting

### The app doesn't start

If Orpheus reports that the daemon did not start, look at `daemon.log` in the data folder.

### No tray icon

Without `libayatana-appindicator` the app runs with no tray icon. Install it and open Orpheus again.

### Codex cards don't change state

Codex runs only the hooks you have trusted. Trust the Orpheus hooks when Codex asks you to review them.

## Limitations

- The installers are for Linux (x86-64), macOS (Apple silicon and Intel) and Windows (x64). The Windows one isn't signed yet, so SmartScreen may block it the first time: choose **More info → Run anyway**.
- On Windows, [Git for Windows](https://gitforwindows.org/) is required: project commands run in its Git Bash (set `ORPHEUS_SHELL` to use another `bash.exe`). Turn on `git config --global core.longpaths true` if worktree paths get long. A shared folder (`shared` in `.orpheus.toml`) becomes a symlink, or a junction when Windows doesn't allow symlinks, and a shared file a symlink or, failing that, a copy.
- Archiving a task that has a worktree stops its agent first on Windows, because Windows can't delete a folder a process is working in.
- The macOS app isn't signed by Apple, so it has to be allowed by hand the first time.
- Agents don't survive a reboot (their conversations can be resumed).
- Claude Code, Codex, OpenCode and Antigravity have integrated chat support. Custom CLI tasks use the terminal.
- There is no mobile app.

See the [roadmap](../ROADMAP.md).

## Contributing

Found a bug or have an idea? [Open an issue](https://github.com/morfhq/orpheus/issues/new). To run Orpheus in development, run the tests, or send a pull request, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## License

Copyright © 2026 Morf. Licensed under the [MIT License](../LICENSE).
