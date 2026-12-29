import { describe, expect, it } from "vitest";
import { commandsOf, completed, filterCommands, slashQuery } from "./slash";

const skills = [
  { name: "code-review", description: "Reviews" },
  { name: "review-docs", description: "Docs" },
  { name: "init", description: "A skill with a basic name" },
];
const names = (draft: string) => filterCommands(commandsOf("claude", skills), draft).map((c) => c.name);

describe("slash menu", () => {
  it("opens only on a slash that starts the message", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/Com")).toBe("com");
    for (const draft of ["", "a /x", " /x", "/compact ", "/a\nb"]) expect(slashQuery(draft)).toBeNull();
    expect(names("hello")).toEqual([]);
  });

  it("filters by name, what starts with it first", () => {
    expect(names("/")).toEqual(["clear", "compact", "init", "code-review", "review-docs"]);
    expect(names("/review")).toEqual(["review-docs", "code-review"]);
    expect(names("/zzz")).toEqual([]);
  });

  it("completes with room for the arguments", () => {
    expect(completed({ name: "compact" })).toBe("/compact ");
  });

  it("offers nothing to the kinds without a chat", () => {
    expect(commandsOf("codex", [])).toEqual([]);
    expect(commandsOf("shell", [])).toEqual([]);
  });
});
