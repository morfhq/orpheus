// The same calls the desktop makes, over HTTP to the daemon that served this page.

const KEY = "orpheus-access";

export class Ended extends Error {}

let token = "";

export interface Me {
  /** The only task of a guest. */
  task: string | null;
  writes: boolean;
  device: string;
  theme: string;
}

async function post<T>(path: string, body: unknown, auth = token, signal?: AbortSignal): Promise<T> {
  const raw = body instanceof Blob;
  const reply = await fetch(path, { method: "POST", signal, headers: { Authorization: `Bearer ${auth}` }, body: raw ? body : JSON.stringify(body) });
  const json = await reply.json().catch(() => ({ error: `HTTP ${reply.status}` }));
  if (reply.status === 401) throw new Ended(json.error);
  if (!reply.ok) throw json.error;
  return json.result;
}

const deviceName = () => /iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(navigator.userAgent)?.[0] ?? "Browser";

/** Takes what the link brought out of the address, so it isn't kept in the history. */
export async function enter(): Promise<Me> {
  const [, how, secret] = /^#(pair|guest)=([\w-]+)$/.exec(location.hash) ?? [];
  if (how) history.replaceState(null, "", location.pathname);
  if (how === "pair") {
    token = (await post<{ token: string }>("/api/pair", { label: deviceName() }, secret)).token;
    localStorage.setItem(KEY, token);
  } else if (how === "guest") {
    token = secret;
    // Only for this tab: a guest's link must not replace the access of the owner.
    sessionStorage.setItem(KEY, token);
  } else token = sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? "";
  if (!token) throw new Ended("");
  return post<Me>("/api/me", {});
}

export function leave() {
  sessionStorage.removeItem(KEY);
  localStorage.removeItem(KEY);
}

export const sendImage = (file: Blob) => post<string>("/api/image", file);

/** Calls back with the tasks that changed, until stopped. */
export function follow(changed: (tasks: string[]) => void, lost: (e: unknown) => void): () => void {
  const stop = new AbortController();
  void (async () => {
    let after = 0;
    while (!stop.signal.aborted) {
      try {
        const next = await post<{ seq: number; tasks: string[] }>("/api/changes", { after }, token, stop.signal);
        after = next.seq;
        lost(undefined);
        if (next.tasks.length) changed(next.tasks);
      } catch (e) {
        if (stop.signal.aborted) return;
        lost(e);
        if (e instanceof Ended) return;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  })();
  return () => stop.abort();
}

// What `invoke` of the desktop looks for.
Object.assign(window, {
  __ORPHEUS_WEB__: true,
  __TAURI_INTERNALS__: {
    invoke: (command: string, args: { method: string; params: unknown }) =>
      command === "rpc" ? post("/api/rpc", args) : Promise.reject(`${command} is not available here`),
    transformCallback: () => 0,
  },
});
