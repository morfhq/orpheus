import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { lineEndingExtensions } from "./CodeEditor";

it("round-trips CRLF and uses it for inserted lines", () => {
  const doc = "one\r\ntwo\r\n";
  const state = EditorState.create({ doc, extensions: lineEndingExtensions(doc) });
  expect(state.sliceDoc()).toBe(doc);
  expect(state.update({ changes: { from: 0, insert: "zero\r\n" } }).state.sliceDoc()).toBe("zero\r\n" + doc);
});
