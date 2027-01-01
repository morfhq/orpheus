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
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Agent, api, type EditorFile, type LintDiagnostic } from "../lib/ipc";
import { useApp } from "../store/app";
import { baseName } from "../store/board";
import { buildTree, fileBadge, fuzzyFilter, type TreeNode } from "../editor/lint";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";
import { EditorIcon } from "./EditorIcon";

interface TabBuffer {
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

interface Props {
  agent: Agent;
  active: boolean;
  onSwitchToCodeServer?: () => void;
  hasCodeServer?: boolean;
}

export function ZedEditor({ agent, active, onSwitchToCodeServer, hasCodeServer }: Props) {
  const { fail } = useApp.getState();
  const editorPrefs = useApp((s) => s.settings.editor);
  const tabSize = editorPrefs.tab_size ?? 2;
  const insertSpaces = editorPrefs.insert_spaces ?? true;
  const editorRef = useRef<CodeEditorHandle>(null);

  const [files, setFiles] = useState<EditorFile[]>([]);
  const [branch, setBranch] = useState<string | null>(agent.branch);
  const [truncated, setTruncated] = useState(false);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeFilter, setTreeFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  const [tabs, setTabs] = useState<TabBuffer[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [language, setLanguage] = useState("Plain Text");
  const [lintBusy, setLintBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);

  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickIdx, setQuickIdx] = useState(0);

  const activeTab = useMemo(() => tabs.find((t) => t.path === activePath) ?? null, [tabs, activePath]);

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
      setLintBusy(true);
      try {
        const report = await api.editorLint(agent.id, filePath);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === filePath ? { ...t, serverDiagnostics: report.diagnostics, lintTool: report.tool } : t,
          ),
        );
      } catch {
        // Silent fallback: instant linter diagnostics remain active.
      } finally {
        setLintBusy(false);
      }
    },
    [agent.id],
  );

  const loadTree = useCallback(async () => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      const res = await api.editorTree(agent.id);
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
  }, [agent.id, agent.branch]);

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
      const existing = tabs.find((t) => t.path === filePath);
      if (existing && !existing.error) {
        void runLint(filePath);
        return;
      }

      setTabs((prev) => {
        const without = prev.filter((t) => t.path !== filePath);
        return [
          ...without,
          {
            path: filePath,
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
        const data = await api.editorRead(agent.id, filePath);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === filePath
              ? {
                  ...t,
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
          prev.map((t) => (t.path === filePath ? { ...t, loading: false, error: msg } : t)),
        );
      }
    },
    [agent.id, runLint, tabs],
  );

  // Initial workspace tree load + auto-open first modified file if any.
  useEffect(() => {
    let cancelled = false;
    void loadTree().then((loaded) => {
      if (cancelled || loaded.length === 0) return;
      const changed = loaded.find((f) => f.status === "M" || f.status === "A" || f.status === "?");
      const readme = loaded.find((f) => /^readme\.md$/i.test(f.path));
      const initial = changed ?? readme;
      if (initial) void openFile(initial.path);
    });
    return () => {
      cancelled = true;
    };
  }, [agent.id]);

  const saveActive = useCallback(async () => {
    if (!activeTab || activeTab.binary || activeTab.loading) return;
    setSaving(true);
    try {
      await api.editorWrite(agent.id, activeTab.path, activeTab.content);
      setTabs((prev) =>
        prev.map((t) => (t.path === activeTab.path ? { ...t, savedContent: activeTab.content } : t)),
      );
      void loadTree();
      await runLint(activeTab.path);
    } catch (e) {
      fail(e, "Failed to save file");
    } finally {
      setSaving(false);
    }
  }, [activeTab, agent.id, fail, loadTree, runLint]);

  const closeTab = useCallback(
    (path: string) => {
      setTabs((prev) => {
        const next = prev.filter((t) => t.path !== path);
        if (activePath === path) {
          const idx = prev.findIndex((t) => t.path === path);
          const fallback = next[Math.min(idx, next.length - 1)]?.path ?? null;
          setActivePath(fallback);
        }
        return next;
      });
    },
    [activePath],
  );

  const visibleFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, treeFilter]);

  const treeNodes = useMemo(() => buildTree(visibleFiles), [visibleFiles]);
  const quickResults = useMemo(() => fuzzyFilter(files, quickQuery, 40), [files, quickQuery]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "p") {
      e.preventDefault();
      setQuickOpen(true);
      setQuickQuery("");
      setQuickIdx(0);
    } else if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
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
          <aside className="zed-tree" aria-label="Workspace files">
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
                title="Refresh files"
                onClick={() => void loadTree()}
              >
                <RefreshCw size={12} className={treeLoading ? "spin" : undefined} />
              </button>
            </div>
            <div className="zed-tree-search">
              <Search size={12} />
              <input
                type="text"
                placeholder="Filter files..."
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                aria-label="Filter workspace files"
              />
              {treeFilter && (
                <button type="button" className="zed-icon-btn" onClick={() => setTreeFilter("")} aria-label="Clear filter">
                  <X size={11} />
                </button>
              )}
            </div>
            <div className="zed-tree-list">
              {treeError && <p className="zed-tree-empty">{treeError}</p>}
              {!treeError && !treeLoading && treeNodes.length === 0 && (
                <p className="zed-tree-empty">No matching files</p>
              )}
              {treeNodes.map((node) => (
                <TreeBranch
                  key={node.path}
                  node={node}
                  depth={0}
                  expanded={expandedDirs}
                  forceExpand={Boolean(treeFilter.trim())}
                  activePath={activePath}
                  onToggle={(dirPath) =>
                    setExpandedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }))
                  }
                  onSelect={(filePath) => void openFile(filePath)}
                />
              ))}
              {truncated && <p className="zed-tree-note">Showing first 5,000 files</p>}
            </div>
          </aside>
        )}

        <div className="zed-workspace">
          {/* Tab Strip */}
          <div className="zed-tabbar">
            <div className="zed-tabs" role="tablist">
              {tabs.map((tab) => {
                const badge = fileBadge(tab.path);
                const isSelected = tab.path === activePath;
                const isDirty = tab.content !== tab.savedContent;
                const name = tab.path.split("/").pop() ?? tab.path;
                return (
                  <div
                    key={tab.path}
                    role="tab"
                    aria-selected={isSelected}
                    className={`zed-tab ${isSelected ? "on" : ""}`}
                    title={tab.path}
                    onClick={() => setActivePath(tab.path)}
                  >
                    <span className="zed-lang-tag" style={{ color: badge.color }}>{badge.tag}</span>
                    <span className="ell">{name}</span>
                    {isDirty && <span className="zed-dirty-dot" title="Unsaved changes" />}
                    <button
                      type="button"
                      className="zed-tab-close"
                      aria-label={`Close ${name}`}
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
                title="Quick Open (Ctrl+P)"
                onClick={() => {
                  setQuickOpen(true);
                  setQuickQuery("");
                  setQuickIdx(0);
                }}
              >
                <Search size={13} />
                <span className="kbd">Ctrl+P</span>
              </button>
              {activeTab && activeTab.content !== activeTab.savedContent && (
                <button
                  type="button"
                  className="btn sm white"
                  disabled={saving}
                  onClick={() => void saveActive()}
                  title="Save file (Ctrl+S)"
                >
                  <Save size={13} />
                  {saving ? "Saving…" : "Save"}
                </button>
              )}
              {activeTab && !activeTab.binary && (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() => void runLint(activeTab.path)}
                  disabled={lintBusy}
                  title="Re-run workspace linter"
                >
                  <RefreshCw size={12} className={lintBusy ? "spin" : undefined} />
                  Lint
                </button>
              )}
              {hasCodeServer && onSwitchToCodeServer && (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={onSwitchToCodeServer}
                  title="Switch to VS Code Web (code-server)"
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
                title="Toggle Problems panel"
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
                    <h2 style={{ fontSize: 17, fontWeight: 600 }}>Zed-style Workspace Editor</h2>
                  </div>
                  <p className="meta" style={{ fontSize: 13 }}>
                    Syntax highlighting across all major languages, live structural checks, and workspace linters.
                  </p>
                  <div className="zed-shortcuts">
                    <button
                      type="button"
                      className="btn white sm"
                      onClick={() => {
                        setQuickOpen(true);
                        setQuickQuery("");
                        setQuickIdx(0);
                      }}
                    >
                      <Search size={13} />
                      Quick Open File
                      <span className="kbd">Ctrl+P</span>
                    </button>
                    <button type="button" className="btn sm" onClick={() => setTreeOpen(true)}>
                      <PanelLeft size={13} />
                      Explorer
                      <span className="kbd">Ctrl+B</span>
                    </button>
                  </div>
                  {files.some((f) => f.status) && (
                    <div className="zed-recent-changed">
                      <span className="zed-section-label">Modified in workspace</span>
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
                <span className="meta">Loading {activeTab.path}…</span>
              </div>
            ) : activeTab.error ? (
              <div className="zed-empty">
                <span className="meta" style={{ color: "#ef4444" }}>{activeTab.error}</span>
              </div>
            ) : activeTab.binary ? (
              <div className="zed-empty">
                <div className="zed-empty-card">
                  <p className="u-bold">Binary or oversized file ({Math.round(activeTab.size / 1024)} KB)</p>
                  <p className="meta">Cannot display binary contents inside the text editor.</p>
                </div>
              </div>
            ) : (
              <CodeEditor
                ref={editorRef}
                path={activeTab.path}
                value={activeTab.content}
                diagnostics={combinedDiagnostics}
                onChange={(next) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.path === activeTab.path ? { ...t, content: next } : t)),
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
                onQuickOpen={() => {
                  setQuickOpen(true);
                  setQuickQuery("");
                  setQuickIdx(0);
                }}
              />
            )}
          </div>

          {/* Problems Drawer */}
          {problemsOpen && activeTab && (
            <div className="zed-problems">
              <div className="zed-problems-head">
                <span className="u-bold" style={{ fontSize: 12 }}>
                  Problems · {combinedDiagnostics.length}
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
                  aria-label="Close problems panel"
                >
                  <X size={12} />
                </button>
              </div>
              <div className="zed-problems-list">
                {combinedDiagnostics.length === 0 ? (
                  <p className="meta" style={{ padding: "8px 12px", fontSize: 12 }}>
                    No diagnostics in {activeTab.path}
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
                      <span className="meta mono">Ln {d.line}:{d.col}</span>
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
              title="Toggle Explorer (Ctrl+B)"
            >
              <PanelLeft size={12} />
              <span>Explorer</span>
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
              title="Toggle Problems panel"
            >
              <AlertCircle size={11} style={counts.errors ? { color: "#ef4444" } : undefined} />
              <span>{counts.errors}</span>
              <AlertTriangle size={11} style={counts.warnings ? { color: "#f59e0b" } : undefined} />
              <span>{counts.warnings}</span>
            </button>
            {dirtyCount > 0 && (
              <span className="zed-status-item" style={{ color: "#e5c07b" }}>
                {dirtyCount} unsaved
              </span>
            )}
            <span className="u-fill" />
            {activeTab && (
              <>
                <span className="zed-status-item">
                  <Sparkles size={11} />
                  <span>{lintBusy ? "Linting…" : activeTab.lintTool ? activeTab.lintTool : "syntax"}</span>
                </span>
                <span className="zed-status-item mono">Ln {cursor.line}, Col {cursor.col}</span>
                <span className="zed-status-item">{insertSpaces ? "Spaces" : "Tabs"}: {tabSize}</span>
                <span className="zed-status-item">UTF-8</span>
                <span className="zed-status-item u-bold">{language}</span>
              </>
            )}
          </footer>
        </div>
      </div>

      {/* Ctrl+P Quick Open Palette */}
      {quickOpen && (
        <div className="zed-quick-backdrop" onClick={() => setQuickOpen(false)}>
          <div className="zed-quick" onClick={(e) => e.stopPropagation()}>
            <div className="zed-quick-input">
              <Search size={14} />
              <input
                autoFocus
                type="text"
                placeholder="Open file by name or path…"
                value={quickQuery}
                onChange={(e) => {
                  setQuickQuery(e.target.value);
                  setQuickIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQuickOpen(false);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setQuickIdx((i) => Math.min(i + 1, Math.max(0, quickResults.length - 1)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setQuickIdx((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter" && quickResults[quickIdx]) {
                    e.preventDefault();
                    const picked = quickResults[quickIdx]!;
                    setQuickOpen(false);
                    void openFile(picked.path);
                  }
                }}
              />
            </div>
            <div className="zed-quick-results">
              {quickResults.length === 0 && <p className="zed-tree-empty">No matching files</p>}
              {quickResults.map((f, i) => {
                const badge = fileBadge(f.path);
                const split = f.path.lastIndexOf("/");
                const name = split >= 0 ? f.path.slice(split + 1) : f.path;
                const dir = split >= 0 ? f.path.slice(0, split) : "";
                return (
                  <button
                    key={f.path}
                    type="button"
                    className={`zed-quick-row ${i === quickIdx ? "on" : ""}`}
                    onMouseEnter={() => setQuickIdx(i)}
                    onClick={() => {
                      setQuickOpen(false);
                      void openFile(f.path);
                    }}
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
  onToggle,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  expanded: Record<string, boolean>;
  forceExpand: boolean;
  activePath: string | null;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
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
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
      </>
    );
  }

  const badge = fileBadge(node.path);
  const selected = activePath === node.path;
  return (
    <button
      type="button"
      className={`zed-tree-row ${selected ? "on" : ""}`}
      style={{ paddingLeft: 20 + depth * 12 }}
      onClick={() => onSelect(node.path)}
      title={node.path}
    >
      <span className="zed-lang-tag" style={{ color: badge.color }}>{badge.tag}</span>
      <span className="ell u-fill" style={{ textAlign: "left" }}>{node.name}</span>
      {node.status && <span className={`zed-git-flag s-${node.status === "?" ? "U" : node.status}`}>{node.status}</span>}
    </button>
  );
}
