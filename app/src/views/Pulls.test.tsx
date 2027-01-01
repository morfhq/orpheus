// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type Pull, type PullDetail } from "../lib/ipc";
import { useApp } from "../store/app";
import { PullsView } from "./Pulls";

const pull: Pull = { number: 7, title: "Fix it", author: "ana", head: "fix", base: "main", draft: false, decision: "", state: "open", updated: "2027-01-01T00:00:00Z", url: "u", added: 1, removed: 1 };
const detail: PullDetail = {
  ...pull, body: "", commit: "abc", conflicts: false, own: false, checks: [], talk: [], threads: [],
  patch: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-one\n+two\n",
};
let el: HTMLElement;
let root: Root;
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.startsWith(text))!;
const click = (text: string) => act(async () => button(text).click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "pulls").mockResolvedValue([pull]);
  vi.spyOn(api, "pull").mockResolvedValue(detail);
  vi.spyOn(api, "projectRepos").mockResolvedValue([{ name: "web", path: "/shop/web", added: false }]);
  useApp.setState({ projects: ["/shop"], filter: null, modal: null, newTaskPull: null });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () => root.render(<PullsView />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
  await click("Fix it");
});
afterEach(async () => {
  await act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
});

it("sends line comments with the review, for the commit that was read", async () => {
  const send = vi.spyOn(api, "reviewPull").mockResolvedValue();
  expect(api.pulls).toHaveBeenLastCalledWith("/shop/web", "open", "");
  expect(button("Comment").disabled).toBe(true);
  await click("Files");
  await act(async () => document.querySelector<HTMLButtonElement>(".dl.d .gutter")!.click());
  const note = document.querySelector<HTMLTextAreaElement>(".note textarea")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Why?");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Save");
  await click("Request changes");
  expect(send).toHaveBeenCalledWith("/shop/web", 7, "abc", "request_changes", "", [{ path: "a.ts", line: 1, old: true, body: "Why?" }]);
  expect(document.querySelector(".note")).toBeNull();
});

it("opens a task on the repository of the pull request", async () => {
  const add = vi.spyOn(api, "addProject").mockResolvedValue("/shop/web");
  vi.spyOn(api, "projects").mockResolvedValue(["/shop", "/shop/web"]);
  await click("Work on it");
  expect(add).toHaveBeenCalledWith("/shop/web");
  expect(useApp.getState()).toMatchObject({ modal: "new", filter: "/shop/web", newTaskPull: { dir: "/shop/web", number: 7 } });
});
