import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { buildTree, fileBadge, fuzzyFilter, instantLint, toCodeMirrorDiagnostics } from "./lint";

describe("fileBadge", () => {
  it("identifies common languages and special filenames", () => {
    expect(fileBadge("src/main.rs").language).toBe("Rust");
    expect(fileBadge("src/App.tsx").language).toBe("TSX");
    expect(fileBadge("scripts/deploy.sh").language).toBe("Shell");
    expect(fileBadge("Dockerfile").language).toBe("Dockerfile");
    expect(fileBadge("Cargo.toml").language).toBe("TOML");
  });
});

describe("buildTree", () => {
  it("groups files by folder, sorts dirs first, and propagates git status", () => {
    const tree = buildTree([
      { path: "README.md", status: null },
      { path: "src/main.rs", status: "M" },
      { path: "src/lib/util.rs", status: null },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["src", "README.md"]);
    expect(tree[0]!.dir).toBe(true);
    expect(tree[0]!.status).toBe("M");
    expect(tree[0]!.children.map((n) => n.name)).toEqual(["lib", "main.rs"]);
  });
});

describe("fuzzyFilter", () => {
  it("ranks basename prefix matches ahead of deep substring matches", () => {
    const files = [
      { path: "src/components/OldEditorPanel.tsx", status: null },
      { path: "src/components/EditorView.tsx", status: "M" },
      { path: "crates/core/src/hub/editor.rs", status: null },
    ];
    const results = fuzzyFilter(files, "editorv");
    expect(results[0]?.path).toBe("src/components/EditorView.tsx");
  });
});

describe("instantLint", () => {
  it("reports JSON parse errors with line and column", () => {
    const diags = instantLint('{\n  "a": 1,\n  "b": \n}', "package.json");
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[0]!.severity).toBe("error");
    expect(diags[0]!.source).toBe("json");
  });

  it("detects merge conflict markers across any file", () => {
    const diags = instantLint("fn main() {}\n<<<<<<< HEAD\nlet x = 1;\n=======\nlet x = 2;\n>>>>>>> branch\n", "main.rs");
    expect(diags.filter((d) => d.code === "conflict-marker")).toHaveLength(3);
  });

  it("detects unbalanced braces while ignoring braces in strings and comments", () => {
    const valid = instantLint('fn main() { let s = "{not unmatched}"; // }\n }', "main.rs");
    expect(valid).toEqual([]);

    const broken = instantLint("function f() {\n  if (true) {\n    return 1;\n}\n", "index.ts");
    expect(broken).toHaveLength(1);
    expect(broken[0]!.code).toBe("unclosed-delimiter");
  });

  it("detects YAML tabs and malformed TOML headers", () => {
    const yaml = instantLint("name: test\n\tbad: 1\n", "config.yml");
    expect(yaml[0]?.code).toBe("no-tabs");

    const toml = instantLint("[broken\nkey = 1\n", "Cargo.toml");
    expect(toml[0]?.code).toBe("table-header");
  });

  it("maps diagnostics onto CodeMirror document offsets safely", () => {
    const doc = Text.of(["const x = 1;", "const y = 2;"]);
    const mapped = toCodeMirrorDiagnostics(doc, [
      { line: 2, col: 7, end_line: 2, end_col: 8, severity: "warning", message: "unused", source: "oxlint", code: "no-unused-vars" },
    ]);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]!.from).toBe(19);
    expect(mapped[0]!.source).toBe("oxlint (no-unused-vars)");
  });
});
