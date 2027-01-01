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

  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "orpheus-preview-element",
          element: {
            selector: "button.save",
            tag: "button",
            text: "Save",
            html: '<button class="save">Save</button>',
            rect: [10, 20, 80, 32],
          },
        },
      }),
    );
  });

  expect(el.textContent).toContain("button.save");
  const sendBtn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Send to chat"))!;
  await act(async () => {
    sendBtn.click();
  });
  expect(useApp.getState().chats["task-1"].draft).toContain("button.save");

  const shotBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Take screenshot"]')!;
  await act(async () => {
    shotBtn.click();
  });
  expect(shotSpy).toHaveBeenCalled();
  expect(useApp.getState().chats["task-1"].files).toEqual(["/tmp/preview-1.png"]);

  await act(() => root.unmount());
  el.remove();
  startSpy.mockRestore();
  reportSpy.mockRestore();
  shotSpy.mockRestore();
  vi.unstubAllGlobals();
});
