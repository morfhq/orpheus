import { create } from "zustand";
import type { IssueRef } from "../lib/ipc";

// Project prompts include pasted file paths. Keep them out of persistent storage.
export type Draft = { prompt: string; issue?: IssueRef };
const empty: Draft = { prompt: "" };
const drafts = create<Record<string, Draft>>(() => ({}));

export function appendPrompt(text: string, addition: string) {
  return text ? text + "\n\n" + addition : addition;
}

export function composer(key: string) {
  const read = () => drafts.getState()[key] ?? empty;
  const put = (draft: Draft) => drafts.setState({ [key]: draft });
  return {
    read,
    write: (text: string | ((prompt: string) => string)) => {
      const current = read();
      put({ ...current, prompt: typeof text === "string" ? text : text(current.prompt) });
    },
    link: (issue?: IssueRef) => put({ ...read(), issue }),
    clear: (submitted: Draft) => { if (read() === submitted) put(empty); },
  };
}

export function useComposer(project: string, host?: string) {
  const key = host === undefined ? JSON.stringify(["new", project]) : JSON.stringify(["remote", host, project]);
  const draft = drafts(state => state[key] ?? empty);
  return { ...composer(key), draft, clearSubmitted: () => composer(key).clear(draft) };
}

// A prompt entered before choosing a first folder follows that explicit choice once.
export function claimPrompt(project: string) {
  const pending = composer(JSON.stringify(["new", ""]));
  const target = composer(JSON.stringify(["new", project]));
  const draft = pending.read();
  if (project && draft.prompt) {
    target.write(text => appendPrompt(text, draft.prompt));
    pending.clear(draft);
  }
}
