import { create } from "zustand";
import { setLanguage, t } from "../i18n";
import { api, type Bot, type Catalog, type CustomAgentDef, type ExternalSession, type HubEvent, type ProjectTerminal, type ReachSnapshot, type Settings } from "../lib/ipc";
import { type Comment, type Data, reduce, sameLine, scratch } from "./board";
import { goNext } from "./queueState";
import type { MenuItem } from "../lib/menu";
import { loadDrafts, saveDraft } from "./drafts";
import { type ChatBox, EMPTY_BOX } from "./chat";
import type { PanelTab } from "./panel";
import type { Family } from "./models";
import { agentLeft } from "./orchestration";
import { addToast, describeError, type Toast } from "./toasts";
import { applyTheme } from "./theme";

export type SettingsPage =
  | "agents"
  | "accounts"
  | "tools"
  | "reach"
  | "web"
  | "templates"
  | "saving"
  | "autofix"
  | "workers"
  | "worktrees"
  | "editor"
  | "language"
  | "notifications"
  | "shortcuts"
  | "prices";

export type View = { name: "remote"; host: string; id: string } | { name: "home" } | { name: "board" } | { name: "queue"; id?: string; tab?: Tab } | { name: "agent"; id: string; tab?: Tab } | { name: "bots"; bot?: string } | { name: "office" } | { name: "orchestration"; agent?: string } | { name: "archive" } | { name: "spend" } | { name: "automations" } | { name: "pulls" } | { name: "race"; id: string } | { name: "terminal"; id: string } | { name: "settings"; page?: SettingsPage } | { name: "sessions" } | { name: "session"; session: ExternalSession };
type Tab = PanelTab;
export type Modal = "new" | "palette" | null;

