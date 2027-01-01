import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const CLI = __ORPHEUS_CLI__;

function guide() {
  const file = process.env.ORPHEUS_GUIDE_FILE;
  if (!file || !existsSync(file)) return "";
  try { return readFileSync(file, "utf8"); } catch { return ""; }
}

function emit(event, payload) {
  try {
    const input = JSON.stringify({ hook_event_name: event, ...payload });
    const result = spawnSync(CLI, ["hook", "opencode"], {
      input,
      encoding: "utf8",
      timeout: ["PermissionRequest", "PlanRequest", "QuestionRequest"].includes(event) ? 600000 : 5000,
      shell: process.platform === "win32",
    });
    const out = (result.stdout || "").trim();
    return out ? JSON.parse(out) : {};
  } catch {
    return {};
  }
}

function beforeTool(event, tool, input) {
  const payload = { session_id: sessionId(event), tool_name: tool, tool_input: input };
  if (["submit_plan", "request_plan_approval", "plan_approval", "ExitPlanMode"].includes(tool)) {
    const reply = emit("PlanRequest", payload);
    if (reply?.decision !== "allow") {
      throw new Error(reply?.reason || reply?.message || "Plan approval was not granted.");
    }
    return;
  }
  if (tool === "question" || tool === "ask_question") {
    const reply = emit("QuestionRequest", payload);
    if (reply?.answer) throw new Error(`The user answered: ${reply.answer}`);
  }
  emit("PreToolUse", payload);
}

function sessionId(obj) {
  return obj?.sessionID ?? obj?.sessionId ?? obj?.data?.sessionID ?? "";
}

function onEvent(event) {
  const id = sessionId(event);
  if (event.type === "session.created") emit("SessionStart", { session_id: id });
  if (event.type === "session.idle") emit("Stop", { session_id: id });
}

export default {
  id: "orpheus",
  async setup(ctx) {
    const controller = new AbortController();
    (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        onEvent(event);
      }
    })().catch(() => {});
    if (ctx.session?.hook) {
      const system = guide();
      if (system) {
        await ctx.session.hook("context", (event) => {
          event.system.push({ type: "text", text: system });
        });
      }
      await ctx.session.hook("prompt", (event) => {
        emit("UserPromptSubmit", {
          session_id: sessionId(event),
          prompt: event?.prompt?.text ?? event?.prompt ?? "",
        });
      });
    }
    if (ctx.tool?.hook) {
      await ctx.tool.hook("execute.before", async (event) => {
        const tool = event?.tool ?? event?.name ?? "";
        const input = event?.input ?? event?.args ?? {};
        beforeTool(event, tool, input);
      });
      await ctx.tool.hook("execute.after", (event) => {
        emit("PostToolUse", {
          session_id: sessionId(event),
          tool_name: event?.tool ?? event?.name ?? "",
          tool_input: event?.input ?? {},
        });
      });
    }
    if (ctx.permission?.hook) {
      await ctx.permission.hook("evaluate", async (event) => {
        if (event.effect !== "ask") return;
        const decision = emit("PermissionRequest", {
          session_id: sessionId(event),
          tool_name: event.action ?? "permission",
          tool_input: {
            resources: event.resources ?? [],
            action: event.action ?? "",
            metadata: event.metadata ?? {},
          },
        });
        if (decision?.decision === "allow") {
          event.effect = "allow";
        } else if (decision?.decision === "deny") {
          event.effect = "deny";
          event.message = decision?.reason || decision?.message || "The user denied it.";
        }
      });
    }
    return () => controller.abort();
  },
  async server() {
    const system = guide();
    return {
      "experimental.chat.system.transform": async (_input, output) => {
        if (system && Array.isArray(output?.system)) output.system.push(system);
      },
      event: async ({ event }) => onEvent(event),
      "tool.execute.before": async (input, output) => {
        const tool = input?.tool ?? "";
        const args = output?.args ?? {};
        beforeTool(input, tool, args);
      },
      "tool.execute.after": async (input) => {
        emit("PostToolUse", {
          session_id: sessionId(input),
          tool_name: input?.tool ?? "",
          input: input?.args ?? {},
        });
      },
      "permission.ask": async (input, output) => {
        if (output.status !== "ask") return;
        const decision = emit("PermissionRequest", {
          session_id: sessionId(input),
          tool_name: input?.type ?? input?.permission ?? "permission",
          tool_input: input ?? {},
        });
        if (decision?.decision === "allow") output.status = "allow";
        else if (decision?.decision === "deny") output.status = "deny";
      },
    };
  },
};
