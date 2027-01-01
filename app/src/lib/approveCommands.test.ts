import { expect, it, vi } from "vitest";
import { ask } from "@tauri-apps/plugin-dialog";
import { api } from "./ipc";
import { approveCommands } from "./approveCommands";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

it("shows every command, respects cancellation and asks again after a change", async () => {
  const commands = { setup: "install", archive: "cleanup", check: "test" };
  vi.spyOn(api, "projectSetup").mockResolvedValue({ ...commands, trusted: false });
  const trust = vi.spyOn(api, "trustProject").mockResolvedValue();
  vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await approveCommands("/repo", true, false)).toBe(false);
  expect(trust).not.toHaveBeenCalled();
  for (const command of Object.values(commands)) expect(vi.mocked(ask).mock.calls[0][0]).toContain(command);
  expect(await approveCommands("/repo", false, false)).toBe(true);
  expect(trust).toHaveBeenCalledWith("/repo", commands);
  vi.mocked(api.projectSetup).mockResolvedValue({ ...commands, check: "changed", trusted: false });
  expect(await approveCommands("/repo", false, false)).toBe(false);
  expect(trust).toHaveBeenCalledTimes(1);
});
