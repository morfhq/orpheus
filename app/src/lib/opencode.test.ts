import { expect, it, vi } from "vitest";
import source from "../../../crates/orpheus-core/src/opencode-plugin.mjs?raw";

it("applies delayed plan decisions in both OpenCode hook APIs", async () => {
  let decision = { decision: "allow", reason: "" };
  const emit = vi.fn((_cli, _args, options) => {
    expect(options.timeout).toBeGreaterThan(5000);
    expect(JSON.parse(options.input).hook_event_name).toBe("PlanRequest");
    return { stdout: JSON.stringify(decision) };
  });
  const plugin = Function("spawnSync", source.replace(/^import .*$/gm, "")
    .replace("__ORPHEUS_CLI__", '"orpheus"').replace("export default", "return"))(emit);
  const callbacks: Record<string, (event: unknown) => Promise<void>> = {};
  await plugin.setup({ event: { subscribe: async function* () {} },
    tool: { hook: (key: string, fn: typeof callbacks[string]) => { callbacks[key] = fn; } } });
  const server = await plugin.server();
  for (const tool of ["submit_plan", "request_plan_approval", "plan_approval", "ExitPlanMode"]) {
    const event = { tool, sessionID: "test", input: { plan: "proposal" } };
    for (const run of [() => callbacks["execute.before"](event),
      () => server["tool.execute.before"](event, { args: event.input })]) {
      decision = { decision: "allow", reason: "" };
      await expect(run()).resolves.toBeUndefined();
      expect(JSON.parse(emit.mock.calls.at(-1)![2].input).tool_input.plan).toBe("proposal");
      decision = { decision: "deny", reason: "revise step two" };
      await expect(run()).rejects.toThrow("revise step two");
      decision = { decision: "deny", reason: "" };
      await expect(run()).rejects.toThrow("not granted");
    }
  }
});
