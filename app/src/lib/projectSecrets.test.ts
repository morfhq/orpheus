import { afterEach, expect, it, vi } from "vitest";
import { ask } from "@tauri-apps/plugin-dialog";
import { api } from "./ipc";
import { removeSecret, saveSecret } from "./projectSecrets";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

it("requires confirmation and targets only the matching project credential", async () => {
  const local = { id: "local", name: "TOKEN", description: "", scopes: ["project:/a"], hint: "***", updated_at: 1 };
  vi.spyOn(api, "listSecrets").mockResolvedValue([{ ...local, id: "global", scopes: [] }, local]);
  const save = vi.spyOn(api, "setSecret").mockResolvedValue(local);
  const remove = vi.spyOn(api, "deleteSecret").mockResolvedValue();
  vi.mocked(ask).mockResolvedValue(false);
  await saveSecret("TOKEN", "fake", "", "/a");
  await removeSecret(local);
  expect(save).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  vi.mocked(ask).mockResolvedValue(true);
  await saveSecret("TOKEN", "fake", "", "/a");
  await removeSecret(local);
  expect(save).toHaveBeenCalledWith("TOKEN", "fake", "", local.scopes, "local");
  expect(remove).toHaveBeenCalledWith("TOKEN", "local");
});

it("asks before introducing an all-project default for a project-only credential", async () => {
  const local = { id: "local", name: "TOKEN", description: "", scopes: ["project:/a"], hint: "***", updated_at: 1 };
  vi.spyOn(api, "listSecrets").mockResolvedValue([local]);
  const save = vi.spyOn(api, "setSecret").mockResolvedValue({ ...local, id: "global", scopes: [] });
  vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await saveSecret("TOKEN", "fake", "");
  expect(ask).toHaveBeenLastCalledWith(expect.stringContaining("all projects"), { kind: "warning" });
  expect(save).not.toHaveBeenCalled();
  await saveSecret("TOKEN", "fake", "");
  expect(save).toHaveBeenCalledWith("TOKEN", "fake", "", []);
});
