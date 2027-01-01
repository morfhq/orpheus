import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, LanguageDescription, indentUnit } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { lintGutter, lintKeymap, setDiagnostics } from "@codemirror/lint";
import { vim } from "@replit/codemirror-vim";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import type { EditorSettings, LintDiagnostic } from "../lib/ipc";
import { useApp } from "../store/app";
import { fileBadge, instantLint, toCodeMirrorDiagnostics } from "../editor/lint";
import { zedExtensions } from "../editor/theme";

export function lineEndingExtensions(value: string) {
  return value.includes("\r\n") ? [EditorState.lineSeparator.of("\r\n")] : [];
}

export interface CodeEditorHandle {
  goTo: (line: number, col?: number) => void;
  focus: () => void;
}

interface Props {
  path: string;
  value: string;
  diagnostics: LintDiagnostic[];
  onChange: (value: string) => void;
  onInstantDiagnostics: (diags: LintDiagnostic[]) => void;
  onCursor: (pos: { line: number; col: number }) => void;
  onLanguage: (language: string) => void;
  onSave: () => void;
  onQuickOpen: () => void;
}

/**
 * CodeMirror 6 wrapper with async syntax support for all languages in
 * `@codemirror/language-data`, Zed One Dark styling, and live + backend linting.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(
  { path, value, diagnostics, onChange, onInstantDiagnostics, onCursor, onLanguage, onSave, onQuickOpen },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const prefsCompartment = useRef(new Compartment());
  const prefs = useApp((s) => s.settings.editor);

  const callbacks = useRef({ onChange, onInstantDiagnostics, onCursor, onLanguage, onSave, onQuickOpen, path });
  callbacks.current = { onChange, onInstantDiagnostics, onCursor, onLanguage, onSave, onQuickOpen, path };

  useImperativeHandle(ref, () => ({
    goTo(line: number, col = 1) {
      const view = viewRef.current;
      if (!view) return;
      const targetLine = Math.min(Math.max(1, line), view.state.doc.lines);
      const lineInfo = view.state.doc.line(targetLine);
      const anchor = Math.min(lineInfo.from + Math.max(0, col - 1), lineInfo.to);
      view.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: "center" }),
      });
      view.focus();
    },
    focus() {
      viewRef.current?.focus();
    },
  }));

  // Mount CodeMirror once per active editor container.
  useEffect(() => {
    const parent = hostRef.current;
    if (!parent) return;

    const customKeys = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          callbacks.current.onSave();
          return true;
        },
      },
      {
        key: "Mod-p",
        run: () => {
          callbacks.current.onQuickOpen();
          return true;
        },
      },
    ]);

    const extensions: Extension[] = [
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      ...lineEndingExtensions(value),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      lintGutter(),
      customKeys,
      keymap.of([
        indentWithTab,
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
      ]),
      zedExtensions,
      prefsCompartment.current.of(buildPrefsExtensions(prefs)),
      langCompartment.current.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const text = update.state.sliceDoc();
          callbacks.current.onChange(text);
          callbacks.current.onInstantDiagnostics(instantLint(text, callbacks.current.path));
        }
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          callbacks.current.onCursor({ line: line.number, col: head - line.from + 1 });
        }
      }),
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent,
    });
    viewRef.current = view;

    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    callbacks.current.onCursor({ line: line.number, col: head - line.from + 1 });
    callbacks.current.onInstantDiagnostics(instantLint(value, path));

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [path]);

  // Keep external reloads (e.g. Refresh from disk) in sync without clobbering edits.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.sliceDoc();
    if (cur !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      });
      callbacks.current.onInstantDiagnostics(instantLint(value, path));
    }
  }, [value, path]);

  // Resolve and load syntax highlighting for any well-known language on file change.
  useEffect(() => {
    let cancelled = false;
    const fallback = fileBadge(path).language;
    const desc = LanguageDescription.matchFilename(languages, path);
    if (!desc) {
      callbacks.current.onLanguage(fallback);
      viewRef.current?.dispatch({ effects: langCompartment.current.reconfigure([]) });
      return;
    }
    callbacks.current.onLanguage(desc.name);
    desc
      .load()
      .then((support) => {
        if (!cancelled && viewRef.current) {
          viewRef.current.dispatch({ effects: langCompartment.current.reconfigure(support) });
        }
      })
      .catch(() => {
        if (!cancelled) callbacks.current.onLanguage(fallback);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  // Keep user's imported / customized editor preferences live without remounting.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: prefsCompartment.current.reconfigure(buildPrefsExtensions(prefs)),
    });
  }, [prefs]);

  // Push merged instant + workspace linter diagnostics into CodeMirror.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const mapped = toCodeMirrorDiagnostics(view.state.doc, diagnostics);
    view.dispatch(setDiagnostics(view.state, mapped));
  }, [diagnostics]);

  return <div ref={hostRef} className="zed-cm-host" />;
});

function buildPrefsExtensions(prefs: EditorSettings): Extension[] {
  const tab = Math.min(8, Math.max(1, prefs.tab_size ?? 2));
  const spaces = prefs.insert_spaces ?? true;
  const fontSize = Math.min(28, Math.max(10, prefs.font_size ?? 13));
  const fontFamily = prefs.font_family?.trim() ? `"${prefs.font_family.trim()}", var(--font-mono)` : "var(--font-mono)";
  const relative = Boolean(prefs.relative_line_numbers);

  const exts: Extension[] = [
    EditorState.tabSize.of(tab),
    indentUnit.of(spaces ? " ".repeat(tab) : "\t"),
    EditorView.theme({
      "&": { fontSize: `${fontSize}px`, fontFamily },
      ".cm-scroller": { fontFamily },
    }),
    lineNumbers(
      relative
        ? {
            formatNumber: (lineNo, state) => {
              const cursorLine = state.doc.lineAt(state.selection.main.head).number;
              return lineNo === cursorLine ? String(lineNo) : String(Math.abs(lineNo - cursorLine));
            },
          }
        : undefined,
    ),
  ];

  if (prefs.word_wrap) exts.push(EditorView.lineWrapping);
  if (prefs.vim_mode) exts.push(vim());
  return exts;
}
