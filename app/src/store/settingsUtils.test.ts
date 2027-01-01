import { describe, expect, it } from "vitest";
import { defaultEditorPrefs, defaultProviderConfig, mergeProviderConfig, formatArgsLine, parseArgsLine, parseMcpPairs, parseVersionTag } from "./settingsUtils";

describe("settingsUtils", () => {
  it("merges provider config patches atop clean defaults", () => {
    const next = mergeProviderConfig(undefined, "codex", {
      display_name: "Personal",
      command: "/usr/local/bin/codex",
      env: { OPENAI_BASE_URL: "https://api.example.com" },
    });
    expect(next.codex).toEqual({
      ...defaultProviderConfig(),
      display_name: "Personal",
      command: "/usr/local/bin/codex",
      env: { OPENAI_BASE_URL: "https://api.example.com" },
    });
  });

  it("resets editor preferences while keeping open_command and server_path", () => {
    const reset = defaultEditorPrefs({
      open_command: "zed",
      server_path: "/usr/bin/code-server",
      font_family: "Fira Code",
      font_size: 16,
      tab_size: 4,
      insert_spaces: false,
      word_wrap: true,
      relative_line_numbers: true,
      format_on_save: true,
      vim_mode: true,
      imported_from: "Zed",
    });
    expect(reset.open_command).toBe("zed");
    expect(reset.server_path).toBe("/usr/bin/code-server");
    expect(reset.font_family).toBeNull();
    expect(reset.tab_size).toBe(2);
    expect(reset.vim_mode).toBe(false);
  });

  it("extracts version tags and parses CLI args", () => {
    expect(parseVersionTag("2.1.45 (Claude Code)")).toBe("v2.1.45");
    expect(parseVersionTag("codex-cli 0.42.0")).toBe("v0.42.0");
    expect(parseVersionTag("1.6.7")).toBe("v1.6.7");
    expect(parseVersionTag(null)).toBeNull();
    expect(parseArgsLine("  --yolo   --full-auto  ")).toEqual(["--yolo", "--full-auto"]);
  });
});

it("round-trips provider arguments with spaces, quotes and Windows paths", () => {
  const args = ["--config", "C:\\Users\\Me\\Work Profile", '--name="example"', "O'Neill", "$HOME"];
  expect(parseArgsLine(formatArgsLine(args))).toEqual(args);
  expect(parseArgsLine("--config 'my folder' --title=\"a b\"")).toEqual(["--config", "my folder", "--title=a b"]);
  expect(() => parseArgsLine('--title "unfinished')).toThrow();
});

it("preserves MCP values and identifies ambiguous lines before submitting", () => {
  expect(parseMcpPairs("ONE=alpha=1\r\nTWO={{secret:KEY}}\n", false).values)
    .toEqual({ ONE: "alpha=1", TWO: "{{secret:KEY}}" });
  expect(parseMcpPairs("ONE=alpha\n\nONE=two", false)).toEqual({ error: "duplicate", line: 3 });
  expect(parseMcpPairs("X-Key=1\nx-KEY=2", true)).toEqual({ error: "duplicate", line: 2 });
  for (const bad of ["=missing", "no-value", "key value=nospace"]) {
    expect(parseMcpPairs(bad, false)).toEqual({ error: "malformed", line: 1 });
  }
});
