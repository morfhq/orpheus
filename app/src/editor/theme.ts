import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * Zed-inspired One Dark theme calibrated to Orpheus's dark surfaces (`#0c0c0c` / `#131313`).
 */
export const zedTheme = EditorView.theme(
  {
    "&": {
      color: "#e5e7eb",
      backgroundColor: "var(--bg)",
      height: "100%",
      fontSize: "13px",
      fontFamily: "var(--font-mono)",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-mono)",
      lineHeight: "1.6",
    },
    ".cm-content": {
      padding: "10px 0 64px 0",
      caretColor: "#61afef",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#61afef",
      borderLeftWidth: "2px",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "rgba(97, 175, 239, 0.22)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.035)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--bg)",
      color: "#525866",
      border: "none",
      paddingRight: "6px",
      userSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 12px",
      minWidth: "42px",
      fontSize: "12px",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(255, 255, 255, 0.035)",
      color: "#d1d5db",
    },
    ".cm-foldGutter .cm-gutterElement": {
      padding: "0 4px",
      color: "#6b7280",
    },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
      backgroundColor: "rgba(97, 175, 239, 0.16)",
      outline: "1px solid rgba(97, 175, 239, 0.45)",
      borderRadius: "2px",
    },
    ".cm-selectionMatch": {
      backgroundColor: "rgba(229, 192, 123, 0.14)",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(229, 192, 123, 0.22)",
      outline: "1px solid rgba(229, 192, 123, 0.45)",
      borderRadius: "2px",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(97, 175, 239, 0.35)",
    },
    ".cm-panels": {
      backgroundColor: "var(--s1)",
      color: "var(--text)",
      borderColor: "var(--line)",
    },
    ".cm-panels.cm-panels-top": {
      borderBottom: "1px solid var(--line)",
    },
    ".cm-panel.cm-search": {
      padding: "8px 12px",
      fontFamily: "var(--sans)",
      fontSize: "12px",
    },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": {
      fontFamily: "var(--sans)",
      fontSize: "12px",
      borderRadius: "5px",
    },
    ".cm-panel.cm-search input": {
      background: "var(--bg)",
      color: "var(--text)",
      border: "1px solid var(--line-2)",
      padding: "4px 8px",
    },
    ".cm-panel.cm-search button": {
      background: "var(--s2)",
      color: "var(--text)",
      border: "1px solid var(--line)",
      padding: "4px 8px",
    },
    ".cm-tooltip": {
      backgroundColor: "var(--s1)",
      border: "1px solid var(--line-2)",
      borderRadius: "6px",
      color: "var(--text)",
      boxShadow: "0 10px 30px rgba(0, 0, 0, 0.55)",
      fontFamily: "var(--sans)",
      fontSize: "12px",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "rgba(97, 175, 239, 0.22)",
      color: "#fff",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy #ef4444",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy #f59e0b",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-info": {
      backgroundImage: "none",
      textDecoration: "underline wavy #60a5fa",
      textUnderlineOffset: "3px",
    },
    ".cm-diagnostic-error": {
      borderLeft: "3px solid #ef4444",
    },
    ".cm-diagnostic-warning": {
      borderLeft: "3px solid #f59e0b",
    },
    ".cm-diagnostic-info": {
      borderLeft: "3px solid #60a5fa",
    },
  },
  { dark: true },
);

export const zedHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "#c678dd" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "#c678dd" },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: "#e06c75" },
  { tag: [t.propertyName], color: "#e06c75" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "#61afef" },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "#d19a66" },
  { tag: [t.definition(t.name), t.separator], color: "#abb2bf" },
  { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.self, t.namespace], color: "#e5c07b" },
  { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "#56b6c2" },
  { tag: [t.meta, t.comment], color: "#6b7280", fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "#61afef", textDecoration: "underline" },
  { tag: t.heading, fontWeight: "700", color: "#e06c75" },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: "#d19a66" },
  { tag: [t.processingInstruction, t.string, t.inserted], color: "#98c379" },
  { tag: t.invalid, color: "#ffffff", backgroundColor: "rgba(239, 68, 68, 0.35)" },
]);

export const zedExtensions = [zedTheme, syntaxHighlighting(zedHighlightStyle)];
