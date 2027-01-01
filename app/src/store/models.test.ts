import { describe, expect, it } from "vitest";
import type { Catalog, Model } from "../lib/ipc";
import { EFFORTS } from "./board";
import { effortFor, effortsFor, findModel, modelName, modelRows, splitChoice } from "./models";

const model = (value: string, name: string, extra: Partial<Model> = {}): Model => ({ value, name, hint: value, efforts: null, folded: false, ...extra });
const catalog: Catalog = {
  source: "cli",
  problem: null,
  default_efforts: ["low", "high"],
  models: [
    model("opus", "Opus 5.5", { efforts: ["low", "max"] }),
    model("claude-fable-5-2[1m]", "Fable 5.2"),
    model("claude-haiku-4-5", "Haiku 4.5", { efforts: [], folded: true }),
  ],
};
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("models", () => {
  it("finds a saved alias listed under a full id", () => {
    expect(findModel(catalog, "fable")?.name).toBe("Fable 5.2");
    expect(findModel(catalog, "haiku")).toBeUndefined();
    expect(modelName(catalog, "my-model")).toBe("my-model");
  });

  it("takes effort levels from the chosen model where the CLI says them", () => {
    expect(effortsFor(catalog, "claude", "opus")).toEqual(["low", "max"]);
    expect(effortsFor(catalog, "claude", "claude-haiku-4-5")).toEqual([]);
    expect(effortsFor(catalog, "claude", "fable")).toEqual(EFFORTS.claude);
    expect(effortsFor(catalog, "claude", "")).toEqual(["low", "high"]);
    expect(effortsFor(undefined, "codex", "")).toEqual(EFFORTS.codex);
  });

  it("reads a name saved with its level as the model and that level", () => {
    const agy: Catalog = { ...catalog, models: [model("gemini-helium", "Gemini Helium", { efforts: ["low", "high"], default_effort: "high" })] };
    expect(splitChoice(agy, "gemini-helium-high", "low")).toEqual({ model: "gemini-helium", effort: "high" });
    expect(splitChoice(agy, "gemini-helium", "low")).toEqual({ model: "gemini-helium", effort: "low" });
    expect(splitChoice(agy, "gemini-other-high", "low")).toEqual({ model: "gemini-other-high", effort: "low" });
    expect(modelName(agy, "gemini-helium-low")).toBe("Gemini Helium");
    expect(splitChoice(undefined, "gemini-helium-high")).toEqual({ model: "gemini-helium-high", effort: "" });
  });

  it("keeps the effort in use when the new model takes it", () => {
    const codex: Catalog = { ...catalog, models: [model("a", "A", { efforts: ["low", "ultra"], default_effort: "low" })] };
    expect(effortFor(codex, "codex", "a", "ultra")).toBe("ultra");
    expect(effortFor(codex, "codex", "a", "max")).toBe("low");
    expect(effortFor(catalog, "claude", "claude-haiku-4-5", "high")).toBe("");
  });

  it("offers only real models, with the older ones apart", () => {
    const rows = modelRows(catalog, "", "");
    expect(names(rows.top)).toEqual(["Opus 5.5", "Fable 5.2"]);
    expect(names(rows.folded)).toEqual(["Haiku 4.5"]);
    expect(rows.custom).toBeNull();
  });

  it("searches older models too and offers a custom name only when nothing matches", () => {
    expect(names(modelRows(catalog, "haiku", "").folded)).toEqual(["Haiku 4.5"]);
    expect(modelRows(catalog, "haiku", "").custom).toBeNull();
    expect(modelRows(catalog, " claude-next ", "").custom).toBe("claude-next");
    expect(modelRows(undefined, "claude-next", "").custom).toBeNull();
  });

  it("keeps a saved custom model as its own row", () => {
    const rows = modelRows(catalog, "", "claude-next");
    expect(rows.top[0]).toEqual({ value: "claude-next", name: "claude-next", hint: "custom", custom: true });
  });

  it("offers nothing for a CLI that is not installed", () => {
    const missing: Catalog = { models: [], default_efforts: [], source: "missing", problem: "codex was not found on PATH." };
    expect(modelRows(missing, "", "").top).toEqual([]);
  });
});
