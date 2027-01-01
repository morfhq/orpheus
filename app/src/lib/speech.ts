// Reading a reply aloud: with the browser's voice on a phone, with the system's on the desktop.

import { api } from "./ipc";

/** What is worth hearing of a Markdown text. */
export function spoken(markdown: string, code: string): string {
  return markdown
    .replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, `${code}.`)
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*/g, "$1")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.|#{1,6}|>)\s+/gm, "")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s*\|\s*/g, ", ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Of the two Orpheus speaks, the one a reply is most likely in. */
export function languageOf(text: string): "en" | "pt" {
  const count = (words: RegExp) => text.match(words)?.length ?? 0;
  return count(/\b(?:de|que|para|com|uma?|os|as|do|da|em)\b|[ãõç]/gi) > count(/\b(?:the|and|of|to|is|in|it|for|with|this)\b/gi) ? "pt" : "en";
}

const browserVoice = () => "__ORPHEUS_WEB__" in window && "speechSynthesis" in window;

/** Ends when the text was said or stopped. */
export function speak(text: string): Promise<void> {
  const language = languageOf(text);
  if (!browserVoice()) return api.speak(text, language);
  speechSynthesis.cancel();
  return new Promise((done, fail) => {
    const said = new SpeechSynthesisUtterance(text);
    said.lang = language === "pt" ? "pt-BR" : "en-US";
    said.onend = () => done();
    said.onerror = (e) => (e.error === "canceled" || e.error === "interrupted" ? done() : fail(e.error));
    speechSynthesis.speak(said);
  });
}

export function hush(): void {
  if (browserVoice()) speechSynthesis.cancel();
  else void api.hush().catch(() => {});
}
