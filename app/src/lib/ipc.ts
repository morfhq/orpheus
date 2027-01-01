import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type AgentKind = "claude" | "codex" | "opencode" | "antigravity" | "shell";
/** One program Orpheus needs and whether this machine has it. */
export interface Tool {
  name: string;
  found: boolean;
  version: string | null;
  /** Only for `gh`. */
  signed_in: boolean | null;
}

export type AgentState = "starting" | "needs_you" | "working" | "done" | "idle" | "exited";

export interface Commands {
  setup: string | null;
  archive: string | null;
  /** Absent on an older daemon. */
  check?: string | null;
}

export type ProjectSetup = Commands & { trusted: boolean };

export interface PrCheck {
  key: string;
  name: string;
  outcome: "passed" | "failed" | "pending" | "skipped";
  url: string;
  sent: boolean;
}

export interface PrComment {
  key: string;
  author: string;
  trusted: boolean;
  path: string | null;
  line: number | null;
  body: string;
  sent: boolean;
}

export interface PrStatus {
  number: number;
  url: string;
  head: string;
  checks: PrCheck[];
  comments: PrComment[];
}

export interface Branches {
  all: string[];
  current: string | null;
  /** The repository's main branch. */
  default: string | null;
  /** Merged or stale, listed apart. */
  older: string[];
}

export interface Model {
  /** What is passed to the CLI. */
  value: string;
  name: string;
  hint: string;
  /** `null` when the CLI doesn't say, empty when the model takes none. */
  efforts: string[] | null;
  /** The level the CLI starts from, when it says. */
  default_effort?: string | null;
  /** Older models and pinned versions. */
  folded: boolean;
}

export interface Catalog {
  models: Model[];
  default_efforts: string[];
  source: "cli" | "built_in" | "missing";
  problem: string | null;
}

export type Tracker = "linear" | "jira";

export interface TrackerConnection {
  site: string;
  email: string;
  name: string;
}

export interface IssueRef {
  number: number;
  /** Such as `ENG-12`, when it isn't from GitHub. */
  key?: string | null;
  url: string;
}

export type Issue = IssueRef & { title: string; body: string; labels: string[] };

export interface Automation {
  id: string;
  name: string;
  project: string;
  prompt: string;
  kind: AgentKind | null;
  bot: string | null;
  model: string | null;
  effort: string | null;
  saving: boolean | null;
  schedule: string;
  precheck: string | null;
  worktree: boolean;
  native?: boolean;
  enabled: boolean;
  since: number;
  last_run_at: number | null;
}

export interface AutomationRun {
  at: number;
  status: "ran" | "skipped_precheck" | "skipped_running" | "skipped_limit" | "skipped_plan" | "failed";
  agent: string | null;
  detail: string;
}

export type Scheduled = Automation & { next_run_at: number | null; last_run: AutomationRun | null };

/** The project's `check` command, run when a turn ends. */
export interface Check {
  state: "running" | "passed" | "failed" | "timed_out" | "untrusted";
  round: number;
  /** The end of what a failed run printed. */
  output: string;
}

/** Another repository a task works in. */
export interface TaskRepo {
  name: string;
  project: string;
  cwd: string;
  worktree: string | null;
  branch: string | null;
  base_branch: string | null;
}

export interface Pull {
  number: number;
  title: string;
  author: string;
  head: string;
  base: string;
  draft: boolean;
  /** `approved`, `changes_requested`, `review_required` or empty. */
  decision: string;
  state: "open" | "closed" | "merged";
  updated: string;
  url: string;
  added: number;
  removed: number;
}

export interface PullRemark {
  id: number;
  author: string;
  body: string;
  at: string;
  decision: string | null;
}

export interface PullThread {
  id: string;
  path: string;
  line: number | null;
  /** On a removed line. */
  old: boolean;
  resolved: boolean;
  outdated: boolean;
  comments: PullRemark[];
}

export interface PullDetail extends Pull {
  body: string;
  /** What a review or a merge is about. */
  commit: string;
  conflicts: boolean;
  own: boolean;
  checks: PrCheck[];
  talk: PullRemark[];
  threads: PullThread[];
  patch: string;
}

export type PullFilter = "open" | "review" | "mine" | "closed";
export type Verdict = "comment" | "approve" | "request_changes";
/** A line comment kept until the review is sent. */
export interface PullDraft {
  path: string;
  line: number;
  old: boolean;
  body: string;
}

export interface ProjectRepo {
  name: string;
  path: string;
  /** Added in Settings, rather than found in the project's folder. */
  added: boolean;
}

