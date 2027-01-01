# Orpheus roadmap

Estimated effort: **S** small, **M** medium, **L** large. Phases are listed in proposed priority order.

## Phase 1: Reliability

- [x] Resume conversations after restarting the app (M). `session_id` is already saved, which gives Claude a starting point.
- [x] Agents survive closing the window (L). Requires splitting the `Hub` into a daemon.
- [x] Archived tasks screen (S). The backend can already unarchive.

## Phase 2: UI/UX and daily workflow

- [x] Each project's sessions in the sidebar, expandable, with the state dot and direct access (S).
- [x] Settings screen: default agent, model and effort, notifications, shortcuts and worktrees folder (M).
- [x] Choose model and effort on a new task (S).
- [x] Choose the worktree's base branch (S).
- [x] Open a pull request from the app (M).
- [x] Comment on the diff and send it back to the agent (M).
- [x] Codex states and questions on the card (M/L, depends on what Codex exposes).
- [x] AI info tabs on the agent screen, like Orca: memory (CLAUDE.md / AGENTS.md / bot MEMORY.md), context in use, rules, skills, MCP servers and hooks (M).

## Phase 3: Differentiators

- [x] Spend tracking per task, bot and project (M). Comes before token saving mode, so its effect can be measured.
- [x] Token saving mode, global or per task (M):
  - cheaper model and effort;
  - lower limit on messages between bots;
  - lower limit on concurrent agents;
  - shorter answers, requested in the system prompt.
- [x] Races: the same task on several agents, then pick the best diff (M).
- [x] Orchestrator mode: one bot splits the work and coordinates the others (L).

Races and orchestrator mode spend more tokens and should respect token saving mode.

## Phase 4: Workflow, like Orca

Taken from [Orca](https://github.com/stablyai/orca), the reference for how Orpheus should work. Only what fits Orpheus (daemon, board, bots, `orpheus` CLI) is listed. Items are numbered in the order they should be built, one pull request each.

### 4a: Close the task loop

- [x] 1. Worktree setup per project (S/M). `.orpheus.toml` at the repository root:
  - `setup`, run in the task's terminal before the agent; a failure shows on the card and can be retried;
  - `archive`, run before the worktree is removed;
  - `shared`, folders linked from the main checkout (`node_modules`, `.cache`);
  - `copy`, ignored files copied into the worktree (`.env`).

  Starts at `worktree::create` and `worktree::remove`.
- [x] 2. Send failing CI checks and PR review comments back to the agent (M). A PR tab on the agent screen, filled through `gh`, with the tail of failed logs. "Send to agent" builds one instruction, like diff comments do. Builds on `merge.rs`.
- [x] 3. Start a task from a GitHub issue (M). The issue becomes the prompt and names the branch `issue-<n>-<slug>`; the card shows the link and the pull request closes the issue.
- [x] 4. Drag files and images into the new task prompt and the reply box (S). Files are copied into the worktree and their paths added to the text.

### 4b: Run without you watching

- [x] 5. Automations (M). Scheduled prompts per project, run by the daemon: hourly, daily, weekdays, weekly or cron, with a time zone. An optional precheck command skips the run when it fails. Run history, a screen and `orpheus automation`. Respects token saving and the limit of concurrent agents.
- [x] 6. Event triggers (M, needs 2 and 5). A task with "Auto-fix CI" on gets failed checks and review comments without being asked. The daemon polls `gh` only while there are open pull requests.
- [x] 7. Tell a coordinator about a worker that is stuck (S). A turn that ends without a report was already reminded once; this covers one that waits for an answer or goes quiet. Builds on `hub/workers.rs`.
- [x] 8. Usage limits (M). How much of the Claude and Codex plan limits is used and when they reset, next to spend, with a warning from 80%. The numbers come from Claude Code's status line and Codex's transcripts.
- [x] Chat view (M). Claude Code, Codex, OpenCode and Antigravity tasks show a conversation alongside the terminal. Sending a message can resume a stopped task with a saved session.
- [x] Stream partial replies as they arrive.

### 4c: More agents and more room

- [x] 9. Custom CLI definitions in `agents/<id>.toml` specify the program, arguments, environment, model options and prompt delivery. Aider presets run a single turn.
- [ ] Generalize hooks and resume support for custom CLIs and migrate built-in definitions.
- [x] 10. Split view shows a second task’s chat beside the current task.
- [ ] Support arbitrary layouts for terminals, diffs and info panels.
- [x] 11. Worktree cleanup lists managed trees, checks for active tasks and unique commits, and confirms destructive removal. Branches are kept.
- [x] 12. Several accounts per provider with manual selection per task and separate usage limits.
- [ ] Optional automatic account switching at a plan limit.

## Phase 5: Orpheus Reach — Accounts and remote

- [ ] Sign in with an Orpheus account (M/L).
- [ ] Sync across machines (L). Start with settings and bots; memories and history later.
- [x] A phone client and guest links, served by the daemon.
- [ ] Notifications on the phone, and apps in the stores.
- [ ] macOS, then Windows (L).
- [x] Pair a remote daemon over SSH or a forwarded port and open an existing task’s chat, terminal or editor.
- [x] Create and manage the full task lifecycle on a remote host.
- [ ] Talk to bots from outside the app: Telegram first, then Slack (M/L).
- [x] A browser beside each task, for any site, with saved logins and recording.
- [ ] Let an agent drive that browser, with a profile of its own.

Sign-in and sync need a server, with hosting costs and responsibility for user data. Code and conversations may contain secrets, so how that data is protected must be defined before implementation. Bot connectors send them outside the machine, so the same applies.

## Phase 6: Work from anywhere, less friction

- [x] 1. List, read and continue external Claude Code sessions. External Codex and Antigravity sessions stay read-only until ownership can be verified.
- [ ] 2. A "Your turn" queue to answer what is waiting, one after another.
- [x] 3. Leaner navigation and board.
- [x] 4. Chat for OpenCode and Antigravity, with plan approval.
- [ ] 5. Faster new tasks, and coordination with the user's own bots.
- [ ] 6. A project `check` command after each turn, and context compaction.

## Phase 7: Everything in one place

- [x] 1. Goals, and questions and images in streaming chats.
- [x] 2. Chats without a project, and tasks over several repositories.
- [x] 3. Every pull request of a repository: list, review, merge and work on it.
- [x] 4. Tasks created on other machines and moved between them.
- [x] 5. Issues from Linear and Jira.
- [x] 6. Themes, and replies read aloud.
