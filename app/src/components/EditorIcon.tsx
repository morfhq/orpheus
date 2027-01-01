import { Code } from "lucide-react";
import antigravity from "../assets/agents/antigravity.svg";
import codium from "../assets/editors/codium.svg";
import cursor from "../assets/editors/cursor.svg";
import helix from "../assets/editors/helix.svg";
import subl from "../assets/editors/subl.svg";
import vscode from "../assets/editors/vscode.svg";
import windsurf from "../assets/editors/windsurf.svg";
import zed from "../assets/editors/zed.svg";

const ICONS: Record<string, string> = {
  zed,
  code: vscode,
  vscode,
  "vs code": vscode,
  cursor,
  codium,
  vscodium: codium,
  windsurf,
  antigravity,
  subl,
  "sublime text": subl,
  sublime: subl,
  helix,
  hx: helix,
};

function resolveEditorKey(idOrCmd: string): string | null {
  const clean = idOrCmd.trim().toLowerCase();
  if (ICONS[clean]) return clean;
  const bin = clean.split(/\s+/)[0]?.split(/[\\/]/).pop() ?? clean;
  if (ICONS[bin]) return bin;
  for (const key of Object.keys(ICONS)) {
    if (bin.includes(key)) return key;
  }
  return null;
}

export function EditorIcon({ id, size = 16 }: { id: string; size?: number }) {
  const key = resolveEditorKey(id);
  const src = key ? ICONS[key] : null;
  if (!src) return <Code size={size} style={{ flex: "none" }} />;
  return <img alt="" width={size} height={size} style={{ flex: "none", objectFit: "contain" }} src={src} />;
}