export interface Agent {
  repos?: TaskRepo[];
  continuation?: string | null;
  forked_from?: string | null;
  native?: boolean;
  /** What it keeps working towards. */
  goal?: string | null;
  check?: Check | null;
  /** Spent more than the settings warn about. */
  over_spend?: boolean;
  spend_hold?: boolean;
  auto_fix: boolean;
  /** The pull request the automatic fixes watch, when known. */
  auto_pr?: number | null;
  automation: string | null;
  issue: IssueRef | null;
  pr_sent: string[];
  setup: "running" | "failed" | null;
  id: string;
  kind: AgentKind;
  bot: string | null;
  project: string;
  cwd: string;
  branch: string | null;
  worktree: string | null;
  state: AgentState;
  title: string;
  last_message: string;
  /** How much of the model's context window the conversation fills; Claude only. */
  context_percent?: number | null;
  state_since: number;
  subagents: number;
  added: number;
  removed: number;
  waiting_on: string | null;
  exit_code: number | null;
  created_at: number;
  base_branch: string | null;
  question: Question | null;
  session_id: string | null;
  model: string | null;
  effort: string | null;
  permission_mode?: string | null;
  account?: string | null;
  machine?: string | null;
  custom_agent?: string | null;
  transcript_path: string | null;
  spend?: Record<string, Record<string, Tokens>>;
  total: Sum;
  saving: boolean;
  /** Shared by the agents competing on the same task. */
  race: string | null;
  /** The coordinator that started this worker. */
  parent: string | null;
  coordinator: boolean;
  report: { outcome: "succeeded" | "failed"; summary: string; at: number } | null;
}

export interface Tokens {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cache_write_1h: number;
}

/** A shell opened on a project. It is not an agent. */
export interface ProjectTerminal {
  id: string;
  project: string;
  name: string;
}

/** Tokens added up and priced. The amount is an estimate from list prices. */
export interface Sum {
  tokens: Tokens;
  usd: number;
  unpriced: boolean;
}

export interface SpendReport {
  total: Sum;
  projects: (Sum & { name: string })[];
  bots: (Sum & { name: string })[];
  /** By UTC day (`2026-12-14`), oldest first; days with no spend are left out. */
  days: (Sum & { name: string })[];
  tasks: (Sum & { id: string; title: string; who: string; project: string; archived: boolean; saving: boolean; team: Sum | null })[];
}

export interface LimitWindow {
  label: string;
  used_percent: number;
  resets_at: number | null;
}

/** A provider's plan limits, as it last reported them. */
export interface Usage {
  provider: Exclude<AgentKind, "shell">;
  account?: string | null;
  windows: LimitWindow[];
  updated_at: number;
}

