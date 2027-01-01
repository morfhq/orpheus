import { create } from "zustand";
import { ask } from "@tauri-apps/plugin-dialog";
import { tabKeys } from "./tabKeys";
import { useT } from "../i18n/useT";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  GitBranch,
  Info,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Agent, api, type editorClient, type EditorFile, type LintDiagnostic } from "../lib/ipc";
import { useApp } from "../store/app";
import { baseName } from "../store/board";
import { buildTree, fileBadge, fuzzyFilter, type TreeNode } from "../editor/lint";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";
import { EditorIcon } from "./EditorIcon";

interface TabBuffer {
  id: symbol;
  version: number;
  saving?: boolean;
  queued?: boolean;
  revision: string;
  path: string;
  content: string;
  savedContent: string;
  binary: boolean;
  size: number;
  loading: boolean;
  error: string | null;
  serverDiagnostics: LintDiagnostic[];
  instantDiagnostics: LintDiagnostic[];
  lintTool: string | null;
}

function createBuffers() {
  return create<{ tabs: TabBuffer[]; activePath: string | null }>(() => ({ tabs: [], activePath: null }));
}

// A task can unmount while formatting, writing or waiting for the user to return.
const buffers = new Map<string, ReturnType<typeof createBuffers>>();
function taskBuffers(id: string) {
  let store = buffers.get(id);
  if (!store) buffers.set(id, store = createBuffers());
  return store;
}

interface Props {
  client?: ReturnType<typeof editorClient>;
  taskKey?: string;
  agent: Agent;
  active: boolean;
  onSwitchToCodeServer?: () => void;
  hasCodeServer?: boolean;
}

