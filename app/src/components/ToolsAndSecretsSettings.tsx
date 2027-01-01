import { ask } from "@tauri-apps/plugin-dialog";
import { KeyRound, Pencil, LogIn, Plus, Server, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type McpServerDef, type SecretMeta, type SkillDef } from "../lib/ipc";
import { useApp } from "../store/app";
import { formatArgsLine, parseArgsLine, parseMcpPairs } from "../store/settingsUtils";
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
  const { secrets: copy, toolForms: labels, common } = useT();
  const destination = scope || copy.global;
  const { fail, toast, apply, open } = useApp.getState();
  const [mcp, setMcp] = useState<McpServerDef[]>([]);
  const [skills, setSkills] = useState<SkillDef[]>([]);
  const [secrets, setSecrets] = useState<SecretMeta[]>([]);

  // MCP draft
  const form = useRef<HTMLFormElement>(null);
  const [editing, setEditing] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpAuth, setMcpAuth] = useState("");
  const [mcpEnvText, setMcpEnvText] = useState("");

  const pairs = parseMcpPairs(mcpEnvText, mcpTransport === "http");

  const editServer = (server?: McpServerDef) => {
    setEditing(server?.id);
    setMcpName(server?.name ?? "");
    setMcpTransport(server?.transport === "http" ? "http" : "stdio");
    setMcpCommand(server?.command ?? "");
    setMcpArgs(formatArgsLine(server?.args ?? []));
    setMcpUrl(server?.url ?? "");
    setMcpAuth(server?.auth_command ?? "");
    const fields = server?.transport === "http" ? server.headers : server?.env;
    setMcpEnvText(Object.entries(fields ?? {}).map(([key, value]) => `${key}=${value}`).join("\n"));
    if (server) form.current?.querySelector("input")?.focus();
  };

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
      setMcp(m.filter(s => (s.project || "") === (scope || "")));
      setSkills(sk.filter(s => s.scope === (scope ? "project" : "orpheus")));
      setSecrets(sec.filter(s => inScope(s, scope)));
    } catch (e) {
      fail(e);
    }
  };

  useEffect(() => {
    void reload();
  }, [scope]);

  const remove = async (name: string, action: () => Promise<unknown>) => {
    try {
      if (!await ask(labels.confirm(name, destination), { kind: "warning" })) return;
      await action();
      await reload();
    } catch (e) { fail(e); }
  };

  const addMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairs.values || saving) return;
    const kv = pairs.values;
    setSaving(true);
    try {
      await api.saveMcp({
        id: editing || "",
        name: mcpName.trim(),
        transport: mcpTransport,
        command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
        args: mcpTransport === "stdio" ? parseArgsLine(mcpArgs) : [],
        url: mcpTransport === "http" ? mcpUrl.trim() : null,
        env: mcpTransport === "stdio" ? kv : {},
        headers: mcpTransport === "http" ? kv : {},
        auth_command: mcpAuth.trim() || null,
        enabled: mcp.find(s => s.id === editing)?.enabled ?? true,
        project: scope || null,
      });
      editServer();
      toast({ text: labels.saved });
      await reload();
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const addSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.saveSkill(skillName, skillDesc, skillBody, scope || null);
      setSkillName("");
      setSkillDesc("");
      setSkillBody("");
      toast({ text: labels.skillSaved });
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
            {labels.server}
          </span>
        </h3>
        <div className="setcard">
          {mcp.length === 0 && (
            <div className="setitem">
              <span className="meta">
                {labels.none}
              </span>
            </div>
          )}
          {mcp.map((s) => (
            <div key={s.id} className="setitem">
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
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
                    {labels.auth}
                  </button>
                )}
                <button type="button" className="btn sm ghost" disabled={saving} aria-label={`${common.edit} ${s.name}`} onClick={() => editServer(s)}>
                  <Pencil size={13} />
                </button>
                <Switch
                  label={`${labels.toggle} ${s.name}`}
                  on={s.enabled}
                  onClick={() =>
                    void api
                      .toggleMcp(s.id, !s.enabled)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  {s.enabled ? labels.enabled : labels.disabled}
                </Switch>
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`${labels.remove} ${s.name}`}
                  disabled={saving}
                  onClick={() => void remove(s.name, async () => {
                    await api.deleteMcp(s.id);
                    if (s.id === editing) editServer();
                  })}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          <form className="setitem" ref={form} onSubmit={(e) => void addMcp(e)}>
            <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, display: "grid", minWidth: 0, gap: 8 }}>
            <strong style={{ overflowWrap: "anywhere" }}>{editing ? common.edit : labels.add} · {destination}</strong>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label={labels.mcpName}
                className="field"
                style={{ flex: 1, minWidth: 140 }}
                placeholder={labels.nameHint}
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
              />
              <select
                aria-label={labels.transport}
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
                    aria-label={labels.command}
                    className="field mono"
                    style={{ flex: 1, minWidth: 140 }}
                    placeholder={labels.commandHint}
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                  />
                  <input
                    aria-label={labels.args}
                    className="field mono"
                    style={{ flex: 1.3, minWidth: 180 }}
                    placeholder={labels.argsHint}
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                  />
                </>
              ) : (
                <input
                  aria-label={labels.url}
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
                aria-label={labels.login}
                className="field mono"
                style={{ flex: 1, minWidth: 180 }}
                placeholder={labels.loginHint}
                value={mcpAuth}
                onChange={(e) => setMcpAuth(e.target.value)}
              />
            </div>
            <label className="prov-field">
              {mcpTransport === "http" ? labels.headers : labels.env}
              <textarea
                className="field mono"
                rows={3}
                style={{ height: "auto", padding: 8 }}
                aria-invalid={!!pairs.error}
                aria-describedby="mcp-pairs-help"
                placeholder={mcpTransport === "http" ? "Authorization=Bearer {{secret:KEY}}" : "TOKEN={{secret:KEY}}"}
                value={mcpEnvText}
                onChange={(e) => setMcpEnvText(e.target.value)}
              />
            </label>
            <span className="meta" id="mcp-pairs-help">{labels.hint}</span>
            {pairs.error && <span className="err" role="alert">{labels[pairs.error]} {pairs.line}</span>}
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <span className="meta">{labels.manual}</span>
              {editing && <button type="button" className="btn sm" onClick={() => editServer()}>{common.cancel}</button>}
              <button type="submit" className="btn sm white u-push"
                disabled={!mcpName.trim() || !!pairs.error || !(mcpTransport === "stdio" ? mcpCommand : mcpUrl).trim()}>
                {editing ? common.save : <><Plus size={13} />{labels.add}</>}
              </button>
            </div>
            </fieldset>
          </form>
        </div>
      </section>

      <section className="setgroup" data-setting="skills" data-hit={hit === "skills" ? "" : undefined}>
        <h3 className="setgrp">
          <span className="row" style={{ gap: 6 }}>
            <Sparkles size={14} />
            {labels.skills}
          </span>
        </h3>
        <div className="setcard">
          {skills.length === 0 && (
            <div className="setitem">
              <span className="meta">{labels.skillsEmpty}</span>
            </div>
          )}
          {skills.map((sk) => (
            <div key={`${destination}:${sk.id}`} className="setitem">
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{sk.name}</strong>
                    <span className="kbd">{destination}</span>
                  </div>
                  <div className="meta ell">{sk.description || sk.path}</div>
                </div>
                <Switch
                  label={`${labels.toggle} ${sk.name}`}
                  on={sk.enabled}
                  onClick={() =>
                    void api
                      .toggleSkill(sk.id, sk.scope, !sk.enabled)
                      .then(reload)
                      .catch((err) => fail(err))
                  }
                >
                  {sk.enabled ? labels.enabled : labels.disabled}
                </Switch>
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`${labels.remove} ${sk.name}`}
                  onClick={() => void remove(sk.name, () => api.deleteSkill(sk.id, scope || null))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
          <form className="setitem" onSubmit={(e) => void addSkill(e)} style={{ display: "grid", gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                aria-label={labels.skillName}
                className="field"
                style={{ flex: 1, minWidth: 160 }}
                placeholder={labels.skillNameHint}
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
              />
              <input
                aria-label={labels.skillDesc}
                className="field"
                style={{ flex: 1.4, minWidth: 200 }}
                placeholder={labels.when}
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
              />
            </div>
            <textarea
              aria-label={labels.instructions}
              className="field mono"
              rows={3}
              style={{ height: "auto", padding: 8 }}
              placeholder={labels.md}
              value={skillBody}
              onChange={(e) => setSkillBody(e.target.value)}
            />
            <div className="row">
              <span className="meta">{destination}</span>
              <button type="submit" className="btn sm white u-push" disabled={!skillName.trim() || !skillBody.trim()}>
                <Plus size={13} />
                {labels.skillSave}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="setgroup" data-setting="secrets" data-hit={hit === "secrets" ? "" : undefined}>
        <h3 className="setgrp">
          <span className="row" style={{ gap: 6 }}>
            <KeyRound size={14} />
            {labels.secrets}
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
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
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
                  aria-label={`${labels.delSecret} ${sec.name}`}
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
                aria-label={labels.secretName}
                className="field mono"
                style={{ flex: 1, minWidth: 150 }}
                placeholder="SECRET_NAME"
                value={secretName}
                onChange={(e) => setSecretName(e.target.value)}
              />
              <input
                aria-label={labels.secretValue}
                type="password"
                className="field mono"
                style={{ flex: 1.4, minWidth: 180 }}
                placeholder={labels.secretValue}
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
              />
              <input
                aria-label={labels.secretDesc}
                className="field"
                style={{ flex: 1, minWidth: 150 }}
                placeholder={labels.note}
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