export interface Price {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export type Scope = "user" | "project" | "local" | "bot" | "orpheus";

export interface Doc {
  scope: Scope;
  path: string;
  content: string;
}

export interface AgentInfo {
  memory: Doc[];
  context: { used_tokens: number; window_tokens: number; model: string | null } | null;
  rules: Doc[];
  skills: { scope: Scope; name: string; description: string; path: string }[];
  mcp: { scope: Scope; name: string; transport: string; target: string }[];
  hooks: { scope: Scope; event: string; command: string; orpheus: boolean }[];
  problems: { path: string; error: string }[];
}

export type Archived = Agent & { worktree_exists: boolean };

export interface Question {
  id: string;
  kind: "permission" | "choice" | "plan";
  text: string;
  detail: string;
  options: string[];
  complete: boolean;
}

export interface Answer {
  question_id: string;
  allow?: boolean;
  choice?: number;
  message?: string;
  /** Hand the request over to the agent's own dialog. */
  release?: boolean;
}

export type ChatEntry =
  | { type: "user" | "agent"; id: string; text: string }
  | { type: "tool"; id: string; name: string; summary: string; file: string | null }
  | { type: "result"; id: string; ok: boolean; output: string; note: string | null; added: number; removed: number }
  | { type: "subagent"; id: string; description: string };

export interface ChatCursor {
  file: string;
  offset: number;
}

export interface ChatSubagent {
  /** Of the entry that started it. */
  id: string;
  /** What its conversation is asked for with. */
  agent: string;
  finished: boolean;
  tools: number;
  seconds: number;
}

export interface Chat {
  cursor: ChatCursor | null;
  /** What was read before belongs to another file. */
  reset: boolean;
  entries: ChatEntry[];
  subagents: ChatSubagent[];
}

/** A Claude Code session opened outside Orpheus. */
export interface ExternalSession {
  id: string;
  kind?: AgentKind;
  cwd: string;
  /** Empty when nothing was said yet. */
  title: string;
  open: boolean;
  busy: boolean;
  updated_at: number;
}

export type MergeMethod = "merge" | "squash" | "rebase";

export interface Source {
  branch:string|null; branches:string[]; upstream:string|null;
  changes:{path:string;index:string;working:string}[];
  history:[string,string][]; patch:string|null;
}
export interface MergePlan {
  branch: string;
  base: string;
  pr: number | null;
  pr_url: string | null;
  head: string;
  commits: number;
  blocker: "dirty" | "unpushed" | "not_on_base" | "base_dirty" | "empty" | null;
}

export interface BotSpec {
  name: string;
  role: string;
  agent: Exclude<AgentKind, "shell">;
  model: string | null;
  effort: string | null;
  avatar: string | null;
}

export interface Message {
  id: number;
  thread: string;
  from_agent: string;
  from_name: string;
  to_agent: string;
  to_name: string;
  kind: "question" | "reply" | "handoff" | "note" | "worker_done" | "escalation";
  subject: string;
  body: string;
  created_at: number;
}

export interface Bot {
  name: string;
  agent: AgentKind;
  avatar: string | null;
  model: string | null;
  effort: string | null;
  role: string;
  dir: string;
  soul: string;
  memory: string;
}

export interface FileStat {
  path: string;
  added: number;
  removed: number;
  untracked: boolean;
}

export interface CreateAgent {
  native?: boolean;
  project: string;
  kind?: AgentKind;
  custom_agent?: string;
  bot?: string;
  model?: string;
  effort?: string;
  permission_mode?: string;
  account?: string;
  prompt: string;
  worktree: boolean;
  branch?: string;
  base_branch?: string;
  saving?: boolean;
  coordinator?: boolean;
  /** The bots a coordinator may use; empty when none was chosen. */
  team?: string[];
  /** The user has bots and chose none of them. */
  no_bots?: boolean;
  issue?: IssueRef;
  auto_fix?: boolean;
  /** Works on this pull request, on its branch. */
  pull?: number;
  /** The other repositories it works in; all of them when absent. */
  repos?: string[];
}

export interface Runner {
  custom_agent?: string;
  kind?: AgentKind;
  bot?: string;
  model?: string;
  effort?: string;
}

export interface RaceRequest {
  issue?: IssueRef;
  project: string;
  prompt: string;
  base_branch?: string;
  saving?: boolean;
  native?: boolean;
  runners: Runner[];
}

export interface AgentDefaults {
  model: string | null;
  effort: string | null;
}

export interface Settings {
  language?: "auto" | "en" | "pt-BR";
  workers: { waiting_minutes: number; quiet_minutes: number; claude: AgentDefaults; codex: AgentDefaults };
  auto_fix: { enabled: boolean; minutes: number };
  default_agent: AgentKind;
  default_custom_agent?: string | null;
  custom_default_model?: string | null;
  claude: AgentDefaults;
  codex: AgentDefaults;
  opencode: AgentDefaults;
  antigravity: AgentDefaults;
  notifications: { needs_you: boolean; done: boolean };
  shortcuts: Record<string, string>;
  worktrees_dir: string | null;
  editor: EditorSettings;
  cheap_explore: boolean;
  /** The name Orpheus shows for a project, by its path. */
  project_names: Record<string, string>;
  prices: Record<string, Price>;
  saving: Saving;
  /** Sends `/compact` from this percentage of context; off when empty. */
  compact_at?: number | null;
  /** Warns when a task spends more than this, in dollars; off when empty. */
  spend_warning?: number | null;
  /** Missing from a daemon that knows neither templates nor teams. */
  templates?: Template[];
  accounts?: AccountProfile[];
  providers?: Record<string, ProviderConfig>;
  reach?: ReachConfig;
  theme?: string;
  web?: WebConfig;
  trackers?: Partial<Record<Tracker, TrackerConnection>>;
  project_overrides?: Record<string, ProjectSettings>;
}

export interface SecretMeta {
  id?: string;
  protected?: boolean;
  name: string;
  description: string;
  scopes: string[];
  updated_at: number;
  hint: string;
}

export interface SecretFinding {
  kind: string;
  preview: string;
  start: number;
  end: number;
}

export interface McpServerDef {
  id: string;
  name: string;
  transport: "stdio" | "http" | string;
  command: string | null;
  args: string[];
  url: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
  auth_command: string | null;
  enabled: boolean;
  project: string | null;
}

export interface SkillDef {
  id: string;
  name: string;
  description: string;
  content: string;
  scope: "orpheus" | "project" | string;
  path: string;
  enabled: boolean;
}

export interface PreviewElement {
  selector: string;
  tag: string;
  text: string;
  html: string;
  rect: [number, number, number, number] | null;
}

export interface PreviewSnapshot {
  url: string;
  title: string;
  text: string;
  elements: PreviewElement[];
  console_errors: string[];
  captured_at: number;
}

export interface PreviewCommand {
  id: string;
  kind: string;
  selector?: string | null;
  value?: string | null;
  url?: string | null;
}

export type BrowserInput =
  | { type: "mouse"; action: "mousePressed" | "mouseReleased" | "mouseMoved"; x: number; y: number; button: string; buttons: number; clicks: number; modifiers: number }
  | { type: "wheel"; x: number; y: number; dx: number; dy: number }
  | { type: "key"; down: boolean; key: string; code: string; key_code: number; text?: string; modifiers: number }
  | { type: "text"; text: string };

export interface BrowserFrame {
  seq: number;
  /** JPEG in base64; absent when only the rest changed. */
  image: string | null;
  width: number;
  height: number;
  url: string;
  title: string;
  loading: boolean;
  recording: boolean;
  closed: boolean;
}

export interface PreviewState {
  target_url: string | null;
  proxy_url: string | null;
  selected: PreviewElement | null;
  snapshot: PreviewSnapshot | null;
}

export interface ProviderDiagnostic {
  provider: string;
  account: string | null;
  enabled: boolean;
  command: string;
  resolved_path: string | null;
  config_dir: string | null;
  config_dir_exists: boolean;
  version: string | null;
  latency_ms: number;
  auth_ok: boolean | null;
  catalog_source: "cli" | "built_in" | "missing" | string;
  catalog_count: number;
  issues: string[];
  suggestions: string[];
}

export interface ProjectProviderOverride {
  enabled?: boolean | null;
  show_in_usage?: boolean | null;
  display_name?: string | null;
  command?: string | null;
  config_dir?: string | null;
  args?: string[];
  env?: Record<string, string>;
}

export interface ProjectSettings {
  default_agent?: AgentKind | null;
  default_custom_agent?: string | null;
  custom_default_model?: string | null;
  permission_mode?: string | null;
  claude?: AgentDefaults | null;
  codex?: AgentDefaults | null;
  opencode?: AgentDefaults | null;
  antigravity?: AgentDefaults | null;
  worktrees_dir?: string | null;
  saving_enabled?: boolean | null;
  auto_fix_enabled?: boolean | null;
  providers?: Record<string, ProjectProviderOverride>;
  /** Other folders its tasks work in. */
  folders?: string[];
}

export interface ProviderConfig {
  enabled: boolean;
  display_name: string | null;
  show_in_usage: boolean;
  command: string | null;
  config_dir: string | null;
  args: string[];
  env: Record<string, string>;
}

export interface AccountProfile {
  id: string;
  provider: AgentKind;
  label: string;
  config_dir: string;
}

export interface ReachHost {
  id: string;
  name: string;
  target: string;
  ssh: boolean;
  port?: number | null;
  token_fingerprint: string;
  token?: string | null;
  last_seen: number | null;
}

export interface ReachSnapshot {
  host_id: string;
  host_name: string;
  target: string;
  ok: boolean;
  error: string | null;
  projects: string[];
  agents: Agent[];
}

export interface WebConfig {
  enabled: boolean;
  /** Heard on the local network, rather than only on this machine. */
  network: boolean;
  port: number;
  /** What links start with, when a tunnel or a proxy is in front. */
  address: string;
}

/** Somebody let in through a browser. */
export interface Visitor {
  id: string;
  label: string;
  /** The only task a guest sees. */
  task: string | null;
  writes: boolean;
  created: number;
  expires: number | null;
  last_seen: number | null;
}

export interface WebLink {
  url: string;
  expires: number;
}

export interface ReachConfig {
  enabled: boolean;
  device_name: string;
  port: number;
  token_hash: string | null;
  hosts: ReachHost[];
}

export interface WorktreeInfo {
  path: string;
  project: string;
  branch: string | null;
  dirty: boolean | null;
  unmerged_commits: number | null;
  size_bytes: number;
  agent_id: string | null;
  agent_state: AgentState | null;
}

export interface CustomAgentDef {
  id: string;
  name: string;
  command: string;
  args: string[];
  model_flag: string | null;
  prompt_flag: string | null;
  models: string[];
  env?: Record<string, string>;
}

export interface Template {
  name: string;
  text: string;
  /** The only project that offers it; every project when `null`. */
  project: string | null;
}

export interface EditorSettings {
  open_command: string | null;
  server_path: string | null;
  font_family?: string | null;
  font_size?: number;
  tab_size?: number;
  insert_spaces?: boolean;
  word_wrap?: boolean;
  relative_line_numbers?: boolean;
  format_on_save?: boolean;
  vim_mode?: boolean;
  imported_from?: string | null;
}

export interface FormatResult {
  formatted: boolean;
  content: string;
  tool: string | null;
}

export interface ImportedEditorPreview {
  font_family: string | null;
  font_size: number | null;
  tab_size: number | null;
  insert_spaces: boolean | null;
  word_wrap: boolean | null;
  relative_line_numbers: boolean | null;
  format_on_save: boolean | null;
  vim_mode: boolean | null;
}

export interface ImportableEditor {
  id: string;
  name: string;
  config_path: string;
  command: string;
  preview: ImportedEditorPreview;
}

/** An editor of the user's that was found on this computer. */
export interface FoundEditor {
  id: string;
  label: string;
  command: string;
}

export interface EditorStatus {
  installed: boolean;
  /** The server is the one chosen in the settings. */
  custom: boolean;
  version: string;
  supported: boolean;
  /** Bytes to download. */
  size: number;
  installing: boolean;
  /** Tasks with a server running. */
  running: string[];
}

export interface EditorProgress {
  phase: "download" | "verify" | "extract";
  done: number;
  total: number;
}

export interface EditorFile {
  path: string;
  status: string | null;
}

export interface EditorTree {
  tools_allowed: boolean;
  root: string;
  branch: string | null;
  files: EditorFile[];
  truncated: boolean;
}

export interface EditorContent {
  revision: string;
  path: string;
  content: string;
  size: number;
  binary: boolean;
}

export interface EditorWriteResult {
  revision: string;
  path: string;
  size: number;
}

export interface LintDiagnostic {
  line: number;
  col: number;
  end_line: number;
  end_col: number;
  severity: "error" | "warning" | "info";
  message: string;
  source: string;
  code: string | null;
}

export interface LintReport {
  tool: string | null;
  diagnostics: LintDiagnostic[];
}

export interface Saving {
  enabled: boolean;
  claude: AgentDefaults;
  codex: AgentDefaults;
  opencode: AgentDefaults;
  antigravity: AgentDefaults;
  max_thread_messages: number;
  max_live_agents: number;
  brief: boolean;
}

export type HubEvent =
  | { type: "chat_changed"; id: string }
  | { type: "settings"; settings: Settings }
  | { type: "agent"; agent: Agent }
  | { type: "removed"; id: string }
  | { type: "message"; message: Message }
  | { type: "usage"; usage: Usage[] }
  | { type: "terminal_opened"; terminal: ProjectTerminal }
  | { type: "terminal_closed"; id: string }
  | { type: "sessions"; sessions: ExternalSession[] };

/** Calls a method of the daemon. */
const rpc = <T>(method: string, params: Record<string, unknown> = {}) => invoke<T>("rpc", { method, params });

export function editorClient(call: typeof rpc) {
  return {
    editorAllowTools: (id: string, allow: boolean) => call<void>("editor_allow_tools", { id, allow }),
    editorTree: (id: string) => call<EditorTree>("editor_tree", { id }),
    editorRead: (id: string, path: string) => call<EditorContent>("editor_read", { id, path }),
    editorWrite: (id: string, path: string, content: string, revision: string) => call<EditorWriteResult>("editor_write", { id, path, content, revision }),
    editorLint: (id: string, path: string) => call<LintReport>("editor_lint", { id, path }),
    editorCreate: (id: string, path: string, isDir = false) => call<void>("editor_create", { id, path, is_dir: isDir }),
    editorRename: (id: string, from: string, to: string) => call<void>("editor_rename", { id, from, to }),
    editorDelete: (id: string, path: string) => call<void>("editor_delete", { id, path }),
    editorFormat: (id: string, path: string, content: string) => call<FormatResult>("editor_format", { id, path, content }),
  };
}

export interface Queued { id: number; body: string; due: number | null; status: string }
export interface Turn { id: number; prompt: string; created: number; complete: boolean }
export const api = {
  outbox: (id: string, action: "list" | "queue" | "edit" | "cancel" | "send" | "reset" = "list", item?: number, text?: string) =>
    rpc<Queued[]>("outbox", { id, action, item, text }),
  continueThread: (id: string, fork: boolean, before: string | null, kind: AgentKind, model: string | null) =>
    rpc<Agent>("continue_thread", {id, fork, before, kind, model}),
  turns: (id: string) => rpc<Turn[]>("turns", { id }),
  turnDiff: (id: string, turn: number) => rpc<string>("turn_diff", { id, turn }),
  restoreTurn: (id: string, turn: number) => rpc<string>("restore_turn", { id, turn }),
  projects: () => rpc<string[]>("list_projects"),
  addProject: (path: string) => rpc<string>("add_project", { path }),
  removeProject: (path: string) => rpc<void>("remove_project", { path }),
  checkTools: () => rpc<Tool[]>("check_tools"),
  diagnoseProvider: (agent: AgentKind, account?: string | null) =>
    rpc<ProviderDiagnostic>("diagnose_provider", { agent, account: account ?? null }),
  branches: (project: string) => rpc<Branches>("list_branches", { project }),
  models: (agent: AgentKind, refresh: boolean, account?: string) => rpc<Catalog>("list_models", { agent, refresh, account: account || null }),
  agents: () => rpc<Agent[]>("list_agents"),
  terminals: () => rpc<ProjectTerminal[]>("list_terminals"),
  openTerminal: (project: string) => rpc<ProjectTerminal>("open_terminal", { project }),
  authLogin: (tool: string, configDir?: string | null, account?: string) =>
    rpc<ProjectTerminal>("auth_login", { tool, config_dir: configDir ?? null, account: account ?? null }),
  closeTerminal: (id: string) => rpc<void>("close_terminal", { id }),
  projectSetup: (project: string) => rpc<ProjectSetup>("project_setup", { project }),
  trustProject: (project: string, commands: Commands) => rpc<void>("trust_project", { project, commands }),
  continueSetup: (id: string, retry: boolean) => rpc<void>("continue_setup", { id, retry }),
  createAgent: (request: CreateAgent) => rpc<Agent>("create_agent", { request }),
  createRace: (request: RaceRequest) => rpc<Agent[]>("create_race", { request }),
  /** Keeps this runner and discards the others of its race. */
  pickRace: (id: string) => rpc<void>("pick_race", { id }),
  kill: (id: string) => rpc<void>("kill_agent", { id }),
  archive: (id: string, removeWorktree: boolean, force = false) =>
    rpc<void>("archive_agent", { id, remove_worktree: removeWorktree, force }),
  settings: () => rpc<Settings>("get_settings"),
  saveSettings: (settings: Settings) => rpc<Settings>("save_settings", { settings }),
  resume: (id: string) => rpc<Agent>("resume_agent", { id }),
  updateAgentConfig: (id: string, config: { model?: string | null; effort?: string | null; permission_mode?: string | null }) =>
    rpc<Agent>("update_agent_config", { id, model: config.model ?? null, effort: config.effort ?? null, permission_mode: config.permission_mode ?? null }),
  archived: () => rpc<Archived[]>("list_archived"),
  unarchive: (id: string) => rpc<void>("unarchive_agent", { id }),
  uncommitted: (id: string) => rpc<string[]>("uncommitted", { id }),
  answer: (id: string, answer: Answer) => rpc<void>("answer", { id, answer }),
  instruct: (id: string, message: string) => rpc<void>("instruct", { id, message }),
  pause: (id: string) => rpc<void>("pause", { id }),
  runCheck: (id: string) => rpc<void>("run_check", { id }),
  chat: (id: string, after: ChatCursor | null, subagent: string | null) => rpc<Chat>("chat", { id, after, subagent }),
  sessions: () => rpc<ExternalSession[]>("list_sessions"),
  recentSessions: () => rpc<ExternalSession[]>("recent_sessions"),
  sessionChat: (id: string, after: ChatCursor | null, subagent: string | null) => rpc<Chat>("session_chat", { id, after, subagent }),
  adoptSession: (id: string) => rpc<Agent>("adopt_session", { id }),
  automations: () => rpc<Scheduled[]>("list_automations"),
  automationRuns: (id: string) => rpc<AutomationRun[]>("automation_runs", { id }),
  saveAutomation: (automation: Automation) => rpc<Automation>("save_automation", { automation }),
  deleteAutomation: (id: string) => rpc<void>("delete_automation", { id }),
  runAutomation: (id: string) => rpc<AutomationRun>("run_automation", { id }),
  issues: (project: string, search: string, tracker: Tracker | null = null) => rpc<Issue[]>("list_issues", { project, search, tracker }),
  connectTracker: (tracker: Tracker, site: string, email: string, token: string) => rpc<TrackerConnection>("connect_tracker", { tracker, site, email, token }),
  disconnectTracker: (tracker: Tracker) => rpc<void>("disconnect_tracker", { tracker }),
  setAutoFix: (id: string, on: boolean) => rpc<void>("set_auto_fix", { id, on }),
  searchThreads:(query:string)=>rpc<{id:string;message:string;snippet:string}[]>("search_threads",{query}),
  pullRequests: (id:string) => rpc<{number:number;title:string;url:string}[]>("pull_requests",{id}),
  source:(id:string,action="list",value="",repo?:string)=>rpc<Source>("source",{id,action,value,repo:repo||null}),
  pulls: (dir: string, filter: PullFilter, search: string) => rpc<Pull[]>("pulls", { dir, filter, search }),
  pull: (dir: string, number: number) => rpc<PullDetail>("pull", { dir, number }),
  reviewPull: (dir: string, number: number, commit: string, verdict: Verdict, body: string, drafts: PullDraft[]) =>
    rpc<void>("review_pull", { dir, number, commit, verdict, body, drafts }),
  replyPull: (dir: string, number: number, comment: number, body: string) => rpc<void>("reply_pull", { dir, number, comment, body }),
  resolvePull: (dir: string, thread: string, resolved: boolean) => rpc<void>("resolve_pull", { dir, thread, resolved }),
  mergePull: (dir: string, number: number, commit: string, method: MergeMethod) => rpc<void>("merge_pull", { dir, number, commit, method }),
  webStatus: () => rpc<{ address: string; error: string | null; visitors: Visitor[] }>("web_status"),
  webPairLink: () => rpc<WebLink>("web_pair_link"),
  guestLink: (id: string, label: string, writes: boolean, hours: number) => rpc<WebLink>("guest_link", { id, label, writes, hours }),
  revokeVisitor: (id: string) => rpc<void>("revoke_visitor", { id }),
  speak: (text: string, language: string) => rpc<void>("speak", { text, language }),
  hush: () => rpc<void>("hush"),
  scratch: () => rpc<string>("scratch"),
  adoptScratch: (id: string) => rpc<string>("adopt_scratch", { id }),
  projectRepos: (project: string) => rpc<ProjectRepo[]>("project_repos", { project }),
  prStatus: (id: string) => rpc<PrStatus | null>("pr_status", { id }),
  sendPrFeedback: (id: string, keys: string[]) => rpc<void>("send_pr_feedback", { id, keys }),
  mergePlan: (id: string, repo?: string) => rpc<MergePlan>("merge_plan", { id, repo: repo || null }),
  merge: (id: string, pr: number | null, head: string, method: MergeMethod, repo?: string) =>
    rpc<void>("merge", { id, pr, head, method, repo: repo || null }),
  prDraft: (id: string, repo?: string) => rpc<{ body: string; base: string }>("pr_draft", { id, repo: repo || null }),
  createPr: (id: string, title: string, body: string, draft: boolean, repo?: string) =>
    rpc<string>("create_pr", { id, title, body, draft, repo: repo || null }),
  saveAttachment: (bytes: Uint8Array, extension: string) =>
    invoke<string>("save_attachment", { bytes: Array.from(bytes), extension }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  detectEditors: () => invoke<FoundEditor[]>("detect_editors"),
  /** In the editor of the settings, or the one given (one of those found). */
  openInEditor: (agent: string, command?: string) => invoke<void>("open_in_editor", { agent, command: command ?? null }),
  editorStatus: () => invoke<EditorStatus>("editor_status"),
  editorInstall: () => invoke<void>("editor_install"),
  editorUninstall: () => invoke<void>("editor_uninstall"),
  /** The address of the web editor for a task, started if needed. */
  editorStart: (agent: string) => invoke<string>("editor_start", { agent }),
  editorStop: (agent: string) => invoke<void>("editor_stop", { agent }),
  onEditorProgress: (handler: (progress: EditorProgress) => void) =>
    listen<EditorProgress>("editor://progress", (e) => handler(e.payload)),
  saveBot: (spec: BotSpec, create: boolean) => rpc<void>("save_bot", { spec, create }),
  saveBotDoc: (name: string, file: "SOUL.md" | "MEMORY.md", content: string) =>
    rpc<void>("save_bot_doc", { name, file, content }),
  removeBot: (name: string) => rpc<void>("remove_bot", { name }),
  onTrayOpen: (handler: (id: string) => void) =>
    listen<string>("tray://open", (e) => handler(e.payload)),
  markSeen: (id: string) => rpc<void>("mark_seen", { id }),
  /** Resolves to the handle to detach with. */
  attach: (id: string, onData: (data: Uint8Array) => void) => {
    const output = new Channel<ArrayBuffer | number[]>();
    output.onmessage = (data) => onData(new Uint8Array(data));
    return invoke<number>("pty_attach", { id, output });
  },
  detach: (terminal: number) => invoke<void>("pty_detach", { terminal }),
  input: (id: string, data: string) => invoke<void>("pty_input", { id, data }),
  resize: (id: string, cols: number, rows: number) => rpc<void>("pty_resize", { id, cols, rows }),
  diffStats: (id: string) => rpc<FileStat[]>("diff_stats", { id }),
  diffPatch: (id: string) => rpc<string>("diff_patch", { id }),
  ...editorClient(rpc),
  editorImportSources: () => rpc<ImportableEditor[]>("editor_import_sources"),
  editorImportApply: (args: { source_id?: string | null; path?: string | null; set_open_command?: boolean }) =>
    rpc<Settings>("editor_import_apply", {
      source_id: args.source_id ?? null,
      path: args.path ?? null,
      set_open_command: args.set_open_command ?? false,
    }),
  /** `since` is a UTC hour, as `2026-12-14T03`. */
  spendReport: (since: string | null, saving: boolean | null) => rpc<SpendReport>("spend_report", { since, saving }),
  usage: () => rpc<Usage[]>("usage"),
  priceTable: () => rpc<Record<string, Price>>("price_table"),
  aiInfo: (id: string) => rpc<AgentInfo>("ai_info", { id }),
  bots: () => rpc<Bot[]>("list_bots"),
  messages: () => rpc<Message[]>("list_messages"),
  listSecrets: () => rpc<SecretMeta[]>("list_secrets"),
  setSecret: (name: string, value: string, description = "", scopes: string[] = [], replace?: string) =>
    rpc<SecretMeta>("save_scoped_secret", { name, value, description, scopes, replace }),
  deleteSecret: (name: string, id: string) => rpc<void>("delete_scoped_secret", { name, id }),
  detectSecrets: (text: string, project?: string | null) =>
    rpc<SecretFinding[]>("detect_secrets", { text, project: project ?? null }),
  provideSecret: (id: string, name: string, value: string, description = "", notify = false) =>
    rpc<SecretMeta>("provide_secret", { id, name, value, description, notify }),
  listMcp: () => rpc<McpServerDef[]>("list_mcp"),
  saveMcp: (server: McpServerDef) => rpc<McpServerDef>("save_mcp", { server }),
  deleteMcp: (id: string) => rpc<void>("delete_mcp", { id }),
  toggleMcp: (id: string, enabled: boolean) => rpc<McpServerDef>("toggle_mcp", { id, enabled }),
  authMcp: (id: string) => rpc<ProjectTerminal>("auth_mcp", { id }),
  listSkills: (project?: string | null) => rpc<SkillDef[]>("list_skills", { project: project ?? null }),
  saveSkill: (name: string, description: string, content: string, project?: string | null) =>
    rpc<SkillDef>("save_skill", { name, description, content, project: project ?? null }),
  deleteSkill: (id: string, project?: string | null) =>
    rpc<void>("delete_skill", { id, project: project ?? null }),
  toggleSkill: (id: string, scope: string, enabled: boolean) =>
    rpc<void>("toggle_skill", { id, scope, enabled }),
  browserProfiles: () => rpc<{ profiles: string[]; missing: boolean }>("browser_profiles"),
  browserOpen: (id: string, url: string, profile: string, width: number, height: number) => rpc<void>("browser_open", { id, url, profile, width, height }),
  browserFrame: (id: string, after: number) => rpc<BrowserFrame>("browser_frame", { id, after }),
  browserInput: (id: string, events: BrowserInput[]) => rpc<void>("browser_input", { id, events }),
  browserSelection: (id: string) => rpc<string>("browser_selection", { id }),
  browserAct: (id: string, action: "back" | "forward" | "reload" | "stop") => rpc<void>("browser_act", { id, action }),
  browserResize: (id: string, width: number, height: number) => rpc<void>("browser_resize", { id, width, height }),
  browserPick: (id: string, x: number, y: number) => rpc<PreviewElement>("browser_pick", { id, x, y }),
  browserScreenshot: (id: string) => rpc<string>("browser_screenshot", { id }),
  browserRecord: (id: string, on: boolean) => rpc<string | null>("browser_record", { id, on }),
  browserWindow: (profile: string, url: string) => rpc<void>("browser_window", { profile, url }),
  browserForget: (profile: string) => rpc<void>("browser_forget", { profile }),
  previewStart: (url: string) => rpc<PreviewState>("preview_start", { url }),
  previewState: () => rpc<PreviewState>("preview_state"),
  previewReport: (selected?: PreviewElement | null, snapshot?: PreviewSnapshot | null) =>
    rpc<PreviewState>("preview_report", { selected: selected ?? null, snapshot: snapshot ?? null }),
  previewCommand: (command: PreviewCommand) => rpc<PreviewCommand[]>("preview_command", { command }),
  previewPollCommands: () => rpc<PreviewCommand[]>("preview_poll_commands"),
  previewScreenshot: (url: string, width: number, height: number) => rpc<string | null>("preview_screenshot", { url, width, height }),
  reachStatus: () => rpc<{ enabled: boolean; device_name: string; port: number; has_token: boolean; hosts: ReachHost[] }>("reach_status"),
  reachPairToken: () => rpc<{ token: string; fingerprint: string; ssh_tunnel: string }>("reach_pair_token"),
  reachAddHost: (name: string, target: string, ssh: boolean, token?: string | null, port?: number) =>
    rpc<ReachHost>("reach_add_host", { name, target, ssh, token: token ?? null, port: port ?? null }),
  reachRemoveHost: (id: string) => rpc<void>("reach_remove_host", { id }),
  reachTestHost: (id: string) => rpc<{ id: string; ok: boolean; latency_ms: number; detail: string }>("reach_test_host", { id }),
  reachRemoteCall: <T = unknown>(hostId: string, method: string, params: unknown = null) =>
    rpc<T>("reach_remote_call", { host_id: hostId, method, params }),
  /** Between this machine (`null`) and another, or between two others. */
  moveTask: (from: string | null, id: string, to: string | null, project: string) => rpc<Agent>("move_task", { from, id, to, project }),
  reachSnapshots: () => rpc<ReachSnapshot[]>("reach_snapshots"),
  listWorktrees: () => rpc<WorktreeInfo[]>("list_worktrees"),
  pruneWorktree: (project: string, path: string, force?: boolean) => rpc<void>("prune_worktree", { project, path, force: !!force }),
  listCustomAgents: () => rpc<CustomAgentDef[]>("list_custom_agents"),
  saveCustomAgent: (agent: CustomAgentDef) => rpc<CustomAgentDef>("save_custom_agent", { agent }),
  deleteCustomAgent: (id: string) => rpc<void>("delete_custom_agent", { id }),
  onEvent: (handler: (event: HubEvent) => void) =>
    listen<HubEvent>("hub://event", (e) => handler(e.payload)),
  /** The daemon was restarted: everything has to be loaded again. */
  onReset: (handler: () => void) => listen("hub://reset", () => handler()),
  daemonOutdated: () => invoke<boolean>("daemon_outdated"),
  /** Windows only: Git Bash is where project commands and shell agents run. */
  gitBashMissing: () => invoke<boolean>("git_bash_missing"),
  /** The version downloaded and waiting for a restart, if any. */
  updateReady: () => invoke<string | null>("update_ready"),
  installUpdate: () => invoke<void>("install_update"),
  onUpdateReady: (handler: (version: string) => void) => listen<string>("update://ready", (e) => handler(e.payload)),
};