export function ZedEditor({ agent, active, client = api, taskKey = agent.id, onSwitchToCodeServer, hasCodeServer }: Props) {
  const { fail } = useApp.getState();
  const editorPrefs = useApp((s) => s.settings.editor);
  const editorTarget = useApp((s) => s.editorTarget);
  const clearEditorTarget = useApp((s) => s.clearEditorTarget);
  const tabSize = editorPrefs.tab_size ?? 2;
  const insertSpaces = editorPrefs.insert_spaces ?? true;
  const editorRef = useRef<CodeEditorHandle>(null);

  const t = useT();
  const [allowed, setAllowed] = useState(false);
  const toolsAllowed = useRef(false);
  const lintRequests = useRef(new Map<symbol, symbol>());
  const [files, setFiles] = useState<EditorFile[]>([]);
  const [branch, setBranch] = useState<string | null>(agent.branch);
  const [truncated, setTruncated] = useState(false);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeFilter, setTreeFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const store = taskBuffers(taskKey);
  const { tabs, activePath } = store();
  useEffect(() => {
    buffers.set(taskKey, store);
    return () => {
      const tabs = store.getState().tabs;
      if (!tabs.some((tab) => tab.saving || tab.content !== tab.savedContent)) buffers.delete(taskKey);
    };
  }, [store, taskKey]);
  const setTabs = useCallback((update: (tabs: TabBuffer[]) => TabBuffer[]) =>
    store.setState((state) => ({ tabs: update(state.tabs) })), [store]);
  const setActivePath = useCallback((activePath: string | null) => store.setState({ activePath }), [store]);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [language, setLanguage] = useState("Plain Text");
  const [lintBusy, setLintBusy] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);

  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickIdx, setQuickIdx] = useState(0);
  const quickList = useId();
  const quickRow = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  const quickReturn = useRef<HTMLElement | null>(null);
  const focusSelectedTab = useRef(false);

  const activeTab = useMemo(() => tabs.find((t) => t.path === activePath) ?? null, [tabs, activePath]);

  const saving = !!activeTab?.saving;
  const combinedDiagnostics = useMemo(() => {
    if (!activeTab) return [];
    const merged = [...activeTab.instantDiagnostics, ...activeTab.serverDiagnostics];
    merged.sort((a, b) => a.line - b.line || a.col - b.col);
    return merged;
  }, [activeTab]);

  const counts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const d of combinedDiagnostics) {
      if (d.severity === "error") errors++;
      else if (d.severity === "warning") warnings++;
    }
    return { errors, warnings };
  }, [combinedDiagnostics]);

  const runLint = useCallback(
    async (filePath: string) => {
      const tab = store.getState().tabs.find((t) => t.path === filePath);
      if (!toolsAllowed.current || !tab || tab.binary || tab.loading || tab.error) return;
      const request = Symbol();
      const requests = lintRequests.current;
      requests.set(tab.id, request);
      setLintBusy(true);
      try {
        const report = await client.editorLint(agent.id, filePath);
        if (!toolsAllowed.current || requests.get(tab.id) !== request) return;
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id && t.version === tab.version ? { ...t, serverDiagnostics: report.diagnostics, lintTool: report.tool } : t,
          ),
        );
      } catch {
        // Silent fallback: instant linter diagnostics remain active.
      } finally {
        if (requests.get(tab.id) === request) requests.delete(tab.id);
        setLintBusy(requests.size > 0);
      }
    },
    [client, agent.id, store, setTabs],
  );

  const loadTree = useCallback(async () => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      const res = await client.editorTree(agent.id);
      toolsAllowed.current = res.tools_allowed === true;
      setAllowed(toolsAllowed.current);
      setFiles(res.files);
      setBranch(res.branch ?? agent.branch);
      setTruncated(res.truncated);
      // Auto-expand top-level folders or directories containing changed files.
      const autoExpand: Record<string, boolean> = {};
      for (const f of res.files) {
        const parts = f.path.split("/");
        if (parts.length > 1 && (f.status || parts.length <= 2)) {
          autoExpand[parts[0]!] = true;
        }
      }
      setExpandedDirs((prev) => ({ ...autoExpand, ...prev }));
      return res.files;
    } catch (e) {
      setTreeError(e instanceof Error ? e.message : String(e));
      return [] as EditorFile[];
    } finally {
      setTreeLoading(false);
    }
  }, [client, agent.id, agent.branch]);

  const openFile = useCallback(
    async (filePath: string) => {
      // Expand parent directories so the active file stays visible in the tree.
      const parts = filePath.split("/");
      if (parts.length > 1) {
        const parents: Record<string, boolean> = {};
        let acc = "";
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i]!;
          parents[acc] = true;
        }
        setExpandedDirs((prev) => ({ ...prev, ...parents }));
      }

      setActivePath(filePath);
      const existing = store.getState().tabs.find((t) => t.path === filePath);
      if (existing && !existing.error) {
        void runLint(filePath);
        return;
      }

      const id = Symbol(filePath);
      setTabs((prev) => {
        const without = prev.filter((t) => t.path !== filePath);
        return [
          ...without,
          {
            id, version: 0, path: filePath,
            revision: "",
            content: "",
            savedContent: "",
            binary: false,
            size: 0,
            loading: true,
            error: null,
            serverDiagnostics: [],
            instantDiagnostics: [],
            lintTool: null,
          },
        ];
      });

      try {
        const data = await client.editorRead(agent.id, filePath);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === id
              ? {
                  ...t,
                  revision: data.revision,
                  content: data.content,
                  savedContent: data.content,
                  binary: data.binary,
                  size: data.size,
                  loading: false,
                }
              : t,
          ),
        );
        if (!data.binary) void runLint(filePath);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setTabs((prev) =>
          prev.map((t) => (t.id === id ? { ...t, loading: false, error: msg } : t)),
        );
      }
    },
    [client, agent.id, runLint, store, setTabs, setActivePath],
  );

  // Initial workspace tree load + auto-open first modified file if any.
  useEffect(() => {
    let cancelled = false;
    void loadTree().then((loaded) => {
      if (cancelled || useApp.getState().editorTarget?.agentId === taskKey || store.getState().activePath || loaded.length === 0) return;
      const changed = loaded.find((f) => f.status === "M" || f.status === "A" || f.status === "?");
      const readme = loaded.find((f) => /^readme\.md$/i.test(f.path));
      const initial = changed ?? readme;
      if (initial) void openFile(initial.path);
    });
    return () => {
      cancelled = true;
    };
  }, [taskKey]);

  const reloadActive = async () => {
    const tab = activeTab;
    if (!tab || tab.loading || tab.saving) return;
    if (tab.content !== tab.savedContent && !await ask(t.common.discardEdits + "\n" + tab.path, { kind: "warning" })) return;
    try {
      // Keep the original buffer until we have read its replacement successfully.
      const data = await client.editorRead(agent.id, tab.path);
      const current = store.getState().tabs.find((t) => t.id === tab.id);
      if (!current || current.saving || current.version !== tab.version || current.path !== tab.path) return;
      setTabs((tabs) => tabs.map((t) => t.id === tab.id ? {
        ...t, id: Symbol(tab.path), version: 0, content: data.content, savedContent: data.content,
        revision: data.revision, binary: data.binary, size: data.size, error: null,
        serverDiagnostics: [], instantDiagnostics: [], lintTool: null,
      } : t));
      void runLint(tab.path);
    } catch (e) {
      fail(e);
    }
  };

  const formatActive = useCallback(async () => {
    if (!toolsAllowed.current || !activeTab || activeTab.binary || activeTab.loading || activeTab.error || !activeTab.revision) return;
    try {
      const res = await client.editorFormat(agent.id, activeTab.path, activeTab.content);
      if (res.formatted) {
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id && t.version === activeTab.version && !t.saving ? { ...t, content: res.content, version: t.version + 1 } : t)),
        );
      }
      return res.content;
    } catch {
      return activeTab.content;
    }
  }, [activeTab, agent.id, client]);

  const saveActive = async () => {
    const id = activeTab?.id;
    const current = () => store.getState().tabs.find((tab) => tab.id === id);
    const update = (fn: (tab: TabBuffer) => TabBuffer) =>
      setTabs((tabs) => tabs.map((tab) => tab.id === id ? fn(tab) : tab));
    if (current()?.saving) {
      update((tab) => ({ ...tab, queued: true }));
      return;
    }
    try {
      do {
        const tab = current();
        if (!tab || tab.binary || tab.error || tab.loading || !tab.revision || tab.content === tab.savedContent) break;
        update((t) => ({ ...t, saving: true, queued: false }));
        let text = tab.content;
        if (toolsAllowed.current && editorPrefs.format_on_save) {
          const res = await client.editorFormat(agent.id, tab.path, text).catch(() => null);
          if (res?.formatted) text = res.content;
        }
        const { revision } = await client.editorWrite(agent.id, tab.path, text, tab.revision);
        update((t) => ({ ...t, revision, savedContent: text,
          content: t.version === tab.version ? text : t.content, version: t.version + 1 }));
        void loadTree();
        void runLint(tab.path);
      } while (current()?.queued);
    } catch (e) {
      fail(e, t.fileEditor.saveFailed);
    } finally {
      update((tab) => ({ ...tab, saving: false, queued: false }));
    }
  };

  const closeTab = async (path: string, confirmed = false) => {
    const tab = store.getState().tabs.find((t) => t.path === path);
    if (!tab || tab.saving) return;
    if (!confirmed && tab.content !== tab.savedContent && !await ask(t.common.discardEdits + "\n" + path, { kind: "warning" })) return;
    const state = store.getState();
    const idx = state.tabs.findIndex((t) => t.id === tab.id && !t.saving && t.version === tab.version);
    if (idx < 0) return;
    const next = state.tabs.filter((t) => t.id !== tab.id);
    store.setState({ tabs: next, activePath: state.activePath === path
      ? next[Math.min(idx, next.length - 1)]?.path ?? null : state.activePath });
  };

  // Jump to file:line requested from Diff/Chat links.
  useEffect(() => {
    if (!editorTarget || editorTarget.agentId !== taskKey) return;
    if (!active) return;
    const { path, line, col } = editorTarget;
    if (activePath !== path) {
      void openFile(path);
      return;
    }
    if (activeTab?.loading || !activeTab) return;
    if (line && !activeTab.error && !activeTab.binary) editorRef.current?.goTo(line, col ?? 1);
    clearEditorTarget();
  }, [editorTarget, active, activePath, activeTab, taskKey, clearEditorTarget, openFile]);

  const submitNewFile = async () => {
    const clean = newFileName.trim().replace(/^\/+/, "");
    if (!clean) return setCreatingFile(false);
    try {
      if (store.getState().tabs.some((tab) => tab.path === clean)) throw new Error(t.common.fileBusy);
      await client.editorCreate(agent.id, clean, false);
      setCreatingFile(false);
      setNewFileName("");
      await loadTree();
      await openFile(clean);
    } catch (e) {
      fail(e, t.fileEditor.createFailed);
    }
  };

  const submitRename = async (fromPath: string) => {
    const clean = renameValue.trim().replace(/^\/+/, "");
    setRenamingPath(null);
    if (!clean || clean === fromPath) return;
    try {
      if (store.getState().tabs.some((tab) => tab.path === clean || (tab.path === fromPath && (tab.saving || tab.loading)))) {
        throw new Error(t.common.fileBusy);
      }
      await client.editorRename(agent.id, fromPath, clean);
      const state = store.getState();
      if (state.tabs.some((tab) => tab.path === clean && tab.content !== tab.savedContent)) {
        // A second tab was edited while the filesystem operation was in flight.
        // Keep both drafts at their original paths for recovery.
        await loadTree();
        throw new Error(t.common.fileBusy);
      }
      if (state.tabs.some((tab) => tab.path === fromPath)) {
        store.setState({
          tabs: state.tabs.filter((t) => t.path !== clean).map((t) => t.path === fromPath ? { ...t, path: clean } : t),
          activePath: state.activePath === fromPath ? clean : state.activePath,
        });
      }
      await loadTree();
    } catch (e) {
      fail(e, t.fileEditor.renameFailed);
    }
  };

  const deleteFile = async (targetPath: string) => {
    try {
      const tab = tabs.find((tab) => tab.path === targetPath);
      if (tab?.saving) return;
      const warning = tab && tab.content !== tab.savedContent ? t.common.discardEdits : "";
      if (!await ask([t.common.deleteFile, targetPath, warning].join("\n"), { kind: "warning" })) return;
      if (store.getState().tabs.find((item) => item.path === targetPath) !== tab) return;
      await client.editorDelete(agent.id, targetPath);
      const current = store.getState().tabs.find((item) => item.path === targetPath);
      if (tab && current?.id === tab.id && current.version === tab.version) await closeTab(targetPath, true);
      await loadTree();
    } catch (e) {
      fail(e, t.fileEditor.deleteFailed);
    }
  };

  const visibleFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, treeFilter]);

  const treeNodes = useMemo(() => buildTree(visibleFiles), [visibleFiles]);
  const quickResults = useMemo(() => fuzzyFilter(files, quickQuery, 40), [files, quickQuery]);

  const quickIndex = Math.min(quickIdx, quickResults.length - 1);
  useLayoutEffect(() => {
    if (quickOpen) quickRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [quickOpen, quickIndex, quickQuery]);
  useLayoutEffect(() => {
    if (!active || quickOpen) return;
    selectedTab.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (focusSelectedTab.current) {
      focusSelectedTab.current = false;
      selectedTab.current?.focus();
    }
  }, [active, activePath, quickOpen]);

  const openQuick = () => {
    if (!quickOpen) quickReturn.current = document.activeElement as HTMLElement | null;
    setQuickOpen(true);
    setQuickQuery("");
    setQuickIdx(0);
  };
  const dismissQuick = () => {
    setQuickOpen(false);
    quickReturn.current?.focus();
  };
  const pickQuick = (path: string) => {
    focusSelectedTab.current = true;
    setQuickOpen(false);
    void openFile(path);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "p") {
      e.preventDefault();
      openQuick();
    } else if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      void saveActive();
    } else if (mod && e.key.toLowerCase() === "b") {
      e.preventDefault();
      setTreeOpen((v) => !v);
    }
  };

  const dirtyCount = tabs.filter((t) => t.content !== t.savedContent).length;
  const breadcrumbs = activeTab ? activeTab.path.split("/") : [];

  return (
    <div
      className="zed-shell"
      style={{ display: active ? "flex" : "none" }}
      inert={!active}
      onKeyDownCapture={handleKeyDown}
    >
      <div className="zed-main">
        {treeOpen && (
          <aside className="zed-tree" aria-label={t.fileEditor.files}>
            <div className="zed-tree-head">
              <span className="ell u-bold">{baseName(agent.cwd)}</span>
              {branch && (
                <span className="zed-branch ell" title={branch}>
                  <GitBranch size={11} />
                  <span className="ell">{branch}</span>
                </span>
              )}
              <button
                type="button"
                className="zed-icon-btn"
                title={t.fileEditor.create}
                onClick={() => {
                  setCreatingFile((v) => !v);
                  setNewFileName("");
                }}
              >
                <Plus size={12} />
              </button>
              <button
                type="button"
                className="zed-icon-btn"
                title={t.fileEditor.refresh}
                onClick={() => void loadTree()}
              >
                <RefreshCw size={12} className={treeLoading ? "spin" : undefined} />
              </button>
            </div>
            <button type="button" className="btn sm ghost" onClick={async () => {
              try {
                if (!allowed && !await ask(t.common.toolWarning + "\n\n" + agent.cwd, { kind: "warning" })) return;
                await client.editorAllowTools(agent.id, !allowed);
                toolsAllowed.current = !allowed;
                setAllowed(!allowed);
                if (!allowed && activeTab) void runLint(activeTab.path);
              } catch (e) { fail(e); }
            }}>{allowed ? t.common.disableTools : t.common.allowTools}</button>
            {creatingFile && (
              <div className="zed-tree-search">
                <input
                  autoFocus
                  type="text"
                  aria-label={t.fileEditor.create} placeholder="src/file.ts"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitNewFile();
                    else if (e.key === "Escape") setCreatingFile(false);
                  }}
                />
              </div>
            )}
            <div className="zed-tree-search">
              <Search size={12} />
              <input
                type="text"
                placeholder={t.fileEditor.filter}
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                aria-label={t.fileEditor.filterLabel}
              />
              {treeFilter && (
                <button type="button" className="zed-icon-btn" onClick={() => setTreeFilter("")} aria-label={t.fileEditor.clear}>
                  <X size={11} />
                </button>
              )}
            </div>
            <div className="zed-tree-list">
              {treeError && <p className="zed-tree-empty">{treeError}</p>}
              {!treeError && !treeLoading && treeNodes.length === 0 && (
                <p className="zed-tree-empty">{t.fileEditor.empty}</p>
              )}
              {treeNodes.map((node) => (
                <TreeBranch
                  key={node.path}
                  node={node}
                  depth={0}
                  expanded={expandedDirs}
                  forceExpand={Boolean(treeFilter.trim())}
                  activePath={activePath}
                  renamingPath={renamingPath}
                  renameValue={renameValue}
                  onRenameChange={setRenameValue}
                  onRenameCommit={(p) => void submitRename(p)}
                  onRenameCancel={() => setRenamingPath(null)}
                  onStartRename={(p) => {
                    setRenamingPath(p);
                    setRenameValue(p);
                  }}
                  onDelete={(p) => void deleteFile(p)}
                  onToggle={(dirPath) =>
                    setExpandedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }))
                  }
                  onSelect={(filePath) => void openFile(filePath)}
                />
              ))}
              {truncated && <p className="zed-tree-note">{t.fileEditor.limit}</p>}
            </div>
          </aside>
        )}

        <div className="zed-workspace">
          {/* Tab Strip */}
          <div className="zed-tabbar">
            <div className="zed-tabs" role="tablist" aria-label={t.tabLabels.files} onKeyDown={tabKeys}>
              {tabs.map((tab) => {
                const badge = fileBadge(tab.path);
                const isSelected = tab.path === activePath;
                const isDirty = tab.content !== tab.savedContent;
                const name = tab.path.split("/").pop() ?? tab.path;
                return (
                  <div key={tab.path} className={`zed-tab ${isSelected ? "on" : ""}`} title={tab.path}>
                    <button
                      type="button"
                      role="tab"
                      ref={isSelected ? selectedTab : null}
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => setActivePath(tab.path)}
                    >
                      <span className="zed-lang-tag" aria-hidden style={{ color: badge.color }}>{badge.tag}</span>
                      <span className="ell">{name}</span>
                      {isDirty && <span className="zed-dirty-dot" title={t.tabLabels.unsaved} />}
                    </button>
                    <button
                      type="button"
                      className="zed-tab-close"
                      disabled={tab.saving}
                      aria-label={`${t.common.close} ${name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.path);
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="zed-actions">
              <button
                type="button"
                className="btn sm ghost"
                title={t.fileEditor.open}
                onClick={openQuick}
              >
                <Search size={13} />
                <span className="kbd">Ctrl+P</span>
              </button>
              {activeTab && <button className="btn sm ghost" disabled={saving || activeTab.loading}
                onClick={() => void reloadActive()}>{t.common.reloadDisk}</button>}
              {activeTab && activeTab.content !== activeTab.savedContent && (
                <button
                  type="button"
                  className="btn sm white"
                  disabled={saving}
                  onClick={() => void saveActive()}
                  title={t.fileEditor.save}
                >
                  <Save size={13} />
                  {saving ? t.settings.savingChange : t.common.save}
                </button>
              )}
              {activeTab && !activeTab.binary && (
                <>
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => void formatActive()}
                    disabled={saving || !allowed || !!activeTab.error || activeTab.loading}
                    title={t.fileEditor.formatBuffer}
                  >
                    <Wand2 size={12} />
                    {t.fileEditor.format}
                  </button>
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => void runLint(activeTab.path)}
                    disabled={lintBusy || !allowed || !!activeTab.error || activeTab.loading}
                    title={t.fileEditor.lint}
                  >
                    <RefreshCw size={12} className={lintBusy ? "spin" : undefined} />
                    {t.fileEditor.lintLabel}
                  </button>
                </>
              )}
              {hasCodeServer && onSwitchToCodeServer && (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={onSwitchToCodeServer}
                  title={t.fileEditor.switch}
                >
                  <EditorIcon id="code" size={13} />
                  VS Code
                </button>
              )}
            </div>
          </div>

          {/* Breadcrumb + Diagnostics Summary */}
          {activeTab && (
            <div className="zed-crumbs">
              <div className="zed-crumb-path ell">
                {breadcrumbs.map((part, i) => (
                  <span key={`${part}-${i}`} className="zed-crumb-seg">
                    {i > 0 && <ChevronRight size={11} style={{ color: "var(--dim)" }} />}
                    <span className={i === breadcrumbs.length - 1 ? "zed-crumb-file" : undefined}>{part}</span>
                  </span>
                ))}
              </div>
              <button
                type="button"
                className={`zed-diag-pill ${counts.errors > 0 ? "bad" : counts.warnings > 0 ? "warn" : "ok"}`}
                onClick={() => setProblemsOpen((v) => !v)}
                title={t.fileEditor.problemsToggle}
              >
                <AlertCircle size={12} />
                <span>{counts.errors}</span>
                <AlertTriangle size={12} />
                <span>{counts.warnings}</span>
              </button>
            </div>
          )}

          {/* CodeMirror Surface or Empty Welcome */}
          <div className="zed-canvas">
            {!activeTab ? (
              <div className="zed-empty">
                <div className="zed-empty-card">
                  <div className="row u-gap8" style={{ justifyContent: "center" }}>
                    <EditorIcon id="zed" size={20} />
                    <h2 style={{ fontSize: 17, fontWeight: 600 }}>{t.fileEditor.workspace}</h2>
                  </div>
                  <p className="meta" style={{ fontSize: 13 }}>
                    {t.fileEditor.hint}
                  </p>
                  <div className="zed-shortcuts">
                    <button
                      type="button"
                      className="btn white sm"
                      onClick={openQuick}
                    >
                      <Search size={13} />
                      {t.fileEditor.quick}
                      <span className="kbd">Ctrl+P</span>
                    </button>
                    <button type="button" className="btn sm" onClick={() => setTreeOpen(true)}>
                      <PanelLeft size={13} />
                      {t.fileEditor.explorer}
                      <span className="kbd">Ctrl+B</span>
                    </button>
                  </div>
                  {files.some((f) => f.status) && (
                    <div className="zed-recent-changed">
                      <span className="zed-section-label">{t.fileEditor.modified}</span>
                      {files
                        .filter((f) => f.status)
                        .slice(0, 6)
                        .map((f) => {
                          const b = fileBadge(f.path);
                          return (
                            <button
                              key={f.path}
                              type="button"
                              className="zed-quick-row"
                              onClick={() => void openFile(f.path)}
                            >
                              <span className="zed-lang-tag" style={{ color: b.color }}>{b.tag}</span>
                              <span className="ell u-fill" style={{ textAlign: "left" }}>{f.path}</span>
                              <span className={`zed-git-flag s-${f.status === "?" ? "U" : f.status}`}>{f.status}</span>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            ) : activeTab.loading ? (
              <div className="zed-empty">
                <span className="meta">{t.fileEditor.loading} {activeTab.path}…</span>
              </div>
            ) : activeTab.error ? (
              <div className="zed-empty">
                <span className="meta" style={{ color: "#ef4444" }}>{activeTab.error}</span>
              </div>
            ) : activeTab.binary ? (
              <div className="zed-empty">
                <div className="zed-empty-card">
                  <p className="u-bold">{t.fileEditor.binary} ({Math.round(activeTab.size / 1024)} KB)</p>
                  <p className="meta">{t.fileEditor.binaryHint}</p>
                </div>
              </div>
            ) : (
              <CodeEditor
                key={activeTab.path}
                ref={editorRef}
                path={activeTab.path}
                value={activeTab.content}
                diagnostics={combinedDiagnostics}
                onChange={(next) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === activeTab.id && t.content !== next ? { ...t, content: next, version: t.version + 1 } : t)),
                  )
                }
                onInstantDiagnostics={(inst) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.path === activeTab.path ? { ...t, instantDiagnostics: inst } : t)),
                  )
                }
                onCursor={setCursor}
                onLanguage={setLanguage}
                onSave={() => void saveActive()}
                onQuickOpen={openQuick}
              />
            )}
          </div>

          {/* Problems Drawer */}
          {problemsOpen && activeTab && (
            <div className="zed-problems">
              <div className="zed-problems-head">
                <span className="u-bold" style={{ fontSize: 12 }}>
                  {t.fileEditor.problems} · {combinedDiagnostics.length}
                </span>
                {activeTab.lintTool && (
                  <span className="meta mono" style={{ fontSize: 11 }}>
                    via {activeTab.lintTool}
                  </span>
                )}
                <button
                  type="button"
                  className="zed-icon-btn"
                  style={{ marginLeft: "auto" }}
                  onClick={() => setProblemsOpen(false)}
                  aria-label={t.fileEditor.problemsClose}
                >
                  <X size={12} />
                </button>
              </div>
              <div className="zed-problems-list">
                {combinedDiagnostics.length === 0 ? (
                  <p className="meta" style={{ padding: "8px 12px", fontSize: 12 }}>
                    {t.fileEditor.diagnostics} {activeTab.path}
                  </p>
                ) : (
                  combinedDiagnostics.map((d, i) => (
                    <button
                      key={`${d.line}-${d.col}-${i}`}
                      type="button"
                      className="zed-problem-row"
                      onClick={() => editorRef.current?.goTo(d.line, d.col)}
                    >
                      {d.severity === "error" ? (
                        <AlertCircle size={13} style={{ color: "#ef4444", flex: "none" }} />
                      ) : d.severity === "warning" ? (
                        <AlertTriangle size={13} style={{ color: "#f59e0b", flex: "none" }} />
                      ) : (
                        <Info size={13} style={{ color: "#60a5fa", flex: "none" }} />
                      )}
                      <span className="ell u-fill" style={{ textAlign: "left" }}>{d.message}</span>
                      <span className="meta mono">{d.code ? `${d.source}:${d.code}` : d.source}</span>
                      <span className="meta mono">{t.fileEditor.line} {d.line}:{d.col}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Zed Status Bar */}
          <footer className="zed-status">
            <button
              type="button"
              className="zed-status-btn"
              onClick={() => setTreeOpen((v) => !v)}
              title={t.fileEditor.explorerToggle}
            >
              <PanelLeft size={12} />
              <span>{t.fileEditor.explorer}</span>
            </button>
            {branch && (
              <span className="zed-status-item">
                <GitBranch size={11} />
                <span>{branch}</span>
              </span>
            )}
            <button
              type="button"
              className="zed-status-btn"
              onClick={() => setProblemsOpen((v) => !v)}
              title={t.fileEditor.problemsToggle}
            >
              <AlertCircle size={11} style={counts.errors ? { color: "#ef4444" } : undefined} />
              <span>{counts.errors}</span>
              <AlertTriangle size={11} style={counts.warnings ? { color: "#f59e0b" } : undefined} />
              <span>{counts.warnings}</span>
            </button>
            {dirtyCount > 0 && (
              <span className="zed-status-item" style={{ color: "#e5c07b" }}>
                {dirtyCount} {t.fileEditor.dirty}
              </span>
            )}
            <span className="u-fill" />
            {activeTab && (
              <>
                {editorPrefs.vim_mode && (
                  <span className="kbd" style={{ fontSize: 10, padding: "1px 5px" }}>VIM</span>
                )}
                <span className="zed-status-item">
                  <Sparkles size={11} />
                  <span>{lintBusy ? t.fileEditor.linting : activeTab.lintTool ? activeTab.lintTool : t.fileEditor.syntax}</span>
                </span>
                <span className="zed-status-item mono">{t.fileEditor.line} {cursor.line}, Col {cursor.col}</span>
                <span className="zed-status-item">{insertSpaces ? t.fileEditor.spaces : t.fileEditor.tabs}: {tabSize}</span>
                <span className="zed-status-item">UTF-8</span>
                <span className="zed-status-item u-bold">{language}</span>
              </>
            )}
          </footer>
        </div>
      </div>

      {/* Ctrl+P Quick Open Palette */}
      {quickOpen && (
        <div className="zed-quick-backdrop" onClick={dismissQuick}>
          <div className="zed-quick" onClick={(e) => e.stopPropagation()}>
            <div className="zed-quick-input">
              <Search size={14} />
              <input
                autoFocus
                type="text"
                placeholder={`${t.tabLabels.quickFile}…`}
                role="combobox"
                aria-label={t.tabLabels.quickFile}
                aria-controls={quickList}
                aria-expanded
                aria-autocomplete="list"
                aria-activedescendant={quickIndex >= 0 ? `${quickList}-${quickIndex}` : undefined}
                value={quickQuery}
                onChange={(e) => {
                  setQuickQuery(e.target.value);
                  setQuickIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    dismissQuick();
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setQuickIdx(Math.min(quickIndex + 1, Math.max(0, quickResults.length - 1)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setQuickIdx(Math.max(quickIndex - 1, 0));
                  } else if (e.key === "Enter" && quickResults[quickIndex]) {
                    e.preventDefault();
                    pickQuick(quickResults[quickIndex].path);
                  }
                }}
              />
            </div>
            <div id={quickList} role="listbox" className="zed-quick-results">
              {quickResults.length === 0 && <p className="zed-tree-empty">{t.fileEditor.empty}</p>}
              {quickResults.map((f, i) => {
                const badge = fileBadge(f.path);
                const split = f.path.lastIndexOf("/");
                const name = split >= 0 ? f.path.slice(split + 1) : f.path;
                const dir = split >= 0 ? f.path.slice(0, split) : "";
                return (
                  <button
                    key={f.path}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === quickIndex}
                    id={`${quickList}-${i}`}
                    ref={i === quickIndex ? quickRow : null}
                    className={`zed-quick-row ${i === quickIndex ? "on" : ""}`}
                    onMouseMove={() => setQuickIdx(i)}
                    onClick={() => pickQuick(f.path)}
                  >
                    <span className="zed-lang-tag" style={{ color: badge.color }}>{badge.tag}</span>
                    <span className="u-bold">{name}</span>
                    {dir && <span className="meta ell u-fill" style={{ textAlign: "left" }}>{dir}</span>}
                    {!dir && <span className="u-fill" />}
                    {f.status && <span className={`zed-git-flag s-${f.status === "?" ? "U" : f.status}`}>{f.status}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TreeBranch({
  node,
  depth,
  expanded,
  forceExpand,
  activePath,
  renamingPath,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onStartRename,
  onDelete,
  onToggle,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  expanded: Record<string, boolean>;
  forceExpand: boolean;
  activePath: string | null;
  renamingPath: string | null;
  renameValue: string;
  onRenameChange: (v: string) => void;
  onRenameCommit: (p: string) => void;
  onRenameCancel: () => void;
  onStartRename: (p: string) => void;
  onDelete: (p: string) => void;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  const t = useT();
  const isOpen = forceExpand || Boolean(expanded[node.path]);
  if (node.dir) {
    return (
      <>
        <button
          type="button"
          className="zed-tree-row"
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => onToggle(node.path)}
        >
          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {isOpen ? <FolderOpen size={13} style={{ color: "#9ca3af" }} /> : <Folder size={13} style={{ color: "#9ca3af" }} />}
          <span className="ell u-fill" style={{ textAlign: "left" }}>{node.name}</span>
          {node.status && <span className="zed-dir-dot" />}
        </button>
        {isOpen &&
          node.children.map((child) => (
            <TreeBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              forceExpand={forceExpand}
              activePath={activePath}
              renamingPath={renamingPath}
              renameValue={renameValue}
              onRenameChange={onRenameChange}
              onRenameCommit={onRenameCommit}
              onRenameCancel={onRenameCancel}
              onStartRename={onStartRename}
              onDelete={onDelete}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
      </>
    );
  }

  if (renamingPath === node.path) {
    return (
      <div className="zed-tree-search" style={{ paddingLeft: 18 + depth * 12 }}>
        <input
          autoFocus
          type="text"
          value={renameValue}
          onChange={(e) => onRenameChange(e.target.value)}
          onBlur={() => onRenameCancel()}
          onKeyDown={(e) => {
            if (e.key === "Enter") onRenameCommit(node.path);
            else if (e.key === "Escape") onRenameCancel();
          }}
        />
      </div>
    );
  }

  const badge = fileBadge(node.path);
  const selected = activePath === node.path;
  return (
    <div className={`zed-tree-row zed-file-wrap ${selected ? "on" : ""}`} style={{ paddingLeft: 20 + depth * 12 }}>
      <button
        type="button"
        className="zed-tree-btn ell u-fill"
        onClick={() => onSelect(node.path)}
        title={node.path}
      >
        <span className="zed-lang-tag" style={{ color: badge.color }}>{badge.tag}</span>
        <span className="ell u-fill" style={{ textAlign: "left" }}>{node.name}</span>
      </button>
      <span className="zed-tree-ops">
        <button type="button" className="zed-icon-btn" title={t.menu.rename} aria-label={`${t.menu.rename} ${node.name}`} onClick={() => onStartRename(node.path)}>
          <Pencil size={11} />
        </button>
        <button type="button" className="zed-icon-btn" title={t.common.delete} aria-label={`${t.common.delete} ${node.name}`} onClick={() => onDelete(node.path)}>
          <Trash2 size={11} />
        </button>
      </span>
      {node.status && <span className={`zed-git-flag s-${node.status === "?" ? "U" : node.status}`}>{node.status}</span>}
    </div>
  );
}
