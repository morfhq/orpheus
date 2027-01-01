import { KeyRound, LogIn, Plus, Server, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type McpServerDef, type SecretMeta, type SkillDef } from "../lib/ipc";
import { useApp } from "../store/app";
import { formatArgsLine, parseArgsLine } from "../store/settingsUtils";
import { inScope, removeSecret, saveSecret } from "../lib/projectSecrets";
import { useT } from "../i18n/useT";
import { Switch } from "./ui";

type ToolsProps = { scope?: string; hit: string | null };

export function ToolsAndSecretsSettings(props: ToolsProps) {
  // Draft credentials must never move when the destination changes.
  return <ScopedTools key={props.scope || ""} {...props} />;
}

function ScopedTools({
  scope,
  hit,
}: ToolsProps) {
  const copy = useT().secrets;
  const { fail, toast, apply, open } = useApp.getState();
  const [mcp, setMcp] = useState<McpServerDef[]>([]);
  const [skills, setSkills] = useState<SkillDef[]>([]);
  const [secrets, setSecrets] = useState<SecretMeta[]>([]);

  // MCP draft
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpAuth, setMcpAuth] = useState("");
  const [mcpEnvText, setMcpEnvText] = useState("");

  // Skill draft
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillBody, setSkillBody] = useState("");

  // Secret draft
  const [secretName, setSecretName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [secretDesc, setSecretDesc] = useState("");

  const reload = async () => {
    try {
      const [m, sk, sec] = await Promise.all([
        api.listMcp(),
        api.listSkills(scope || null),
        api.listSecrets(),
      ]);
      setMcp(m);
      setSkills(sk);
      setSecrets(sec.filter(s => inScope(s, scope)));
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    void reload();
  }, [scope]);

  const addMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    const kv: Record<string, string> = {};
    for (const line of mcpEnvText.split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    try {
      await api.saveMcp({
        id: "",
        name: mcpName.trim(),
        transport: mcpTransport,
        command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
        args: mcpTransport === "stdio" ? parseArgsLine(mcpArgs) : [],
        url: mcpTransport === "http" ? mcpUrl.trim() : null,
        env: mcpTransport === "stdio" ? kv : {},
        headers: mcpTransport === "http" ? kv : {},
        auth_command: mcpAuth.trim() || null,
        enabled: true,
        project: scope || null,
      });
      setMcpName("");
      setMcpCommand("");
      setMcpArgs("");
      setMcpUrl("");
      setMcpAuth("");
      setMcpEnvText("");
      toast({ text: "MCP server saved" });
      await reload();
    } catch (err) {
      fail(err);
    }
  };

  const addSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.saveSkill(skillName, skillDesc, skillBody, scope || null);
      setSkillName("");
      setSkillDesc("");
      setSkillBody("");
      toast({ text: "Skill saved" });
      await reload();
    } catch (err) {
      fail(err);
    }
  };

  const addSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await saveSecret(secretName, secretValue, secretDesc, scope);
      if (!saved) return;
      setSecretName("");
      setSecretValue("");
      setSecretDesc("");
      toast({ text: copy.saved(saved.name, scope || copy.global) });
      await reload();
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <section className="setgroup" data-setting="mcp-servers" data-hit={hit === "mcp-servers" ? "" : undefined}>
        <h3 className="setgrp">
          <span className="row" style={{ gap: 6 }}>
            <Server size={14} />
            MCP Servers
          </span>
        </h3>
        <div className="setcard">
          {mcp.length === 0 && (
            <div className="setitem">
              <span className="meta">
                No Orpheus-managed MCP servers yet. Use {"{{secret:NAME}}"} in env/headers to inject private secrets.
              </span>
            </div>
          )}
          {mcp.map((s) => (
            <div key={s.id} className="setitem">
              <div className="row" style={{ gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{s.name}</strong>
                    <span className="kbd">{s.transport}</span>
                    {s.project && <span className="meta ell">{s.project}</span>}
                  </div>
                  <div className="meta mono ell">
                    {s.transport === "http"
                      ? s.url
                      : [s.command, formatArgsLine(s.args)].filter(Boolean).join(" ")}
                  </div>
                </div>
                {s.auth_command && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      void api
                        .authMcp(s.id)
                        .then((term) => {
                          apply({ type: "terminal_opened", terminal: term });
                          open({ name: "terminal", id: term.id });
                        })
                        .catch((err) => fail(err))
                    }
                  >
                    <LogIn size={13} />
                    Authenticate
                  </button>
                )}
                <Switch
                  label={`Toggle ${s.name}`}
                  on={s.enabled}
                  onClick={() =>
                    void api
                      .toggleMcp(s.id, !s.enabled)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  {s.enabled ? "Enabled" : "Disabled"}
                </Switch>
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Remove ${s.name}`}
                  onClick={() =>
                    void api
                      .deleteMcp(s.id)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          <form className="setitem" onSubmit={(e) => void addMcp(e)} style={{ display: "grid", gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label="MCP server name"
                className="field"
                style={{ flex: 1, minWidth: 140 }}
                placeholder="Server name (e.g. Linear)"
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
              />
              <select
                aria-label="MCP transport"
                className="field"
                style={{ width: 110 }}
                value={mcpTransport}
                onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
              >
                <option value="stdio">stdio</option>
                <option value="http">http</option>
              </select>
              {mcpTransport === "stdio" ? (
                <>
                  <input
                    aria-label="MCP command"
                    className="field mono"
                    style={{ flex: 1, minWidth: 140 }}
                    placeholder="Command (e.g. npx)"
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                  />
                  <input
                    aria-label="MCP arguments"
                    className="field mono"
                    style={{ flex: 1.3, minWidth: 180 }}
                    placeholder="Args (e.g. -y @modelcontextprotocol/server-github)"
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                  />
                </>
              ) : (
                <input
                  aria-label="MCP URL"
                  className="field mono"
                  style={{ flex: 2, minWidth: 220 }}
                  placeholder="https://mcp.example.com/sse"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
              )}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label="MCP auth command"
                className="field mono"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="Optional auth command (e.g. npx linear-mcp login)"
                value={mcpAuth}
                onChange={(e) => setMcpAuth(e.target.value)}
              />
              <input
                aria-label="MCP env or headers"
                className="field mono"
                style={{ flex: 1.4, minWidth: 200 }}
                placeholder={mcpTransport === "http" ? "Header: Authorization=Bearer {{secret:KEY}}" : "Env: TOKEN={{secret:KEY}}"}
                value={mcpEnvText}
                onChange={(e) => setMcpEnvText(e.target.value)}
              />
              <button type="submit" className="btn sm white" disabled={!mcpName.trim()}>
                <Plus size={13} />
                Add MCP
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="setgroup" data-setting="skills" data-hit={hit === "skills" ? "" : undefined}>
        <h3 className="setgrp">
          <span className="row" style={{ gap: 6 }}>
            <Sparkles size={14} />
            Skills
          </span>
        </h3>
        <div className="setcard">
          {skills.length === 0 && (
            <div className="setitem">
              <span className="meta">No Orpheus-managed skills yet. Enabled skills are injected into task prompts across providers.</span>
            </div>
          )}
          {skills.map((sk) => (
            <div key={`${sk.scope}:${sk.id}`} className="setitem">
              <div className="row" style={{ gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{sk.name}</strong>
                    <span className="kbd">{sk.scope}</span>
                  </div>
                  <div className="meta ell">{sk.description || sk.path}</div>
                </div>
                <Switch
                  label={`Toggle skill ${sk.name}`}
                  on={sk.enabled}
                  onClick={() =>
                    void api
                      .toggleSkill(sk.id, sk.scope, !sk.enabled)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  {sk.enabled ? "Enabled" : "Disabled"}
                </Switch>
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Remove skill ${sk.name}`}
                  onClick={() =>
                    void api
                      .deleteSkill(sk.id, sk.scope === "project" ? scope || null : null)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          <form className="setitem" onSubmit={(e) => void addSkill(e)} style={{ display: "grid", gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label="Skill name"
                className="field"
                style={{ flex: 1, minWidth: 160 }}
                placeholder="Skill name (e.g. Strict Code Review)"
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
              />
              <input
                aria-label="Skill description"
                className="field"
                style={{ flex: 1.4, minWidth: 200 }}
                placeholder="When to use this skill"
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
              />
            </div>
            <textarea
              aria-label="Skill instructions"
              className="field mono"
              rows={3}
              placeholder="Markdown instructions for SKILL.md..."
              value={skillBody}
              onChange={(e) => setSkillBody(e.target.value)}
            />
            <div className="row">
              <span className="meta">{scope ? `Scoped to ${scope}` : "Global skill across projects"}</span>
              <button type="submit" className="btn sm white u-push" disabled={!skillName.trim() || !skillBody.trim()}>
                <Plus size={13} />
                Save skill
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="setgroup" data-setting="secrets" data-hit={hit === "secrets" ? "" : undefined}>
        <h3 className="setgrp">
          <span className="row" style={{ gap: 6 }}>
            <KeyRound size={14} />
            Secrets
          </span>
        </h3>
        <div className="setcard">
          {secrets.length === 0 && (
            <div className="setitem">
              <span className="meta">
                {copy.empty}
              </span>
            </div>
          )}
          {secrets.map((sec) => (
            <div key={sec.id ?? sec.name} className="setitem">
              <div className="row" style={{ gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="mono" style={{ fontWeight: 600 }}>{sec.name}</span>
                    <span className="kbd mono">{sec.hint}</span>
                    {!sec.protected && <span className="meta">{copy.legacy}</span>}
                    {sec.scopes.length > 0 && <span className="meta ell">{sec.scopes.join(", ")}</span>}
                  </div>
                  {sec.description && <div className="meta">{sec.description}</div>}
                </div>
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Delete secret ${sec.name}`}
                  onClick={() =>
                    void removeSecret(sec)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          <form className="setitem" onSubmit={(e) => void addSecret(e)} style={{ display: "grid", gap: 8 }}>
            <strong style={{ overflowWrap: "anywhere" }}>{copy.target(scope || copy.global)}</strong>
            <span className="meta">{copy.storage}</span>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label="Secret name"
                className="field mono"
                style={{ flex: 1, minWidth: 150 }}
                placeholder="SECRET_NAME"
                value={secretName}
                onChange={(e) => setSecretName(e.target.value)}
              />
              <input
                aria-label="Secret value"
                type="password"
                className="field mono"
                style={{ flex: 1.4, minWidth: 180 }}
                placeholder="Secret value"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
              />
              <input
                aria-label="Secret description"
                className="field"
                style={{ flex: 1, minWidth: 150 }}
                placeholder="Optional note"
                value={secretDesc}
                onChange={(e) => setSecretDesc(e.target.value)}
              />
              <button type="submit" className="btn sm white" disabled={!secretName.trim() || !secretValue}>
                <Plus size={13} />
                {copy.save}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
