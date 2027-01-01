import { expect, it } from "vitest";
import type { Agent, Usage } from "../lib/ipc";
import { resetFor } from "./Outbox";

it("resumes only after all exhausted windows on the selected account reset", () => {
  const agent = { kind:"codex", account:"work" } as Agent;
  const usage = [
    { provider:"codex", account:"personal", windows:[{ used_percent:100, resets_at:900 }] },
    { provider:"codex", account:"work", windows:[{ used_percent:90, resets_at:800 },{ used_percent:100, resets_at:400 },{ used_percent:100, resets_at:600 }] }
  ] as Usage[];
  expect(resetFor(agent, usage, 100)).toBe(600);
  expect(resetFor(agent, usage, 600)).toBe(0);
});
