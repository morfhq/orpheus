import { Check, LogIn, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Tool } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";

/** How to get each one; plain text, nothing here opens a link. */
const INSTALL: Record<string, string> = {
  git: "git-scm.com",
  gh: "cli.github.com",
  claude: "npm i -g @anthropic-ai/claude-code",
  codex: "npm i -g @openai/codex",
  opencode: "opencode.ai",
  antigravity: "agy",
};

const SIGN_IN_TOOLS = new Set(["gh", "antigravity", "claude", "codex", "opencode"]);

/** The programs Orpheus needs, and which of them this machine has. */
export function useToolCheck() {
  const [tools, setTools] = useState<Tool[]>();
  const [busy, setBusy] = useState(true);
  const revision = useRef(0);
  const check = useCallback(() => {
    const request = ++revision.current;
    setBusy(true);
    api
      .checkTools()
      .then((result) => { if (revision.current === request) setTools(result); })
      .catch((e) => { if (revision.current === request) useApp.getState().fail(e); })
      .finally(() => { if (revision.current === request) setBusy(false); });
  }, []);
  useEffect(() => {
    check();
    return () => { revision.current++; };
  }, [check]);

  return { tools, busy, check };
}

export function ToolsStatus({ tools, busy, check, disabled }: ReturnType<typeof useToolCheck> & { disabled: string[] }) {
  const t = useT();
  const signIn = (tool: string) => {
    api
      .authLogin(tool)
      .then((terminal) => {
        const app = useApp.getState();
        app.apply({ type: "terminal_opened", terminal });
        app.open({ name: "terminal", id: terminal.id });
      })
      .catch((e) => useApp.getState().fail(e));
  };

  return (
    <div className="tools" style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%", textAlign: "left" }}>
      {tools?.map((tool) => {
        const off = disabled.includes(tool.name);
        const unknown = SIGN_IN_TOOLS.has(tool.name) && tool.found && tool.signed_in == null;
        const ok = tool.found && tool.signed_in !== false && !off;
        return (
          <div key={tool.name} className="row" style={{ gap: 10, alignItems: "flex-start" }}>
            {ok ? <Check size={16} color="var(--done)" aria-label={t.tools.found} /> : <X size={16} color="var(--del)" aria-label={t.tools.missing} />}
            <div className="u-grow">
              <span className="mono">{tool.name}</span>{" "}
              <span className="meta">
                {off ? t.providerSettings.disabled : !tool.found ? t.tools.notFound : tool.signed_in === false
                  ? t.tools.notSignedIn : unknown ? t.welcome.unchecked : (tool.version ?? t.tools.found)}
              </span>
              {!off && !tool.found && <div className="meta">{t.tools.install(INSTALL[tool.name] ?? tool.name)}</div>}
              {!off && tool.found && tool.signed_in === false && (
                <div className="meta">{tool.name === "antigravity" ? "agy login" : tool.name === "gh" ? "gh auth login" : t.providerSettings.signIn}</div>
              )}
            </div>
            {!off && tool.found && SIGN_IN_TOOLS.has(tool.name) && (
              <button
                type="button"
                className={`btn sm ${tool.signed_in === false ? "white" : "ghost"}`}
                onClick={() => signIn(tool.name)}
              >
                <LogIn size={13} />
                {t.providerSettings.signIn}
              </button>
            )}
          </div>
        );
      })}
      <div className="row">
        <span className="meta u-fill">{t.tools.note}</span>
        <button type="button" className="btn sm" disabled={busy} onClick={check}>{t.tools.recheck}</button>
      </div>
    </div>
  );
}
