import { expect, it } from "vitest";
import { appendPrompt, claimPrompt, composer } from "./composer";

it("keeps prompts, file paths and issues per project, preserving newer edits after launch", () => {
  const a = composer('["new","atlas"]');
  const b = composer('["new","ticket"]');
  a.write("check @src/checkout.tsx");
  a.link({ number: 4, url: "issue" });
  expect(b.read()).toEqual({ prompt: "" });
  const sent = a.read();
  a.write(text => appendPrompt(text, "also test"));
  a.clear(sent);
  expect(a.read()).toEqual({ prompt: "check @src/checkout.tsx\n\nalso test", issue: sent.issue });
  b.write("other");
  a.clear(a.read());
  expect(a.read().prompt).toBe("");
  expect(b.read().prompt).toBe("other");
});

it("moves a folderless prompt once without replacing an existing prompt", () => {
  composer('["new",""]').write("new idea");
  composer('["new","repo"]').write("original");
  claimPrompt("repo");
  claimPrompt("other");
  expect(composer('["new","repo"]').read().prompt).toBe("original\n\nnew idea");
  expect(composer('["new","other"]').read().prompt).toBe("");
});
