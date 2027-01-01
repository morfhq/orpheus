// Where the queue is, and how acting on an item moves it on.

import { create } from "zustand";
import type { Agent } from "../lib/ipc";
import { useApp } from "./app";
import { queueOf } from "./board";
import { nextItem } from "./queue";

export const useQueue = create<{
  /** Keys of the items acted on: they are gone before the daemon says so. */
  handled: string[];
  /** The order while the item on screen was still in it. */
  order: string[];
}>(() => ({ handled: [], order: [] }));

export const waitingIn = (agents: Record<string, Agent>, handled: string[]) =>
  queueOf(Object.values(agents)).filter((i) => !handled.includes(i.key));

export function queueCounts(agents: Record<string, Agent>, handled: string[]) {
  const waiting = waitingIn(agents, handled);
  const questions = waiting.filter(i => i.kind === "needs").length;
  return { questions, reviews: waiting.length - questions, total: waiting.length };
}

const show = (id: string | undefined) => useApp.setState({ view: { name: "queue", id }, menu: null });

const waitingIds = () => waitingIn(useApp.getState().agents, useQueue.getState().handled).map((i) => i.id);

/** Skips to the next item. Nothing is marked as seen. */
export function goNext() {
  const { view } = useApp.getState();
  if (view.name === "queue") show(nextItem(useQueue.getState().order, waitingIds(), view.id));
}

/** A note, a message or a diff comment that is not sent yet. */
function writing(id: string): boolean {
  const box = useApp.getState().chats[id];
  return !!box?.draft.trim() || !!box?.files.length || !!document.querySelector("[data-draft]");
}

/**
 * The user answered, sent or merged something of an agent: the queue moves on if
 * that agent is on screen. `question` is the one that was answered.
 */
export function acted(agentId: string, question?: string) {
  const { view, agents } = useApp.getState();
  if (view.name !== "queue" || !view.id) return;
  const agent = agents[agentId];
  if (view.id !== agentId && view.id !== agent?.race) return;
  // It already asks something else: the new question takes this item's place.
  if (question && agent?.question && agent.question.id !== question) return;
  const item = waitingIn(agents, useQueue.getState().handled).find((i) => i.id === view.id);
  if (item && (!question || item.agent.question?.id === question)) useQueue.setState((s) => ({ handled: [...s.handled, item.key] }));
  if (writing(agentId)) return;
  show(nextItem(useQueue.getState().order, waitingIds().filter((id) => id !== view.id), view.id));
}
