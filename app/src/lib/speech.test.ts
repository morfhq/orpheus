import { expect, it } from "vitest";
import { languageOf, spoken } from "./speech";

it("reads the text and not its marks", () => {
  const text = "## Done\n\nI fixed **two** things in `Cart.tsx`, see [the docs](https://x.dev/a/b):\n\n- one_two stays\n- https://www.example.com/long/path?x=1\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |";
  const said = spoken(text, "Code");
  expect(said).toContain("Done\nI fixed two things in Cart.tsx, see the docs:");
  expect(said).toContain("one_two stays\nexample.com\nCode.");
  expect(said).not.toMatch(/[*`#]|const a|---|https/);
});

it("picks the voice by what the text is written in", () => {
  expect(languageOf("I updated the component and the tests pass.")).toBe("en");
  expect(languageOf("Atualizei o componente para que os testes passem.")).toBe("pt");
});
