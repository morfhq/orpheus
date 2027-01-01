import { expect, it } from "vitest";
import { shownTheme } from "./theme";

it("follows the system only when asked, and falls back to dark", () => {
  expect(shownTheme("system", true)).toBe("light");
  expect(shownTheme("system", false)).toBe("dark");
  expect(shownTheme("ember", true)).toBe("ember");
  for (const unknown of [undefined, "", "neon"]) expect(shownTheme(unknown, true)).toBe("dark");
});
