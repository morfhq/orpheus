import type { TerminalClient } from "../components/Terminal";
import { type Answer, api, type Chat, type ChatCursor, editorClient } from "./ipc";

export function remoteTask(host: string, id: string, onError: (error: unknown) => void) {
  const call = <T>(method: string, params: Record<string, unknown> = {}) =>
    api.reachRemoteCall<T>(host, method, { ...params, id });
  let next = 0;
  let writing = Promise.resolve();
  const readers = new Map<number, () => void>();

  const terminal: TerminalClient = {
    async attach(_id, onData) {
      const handle = ++next;
      let after: number | null = null;
      let timer: ReturnType<typeof setTimeout>;
      const read = async () => {
        const [end, reset, bytes] = await call<[number, boolean, number[]]>("pty_read", { after });
        if (!readers.has(handle)) return;
        if (after !== null && reset) onData(new Uint8Array([27, 99]));
        if (bytes.length || after === null) onData(new Uint8Array(bytes));
        after = end;
        timer = setTimeout(() => void read().catch(onError), document.hidden ? 2000 : 250);
      };
      readers.set(handle, () => clearTimeout(timer));
      try {
        await read();
        return handle;
      } catch (error) {
        readers.delete(handle);
        onError(error);
        throw error;
      }
    },
    async detach(handle) {
      readers.get(handle)?.();
      readers.delete(handle);
    },
    input(_id, data) {
      // SSH round trips may finish out of order. Deliver keystrokes in order.
      const sent = writing.then(() => call<void>("pty_input", { data }));
      writing = sent.catch(() => {});
      return sent;
    },
    resize: (_id, cols, rows) => call<void>("pty_resize", { cols, rows }),
  };
  return {
    key: JSON.stringify([host, id]),
    editor: editorClient(call),
    terminal,
    chat: (after: ChatCursor | null, subagent: string | null = null) =>
      call<Chat>("chat", { after, subagent }),
    answer: (answer: Answer) => call<void>("answer", { answer }),
    pause: () => call<void>("pause"),
    send: (message: string) => call<void>("instruct", { message }),
  };
}
