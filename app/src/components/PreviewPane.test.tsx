// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "../lib/ipc";
import { useApp } from "../store/app";
import { PreviewPane, sanitizeLocalUrl } from "./PreviewPane";

it("validates loopback URLs, picks elements via postMessage, and attaches screenshots to chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  expect(sanitizeLocalUrl("https://example.com")).toBeNull();
  expect(sanitizeLocalUrl("localhost:3000")).toBe("http://localhost:3000/");

  useApp.setState({ chats: { "task-1": { draft: "", files: [], pending: [] } } });
  const toast = vi.spyOn(useApp.getState(), "toast");
  const startSpy = vi.spyOn(api, "previewStart").mockResolvedValue({
    target_url: "http://127.0.0.1:5173/",
    proxy_url: "http://127.0.0.1:49999/",
    selected: null,
    snapshot: null,
  });
  const reportSpy = vi.spyOn(api, "previewReport").mockResolvedValue({
    target_url: "http://127.0.0.1:5173/",
    proxy_url: "http://127.0.0.1:49999/",
    selected: null,
    snapshot: null,
  });
  const shotSpy = vi.spyOn(api, "previewScreenshot").mockResolvedValue("/tmp/preview-1.png");

  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);

  await act(async () => {
    root.render(<PreviewPane agentId="task-1" />);
  });

  expect(startSpy).toHaveBeenCalled();

  const frame = el.querySelector("iframe")!;
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  const load = async () => {
    await act(() => { frame.dispatchEvent(new Event("load")); });
    return post.mock.calls.at(-1)![0].session;
  };
  const emit = (session: number, type: string, extra = {}, origin = "http://127.0.0.1:49999") =>
    act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        source: frame.contentWindow, origin,
        data: { session, path: "/", type: "orpheus-preview-" + type, ...extra },
      }));
    });
  const session = await load();
  const element = { selector: "button.save", tag: "button", text: "Save" };
  await emit(session, "page");
  await emit(session, "element", { element }, "http://localhost:3000");
  expect(el.textContent).not.toContain("button.save");
  await emit(session, "element", { element });

  expect(el.textContent).toContain("button.save");
  const sendBtn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Send to chat"))!;
  await act(async () => {
    sendBtn.click();
  });
  expect(useApp.getState().chats["task-1"].draft).toContain("button.save");

  await act(() => el.querySelector<HTMLButtonElement>('[title="Mobile (390px)"]')!.click());
  expect(frame.style.width).toBe("390px");
  expect(frame.style.maxWidth).toBe("");
  expect(el.textContent).not.toContain("button.save");
  Object.defineProperties(frame, { clientWidth: { value: 390 }, clientHeight: { value: 612 } });
  const shotBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Take screenshot"]')!;
  await act(async () => {
    shotBtn.click();
  });
  expect(shotSpy).toHaveBeenCalledWith("http://127.0.0.1:5173/", 390, 612);
  expect(useApp.getState().chats["task-1"].files).toEqual(["/tmp/preview-1.png"]);

  toast.mockClear();
  shotSpy.mockResolvedValueOnce(null);
  await act(async () => { shotBtn.click(); });
  expect(toast.mock.calls.map(([x]) => x.text)).toEqual(["Chromium unavailable. Requesting the current DOM and console…"]);
  const request = post.mock.calls.at(-1)![0].request;
  const snapshot = { title: "Open menu", elements: [element], console_errors: ["old"] };
  await emit(session, "snapshot", { snapshot, request: request + 1 });
  expect(toast).toHaveBeenCalledTimes(1);
  await emit(session, "snapshot", { snapshot, request });
  expect(toast).toHaveBeenLastCalledWith({ text: "DOM and console snapshot received" });
  expect(el.textContent).toContain("1 interactive");
  await emit(session, "element", { element });
  await emit(session, "page", { path: "/tasks" });
  expect(el.textContent).not.toContain("button.save");
  expect(el.textContent).not.toContain("1 interactive");
  await emit(session, "element", { element });
  expect(el.textContent).not.toContain("button.save");
  const next = await load();
  await emit(next, "page");
  await emit(session, "element", { element });
  expect(el.textContent).not.toContain("button.save");
  await emit(next, "element", { element });
  expect(el.textContent).toContain("button.save");
  let finish!: (value: string) => void;
  shotSpy.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(() => shotBtn.click());
  const switchPort = Array.from(el.querySelectorAll("button")).find(b => b.textContent === ":3000")!;
  await act(async () => { switchPort.click(); });
  expect(el.textContent).not.toContain("button.save");
  await act(async () => finish("/tmp/stale.png"));
  expect(useApp.getState().chats["task-1"].files).toEqual(["/tmp/preview-1.png"]);
  toast.mockRestore();
  await act(() => root.unmount());
  el.remove();
  startSpy.mockRestore();
  reportSpy.mockRestore();
  shotSpy.mockRestore();
  vi.unstubAllGlobals();
});