interface AppState extends Data {
  settingsReturn?: View;
  closeSettings: () => void;
  searchTarget?: {agentId:string; message:string};
  sideThread?: string;
  loaded: boolean;
  projects: string[];
  bots: Bot[];
  customAgents: CustomAgentDef[];
  reachSnapshots: ReachSnapshot[];
  /** Target file/line requested by Diff/Chat links to open in the built-in Zed-style editor. */
  editorTarget: { agentId: string; path: string; line?: number; col?: number; stamp: number } | null;
  openInBuiltInEditor: (agentId: string, path: string, line?: number, col?: number) => void;
  clearEditorTarget: () => void;
  /** `quiet`: asked again and again, so a failure isn't announced each time. */
  loadReachSnapshots: (quiet?: boolean) => Promise<void>;
  settings: Settings;
  /** What each CLI listed; absent while it is being asked. */
  catalogs: Partial<Record<string, Catalog>>;
  loadModels: (family: Family, refresh?: boolean, account?: string) => void;
  /** Diff comments not sent yet, by agent. */
  reviews: Record<string, Comment[]>;
  /** Writes, replaces or (with blank text) removes the comment of a line. */
  comment: (id: string, comment: Comment) => void;
  /** Files marked as viewed in each agent's diff, with the patch text seen. */
  viewed: Record<string, Record<string, string>>;
  setViewed: (id: string, files: Record<string, string>) => void;
  /** What is being written and not yet seen in each agent's chat. */
  chats: Record<string, ChatBox>;
  editChat: (id: string, change: (box: ChatBox) => Partial<ChatBox>) => void;
  /** Which agents have an open pull request, as far as the app has seen. */
  prs: Record<string, boolean>;
  notePr: (id: string, open: boolean) => void;
  /** The agent whose pull request is being written from the board. */
  proposing: string | null;
  view: View;
  modal: Modal;
  /** The bot New task opens with to coordinate, when asked from the bot. */
  newTaskBot: string | null;
  /** The pull request New task opens to work on. */
  newTaskPull: { dir: string; number: number; title: string } | null;
  /** The context menu being shown, and where. */
  menu: { x: number; y: number; items: MenuItem[] } | null;
  /** A question to confirm before something that can't be undone. */
  ask: { title: string; hint?: string; action: string; run: () => void } | null;
  /** The task a guest link is being made for. */
  sharing: string | null;
  /** A task about to change machines; `from` is absent when it is here. */
  moving: { id: string; title: string; from: string | null } | null;
  /** The machine New task on another machine opens with. */
  remoteNew: { host: string; prompt?: string; project?: string } | null;
  /** The project being renamed. */
  renaming: string | null;
  filter: string | null;
  toasts: Toast[];
  apply: (event: HubEvent) => void;
  open: (view: View) => void;
  jumpOldest: () => void;
  /** Starts a shell at the project's root and shows it (or keeps the current view when `navigate` is false). */
  openTerminal: (project: string, navigate?: boolean) => Promise<ProjectTerminal | undefined>;
  closeTerminal: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  reloadBots: () => Promise<void>;
  reloadCustomAgents: () => Promise<void>;
  resume: (id: string) => Promise<void>;
  toast: (toast: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
  fail: (error: unknown, title?: string) => void;
}

const DEFAULT_SETTINGS: Settings = {
  language: "auto",
  default_agent: "claude",
  default_custom_agent: null,
  custom_default_model: null,
  claude: { model: null, effort: null },
  codex: { model: null, effort: null },
  opencode: { model: null, effort: null },
  antigravity: { model: null, effort: null },
  notifications: { needs_you: true, done: false },
  shortcuts: {},
  worktrees_dir: null,
  editor: {
    open_command: null,
    server_path: null,
    font_family: null,
    font_size: 13,
    tab_size: 2,
    insert_spaces: true,
    word_wrap: false,
    relative_line_numbers: false,
    format_on_save: false,
    vim_mode: false,
    imported_from: null,
  },
  cheap_explore: true,
  project_names: {},
  templates: [],
  prices: {},
  auto_fix: { enabled: false, minutes: 3 },
  workers: { waiting_minutes: 10, quiet_minutes: 30, claude: { model: "sonnet", effort: null }, codex: { model: null, effort: "medium" } },
  saving: { enabled: false, claude: { model: "haiku", effort: "low" }, codex: { model: "gpt-6-luna", effort: "low" }, opencode: { model: null, effort: null }, antigravity: { model: null, effort: "low" }, max_thread_messages: 10, max_live_agents: 4, brief: true },
  accounts: [],
  providers: {},
  reach: { enabled: false, device_name: "local-machine", port: 4180, token_hash: null, hosts: [] },
  web: { enabled: false, network: false, port: 4181, address: "" },
};

/** The screen of a terminal that is gone switches to another open terminal or the board. */
const standing = (view: View, terminals: ProjectTerminal[]): View =>
  view.name === "terminal" && !terminals.some((t) => t.id === view.id)
    ? terminals[0] ? { name: "terminal", id: terminals[0].id } : { name: "board" }
    : view;

let nextToast = 1;
const asking = new Map<string, symbol>();
export const catalogKey = (family: Family, account?: string) => account ? `${family}:${account}` : family;

export const useApp = create<AppState>((set, get) => ({
  agents: {},
  messages: [],
  usage: [],
  terminals: [],
  sessions: [],
  customAgents: [],
  reachSnapshots: [],
  editorTarget: null,
  openInBuiltInEditor: (agentId, path, line, col) =>
    set({
      view: { name: "agent", id: agentId },
      editorTarget: { agentId, path, line, col, stamp: Date.now() },
    }),
  clearEditorTarget: () => set({ editorTarget: null }),
  loadReachSnapshots: async (quiet) => {
    try { set({ reachSnapshots: await api.reachSnapshots() }); } catch (e) { if (!quiet) get().fail(e); }
  },
  loaded: false,
  projects: [],
  bots: [],
  settings: DEFAULT_SETTINGS,
  catalogs: {},
  loadModels: (family, refresh = false, account) => {
    const key = catalogKey(family, account);
    if (!refresh && (asking.has(key) || get().catalogs[key]?.source === "cli")) return;
    const token = Symbol(key);
    asking.set(key, token);
    const put = (catalog: Catalog | undefined) => {
      if (asking.get(key) === token) set((s) => ({ catalogs: { ...s.catalogs, [key]: catalog } }));
    };
    if (refresh) put(undefined);
    api.models(family, refresh, account)
      .catch((e): Catalog => ({ models: [], default_efforts: [], source: "missing", problem: String(e) }))
      .then(put)
      .finally(() => { if (asking.get(key) === token) asking.delete(key); });
  },
  reviews: {},
  comment: (id, comment) =>
    set((s) => {
      const others = (s.reviews[id] ?? []).filter((c) => !sameLine(c, comment));
      return { reviews: { ...s.reviews, [id]: comment.text.trim() ? [...others, comment] : others } };
    }),
  viewed: {},
  setViewed: (id, files) => set((s) => ({ viewed: { ...s.viewed, [id]: files } })),
  chats: loadDrafts(),
  editChat: (id, change) =>
    set((s) => {
      const box = s.chats[id] ?? EMPTY_BOX;
      const next = { ...box, ...change(box) };
      saveDraft(id, next);
      return { chats: { ...s.chats, [id]: next } };
    }),
  prs: {},
  notePr: (id, open) => set((s) => (s.prs[id] === open ? s : { prs: { ...s.prs, [id]: open } })),
  proposing: null,
  view: { name: "board" },
  modal: null,
  newTaskBot: null,
  newTaskPull: null,
  menu: null,
  ask: null,
  sharing: null,
  moving: null,
  remoteNew: null,
  renaming: null,
  filter: null,
  toasts: [],
  apply: (event) => {
    if (event.type === "chat_changed") {
      window.dispatchEvent(new CustomEvent("orpheus-chat", { detail: event.id }));
      return;
    }
    set((s) => {
      if (event.type === "settings") {
        const { providers, accounts } = event.settings;
        const changed = JSON.stringify([providers, accounts]) !== JSON.stringify([s.settings.providers, s.settings.accounts]);
        if (changed) asking.clear();
        return { settings: event.settings, catalogs: changed ? {} : s.catalogs };
      }
      const data = reduce(s, event);
      return { ...data, view: standing(s.view, data.terminals) };
    });
  },
  closeSettings: () => {
    const { settingsReturn, agents, terminals, open } = get();
    const previous = settingsReturn ?? { name: "board" };
    open(previous.name === "agent" && !agents[previous.id] ? { name: "board" } : standing(previous, terminals));
  },
  open: (view) => {
    if (view.name === "settings") {
      const current = get().view;
      set({ settingsReturn: current.name === "settings" ? get().settingsReturn : current,
        view, modal: null, menu: null, proposing: null });
      return;
    }
    // Leaving a finished agent counts as "seen".
    const left = agentLeft(get().view, view);
    if (left) void api.markSeen(left);
    set({ view, settingsReturn: undefined, modal: null, menu: null, proposing: null });
  },
  jumpOldest: () => {
    // Pressed again in the queue, it goes to the next item.
    if (get().view.name === "queue") goNext();
    else get().open({ name: "queue" });
  },
  openTerminal: (project, navigate = true) =>
    api
      .openTerminal(project)
      .then((terminal) => {
        // The answer may come before the event.
        get().apply({ type: "terminal_opened", terminal });
        if (navigate) get().open({ name: "terminal", id: terminal.id });
        return terminal;
      })
      .catch((e) => {
        get().fail(e, t().terminal.openFailed);
        return undefined;
      }),
  closeTerminal: (id) => api.closeTerminal(id).catch((e) => get().fail(e, t().terminal.closeFailed)),
  refresh: async () => {
    const [agents, messages, projects, bots, settings, usage, terminals, sessions, customAgents] = await Promise.all([
      api.agents(),
      api.messages(),
      api.projects(),
      api.bots(),
      api.settings(),
      // A daemon from before the update doesn't know these methods.
      api.usage().catch(() => []),
      api.terminals().catch(() => []),
      api.sessions().catch(() => []),
      api.listCustomAgents().catch(() => []),
      api.scratch().then((path) => void (scratch.path = path)).catch(() => {}),
    ]);
    set((s) => ({
      agents: Object.fromEntries(agents.map((a) => [a.id, a])),
      messages,
      projects,
      bots,
      customAgents,
      settings,
      usage,
      terminals,
      sessions,
      view: standing(s.view, terminals),
      loaded: true,
    }));
  },
  reloadBots: async () => set({ bots: await api.bots() }),
  reloadCustomAgents: async () => set({ customAgents: await api.listCustomAgents().catch(() => []) }),
  resume: (id) =>
    api
      .resume(id)
      .then((agent) => get().apply({ type: "agent", agent }))
      .catch((e) => get().fail(e, t().app.resumeFailed)),
  toast: (toast) => {
    const id = nextToast++;
    set((s) => ({ toasts: addToast(s.toasts, toast, id) }));
    if (!toast.error) setTimeout(() => get().dismiss(id), 6000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  fail: (error, title = t().app.wentWrong) => get().toast({ text: title, detail: describeError(error), error: true }),
}));

// Subscribed before any component, so what they render already reads the new language.
useApp.subscribe((s, before) => {
  if (s.settings.language !== before.settings.language) setLanguage(s.settings.language);
  if (s.settings.theme !== before.settings.theme) applyTheme(s.settings.theme);
});
