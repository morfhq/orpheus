import type { Agent } from "../lib/ipc";
import { queueCounts, waitingIn } from "./queueState";
import { describe, expect, it } from "vitest";
import { answerKeyAllowed, nextItem, nextUnviewed, splitPatch, stillViewed } from "./queue";

describe("next item", () => {
  const all = ["a", "b", "c"];

  it("goes past the current one and wraps around", () => {
    expect(nextItem(all, all, "a")).toBe("b");
    expect(nextItem(all, all, "c")).toBe("a");
    expect(nextItem(["a"], ["a"], "a")).toBe("a");
  });

  it("follows the former order when the current one is gone", () => {
    expect(nextItem(all, ["a", "c"], "b")).toBe("c");
    expect(nextItem(all, ["a", "b"], "c")).toBe("a");
    expect(nextItem(all, [], "b")).toBeUndefined();
    expect(nextItem([], ["x"], "b")).toBe("x");
  });
});

describe("answer keys", () => {
  it("are ignored for 400 ms and while held down", () => {
    expect(answerKeyAllowed(false, 1000, 1399)).toBe(false);
    expect(answerKeyAllowed(false, 1000, 1400)).toBe(true);
    expect(answerKeyAllowed(true, 1000, 5000)).toBe(false);
  });
});

describe("viewed files", () => {
  const patch = (b: string) => `diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b.ts b/b.ts\n@@ -1 +1 @@\n-x\n+${b}\n`;

  it("are no longer viewed once their patch changes, even with the same counts", () => {
    const viewed = Object.fromEntries(splitPatch(patch("y")));
    expect(Object.keys(stillViewed(viewed, splitPatch(patch("y"))))).toEqual(["a.ts", "b.ts"]);
    expect(Object.keys(stillViewed(viewed, splitPatch(patch("z"))))).toEqual(["a.ts"]);
  });

  it("are passed over when going to the next one", () => {
    expect(nextUnviewed(["a", "b", "c"], { b: "" }, "a")).toBe("c");
    expect(nextUnviewed(["a", "b", "c"], { b: "", c: "" }, "c")).toBe("a");
    expect(nextUnviewed(["a", "b"], { a: "", b: "" }, "a")).toBe("a");
  });
});

it("counts grouped reviews once and removes handled items from the same queue as the badge", () => {
  const a = { id: "a", state: "done", added: 1, race: "race" } as Agent;
  const b = { ...a, id: "b" };
  const q = { id: "q", state: "needs_you" } as Agent;
  const agents = { a, b, q };
  const [question, review] = waitingIn(agents, []);
  expect(queueCounts(agents, [])).toEqual({ questions: 1, reviews: 1, total: 2 });
  expect(queueCounts(agents, [question.key])).toEqual({ questions: 0, reviews: 1, total: 1 });
  expect(queueCounts(agents, [question.key, review.key]).total).toBe(0);
});
