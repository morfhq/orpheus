import { useCallback, useEffect, useRef, useState } from "react";
import { append, type Item } from "../store/chat";
import { api, type Chat, type ChatCursor, type ChatSubagent } from "./ipc";

const EVERY = 250;

export interface Conversation {
  items: Item[];
  subagents: ChatSubagent[];
  /** Read at least once. */
  loaded: boolean;
  error: string;
  retry: () => void;
}

/** Reads what a conversation gained after the cursor. */
export type Fetch = (after: ChatCursor | null) => Promise<Chat>;

/**
 * Follows the transcript of an agent, or of one of its subagents, while
 * `active`. `onReset` says another session took its place. The component must
 * be keyed by the agent and subagent.
 */
export function useChat(id: string, subagent: string | null, active: boolean, onReset?: () => void): Conversation {
  return useConversation((after) => api.chat(id, after, subagent), `${id}:${subagent ?? ""}`, active, onReset);
}

/** The same for any reader of a transcript; `key` says which conversation it is. */
export function useConversation(read: Fetch, key: string, active: boolean, onReset?: () => void, interval = EVERY): Conversation {
  const [state, setState] = useState({ items: [] as Item[], subagents: [] as ChatSubagent[], loaded: false, error: "" });
  const [attempt, setAttempt] = useState(0);
  const cursor = useRef<ChatCursor | null>(null);
  const reset = useRef(onReset);
  reset.current = onReset;
  const fetch = useRef(read);
  fetch.current = read;

  useEffect(() => {
    if (!active) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    let dirty = false;
    const wake = (e: Event) => {
      if ((e as CustomEvent).detail + ":" !== key) return;
      dirty = true;
      if (!reading) {
        clearTimeout(timer);
        timer = setTimeout(poll, 24);
      }
    };
    window.addEventListener("orpheus-chat", wake);
    const poll = async () => {
      // A minimised window is not on screen either.
      if (document.hidden) {
        timer = setTimeout(poll, interval);
        return;
      }
      reading = true;
      dirty = false;
      try {
        const chat = await fetch.current(cursor.current);
        if (stale) return;
        cursor.current = chat.cursor;
        if (chat.reset) reset.current?.();
        setState((s) => {
          const items = append(chat.reset ? [] : s.items, chat.entries);
          const same = items === s.items && s.loaded && !s.error && JSON.stringify(s.subagents) === JSON.stringify(chat.subagents);
          // Nothing new: nothing to draw again.
          return same ? s : { items, subagents: chat.subagents, loaded: true, error: "" };
        });
      } catch (e) {
        if (!stale) setState((s) => ({ ...s, error: String(e) }));
      }
      reading = false;
      // The daemon says when one of its streams changes; another machine's is asked.
      const native = cursor.current?.file.startsWith("native:");
      if (!stale) timer = setTimeout(poll, dirty ? 24 : native && interval === EVERY ? 15000 : interval);
    };
    void poll();
    return () => {
      window.removeEventListener("orpheus-chat", wake);
      stale = true;
      clearTimeout(timer);
    };
  }, [key, active, attempt, interval]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
