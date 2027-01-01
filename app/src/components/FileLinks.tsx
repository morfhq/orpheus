import { useApp } from "../store/app";

export function fileLinks(cwd: string, text: string, file?: string) {
  const links = new Map<string, { path: string; line?: number; col?: number }>();
  const root = cwd.replaceAll("\\", "/") + "/";
  function add(raw: string, line?: number, col?: number) {
    let path = raw.replaceAll("\\", "/").replace(/^\.\//, "");
    if (path.startsWith(root)) path = path.slice(root.length);
    if (!path || path.startsWith("/") || path.includes(":") || path.split("/").some(part => ["..", ".git"].includes(part))) return;
    links.set([path, line, col].filter(Boolean).join(":"), { path, line, col });
  }
  if (file) add(file);
  for (const match of text.matchAll(/(?:^|[\s(`"'])([\w./-]+\.[\w]+)(?::|#L)(\d+)(?::(\d+))?/gm)) {
    add(match[1], Number(match[2]), match[3] ? Number(match[3]) : undefined);
    if (links.size >= 10) break;
  }
  return [...links];
}

export function FileLinks({ agentId, cwd, text, file }: { agentId?: string; cwd: string; text: string; file?: string }) {
  if (!agentId) return null;
  return fileLinks(cwd, text, file).map(([label, { path, line, col }]) =>
    <button className="mdlink mono" key={label} onClick={() =>
      useApp.getState().openInBuiltInEditor(agentId, path, line, col)}>{label}</button>);
}
