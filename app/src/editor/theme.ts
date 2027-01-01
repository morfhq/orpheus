import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * Zed-inspired colors, which follow the theme of the interface.
 */
export const zedTheme = EditorView.theme(
  {
    "&": {
      color: "var(--text)",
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
      caretColor: "var(--sx-fn)",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--sx-fn)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: "color-mix(in srgb, var(--sx-fn) 22%, transparent)",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--text) 4%, transparent)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--bg)",
      color: "var(--sx-dim)",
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
      backgroundColor: "color-mix(in srgb, var(--text) 4%, transparent)",
      color: "var(--text)",
    },
    ".cm-foldGutter .cm-gutterElement": {
      padding: "0 4px",
      color: "var(--sx-dim)",
    },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
      backgroundColor: "color-mix(in srgb, var(--sx-fn) 16%, transparent)",
      outline: "1px solid color-mix(in srgb, var(--sx-fn) 45%, transparent)",
      borderRadius: "2px",
    },
    ".cm-selectionMatch": {
      backgroundColor: "color-mix(in srgb, var(--sx-type) 14%, transparent)",
    },
    ".cm-searchMatch": {
      backgroundColor: "color-mix(in srgb, var(--sx-type) 22%, transparent)",
      outline: "1px solid color-mix(in srgb, var(--sx-type) 45%, transparent)",
      borderRadius: "2px",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "color-mix(in srgb, var(--sx-fn) 35%, transparent)",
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
      boxShadow: "0 10px 30px var(--shadow)",
      fontFamily: "var(--sans)",
      fontSize: "12px",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "color-mix(in srgb, var(--sx-fn) 22%, transparent)",
      color: "var(--text)",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--del)",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--warn)",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-info": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--sx-fn)",
      textUnderlineOffset: "3px",
    },
    ".cm-diagnostic-error": {
      borderLeft: "3px solid var(--del)",
    },
    ".cm-diagnostic-warning": {
      borderLeft: "3px solid var(--warn)",
    },
    ".cm-diagnostic-info": {
      borderLeft: "3px solid var(--sx-fn)",
    },
  },
  { dark: true },
);

export const zedHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--sx-key)" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "var(--sx-key)" },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: "var(--sx-name)" },
  { tag: [t.propertyName], color: "var(--sx-name)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "var(--sx-fn)" },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "var(--sx-num)" },
  { tag: [t.definition(t.name), t.separator], color: "var(--sx-def)" },
  { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.self, t.namespace], color: "var(--sx-type)" },
  { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "var(--sx-op)" },
  { tag: [t.meta, t.comment], color: "var(--sx-dim)", fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--sx-fn)", textDecoration: "underline" },
  { tag: t.heading, fontWeight: "700", color: "var(--sx-name)" },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: "var(--sx-num)" },
  { tag: [t.processingInstruction, t.string, t.inserted], color: "var(--sx-str)" },
  { tag: t.invalid, color: "var(--text)", backgroundColor: "color-mix(in srgb, var(--del) 35%, transparent)" },
]);

export const zedExtensions = [zedTheme, syntaxHighlighting(zedHighlightStyle)];
