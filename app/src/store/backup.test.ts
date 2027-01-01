import { expect, it, vi } from "vitest";
import { api, type Settings } from "../lib/ipc";
import { exportPreferences, restorePreferences } from "./backup";

it("round-trips only portable preferences and propagates save errors", async () => {
  const local = {
    editor: { open_command: "secret", tab_size: 4 }, language: "pt-BR", shortcuts: {},
    providers: { claude: { env: { KEY: "secret" } } }, notifications: { done: false, needs_you: true },
    reach: { token_hash: "secret", hosts: [{ token: "secret" }] },
  } as unknown as Settings;
  const json = exportPreferences(local);
  expect(json).not.toContain("secret");
  const save = vi.spyOn(api, "saveSettings").mockImplementation(async prefs => prefs);
  await expect(restorePreferences("{}", local)).rejects.toThrow();
  await expect(restorePreferences(json.replace("tab_size", "open_command"), local)).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  expect(await restorePreferences(json, local)).toEqual(local);
  save.mockRejectedValueOnce(new Error("disk full"));
  await expect(restorePreferences(json, local)).rejects.toThrow("disk full");
});
