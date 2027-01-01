import { describe, expect, it } from "vitest";
import { copies, resolveLang } from ".";

describe("resolveLang", () => {
  it("follows the system until a language is chosen", () => {
    expect(resolveLang("auto", "pt-BR")).toBe("pt");
    expect(resolveLang("auto", "pt-PT")).toBe("pt");
    expect(resolveLang("auto", "de-DE")).toBe("en");
    expect(resolveLang(undefined, "pt-BR")).toBe("pt");
  });

  it("puts the choice over the system", () => {
    expect(resolveLang("en", "pt-BR")).toBe("en");
    expect(resolveLang("pt-BR", "en-US")).toBe("pt");
  });
});

it("includes the same confirmation details and dynamic values in each language", () => {
  for (const { maintenance, providerSettings, common } of Object.values(copies)) {
    expect(maintenance.removed("/repo/worktree")).toContain("/repo/worktree");
    expect(maintenance.unmerged("12")).toContain("12");
    expect(maintenance.warning).toMatch(/branch/);
    expect(providerSettings.customEnv("local")).toContain("local.toml");
    expect(common.backupHint).toMatch(/CLI/);
  }
});
