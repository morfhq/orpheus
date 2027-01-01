// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type Agent } from "../lib/ipc";
import { Outbox } from "./Outbox";

it("keeps a long outbox collapsed and preserves the approval guard when expanded", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const items = Array.from({length: 10}, (_,id) => ({id, body: "follow up", due: null, status:"ready"}));
  vi.spyOn(api, "outbox").mockResolvedValue(items);
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => root.render(<Outbox agent={{id:"a", question:{ id:"q" }} as Agent} revision={1}/>));
  const group = el.querySelector("details")!;
  expect(group.open).toBe(false);
  expect(group.querySelector("summary")?.textContent).toBe("10 queued messages");
  await act(() => group.querySelector("summary")!.click());
  expect(group.open).toBe(true);
  expect(el.querySelectorAll(".pending")).toHaveLength(10);
  expect(Array.from(el.querySelectorAll("button")).filter(b => b.disabled)).toHaveLength(10);
  await act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
