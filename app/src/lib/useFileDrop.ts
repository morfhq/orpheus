import { getCurrentWebview } from "@tauri-apps/api/webview";
import { type ClipboardEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { useApp } from "../store/app";
import { insertPaths } from "../store/board";
import { api } from "./ipc";

/** Calls `insert` with the files dropped on the window. `over` says files are being dragged over it. */
export function useDroppedPaths(insert: (paths: string[]) => void, active = true) {
  const [over, setOver] = useState(false);
  const latest = useRef(insert);
  latest.current = insert;

  useEffect(() => {
    if (!active) return;
    let stop: (() => void) | undefined;
    let stale = false;
    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        setOver(payload.type === "enter" || payload.type === "over");
        if (payload.type === "drop" && payload.paths.length) latest.current(payload.paths);
      })
      .then((unlisten) => (stale ? unlisten() : (stop = unlisten)));
    return () => {
      stale = true;
      stop?.();
      setOver(false);
    };
  }, [active]);

  return over;
}

const IMAGES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** The image on the clipboard, asked for apart from the paste that did not bring it. */
async function clipboardImage(): Promise<Blob[]> {
  for (const item of await navigator.clipboard.read()) {
    const type = IMAGES.find((i) => item.types.includes(i));
    if (type) return [await item.getType(type)];
  }
  return [];
}

/**
 * Saves the images of a paste and calls `insert` with their paths. False when
 * there are none, so the paste goes on as usual.
 */
export function takePastedImages(e: ClipboardEvent, insert: (paths: string[]) => void): boolean {
  const images = [...e.clipboardData.items].filter((i) => i.type.startsWith("image/")).map((i) => i.getAsFile()).filter((f) => f !== null);
  // On Linux the web view announces a copied image as a paste of nothing.
  const unnamed = !images.length && !e.clipboardData.types.length && !!navigator.clipboard?.read;
  if (!images.length && !unnamed) return false;
  e.preventDefault();
  // Asked right away: later the page no longer counts as acting for the user.
  (unnamed ? clipboardImage() : Promise.resolve(images))
    .then((found) => Promise.all(found.map(async (f) => api.saveAttachment(new Uint8Array(await f.arrayBuffer()), f.type.slice("image/".length)))))
    .then((paths) => paths.length && insert(paths))
    .catch((err) => useApp.getState().fail(err, t().common.imageNotAttached));
  return true;
}

/**
 * Writes the path of dropped files and pasted images into a text field, where
 * the cursor is.
 */
export function useFileDrop(
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>,
  change: (next: (text: string) => string) => void,
  active = true,
) {
  const latest = useRef(change);
  latest.current = change;

  const insert = useCallback(
    (paths: string[]) => {
      const at = field.current?.selectionStart;
      latest.current((text) => insertPaths(text, at ?? text.length, paths));
      field.current?.focus();
    },
    [field],
  );
  const over = useDroppedPaths(insert, active);
  const onPaste = (e: ClipboardEvent) => void takePastedImages(e, insert);

  return { over, onPaste, insert };
}
