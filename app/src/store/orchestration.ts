// The orchestration canvas without React: who started whom, where each card
// goes, the camera and what is remembered.

import type { Agent, Message } from "../lib/ipc";
import type { View } from "./app";
import { MIN_PANEL } from "./panel";

export type LinkKind = "worker" | "message";

export interface Starter {
  id: string;
  kind: LinkKind;
}

/**
 * Who started the agent: its coordinator, or else the sender of the message that
 * created the session. The core stamps that message before it creates the session,
 * so one sent later, to an agent that already existed, is not a link.
 */
export function starterOf(agent: Agent, messages: Message[]): Starter | null {
  if (agent.parent) return { id: agent.parent, kind: "worker" };
  const first = messages.find((m) => m.to_agent === agent.id && m.created_at <= agent.created_at);
  return first ? { id: first.from_agent, kind: "message" } : null;
}

export interface Branch {
  agent: Agent;
  /** How its parent started it; null on a root. */
  link: LinkKind | null;
  children: Branch[];
}

/**
 * The orchestrations: every tree with a link, and coordinators still on their own.
 * The newest root comes first and children go by age, so no change of state moves a card.
 */
export function orchestrations(agents: Agent[], messages: Message[]): Branch[] {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const received = new Map<string, Message[]>();
  for (const m of messages) {
    if (!byId.has(m.to_agent)) continue;
    const list = received.get(m.to_agent);
    if (list) list.push(m);
    else received.set(m.to_agent, [m]);
  }
  // A starter that is not loaded was archived: what it started becomes a root.
  const starters = new Map<string, Starter>();
  for (const a of agents) {
    const starter = starterOf(a, received.get(a.id) ?? []);
    if (starter && byId.has(starter.id)) starters.set(a.id, starter);
  }
  // A link that leads back to its own agent is dropped, or the tree would never end.
  for (const a of agents) {
    const seen = new Set<string>();
    let at = starters.get(a.id)?.id;
    while (at && at !== a.id && !seen.has(at)) {
      seen.add(at);
      at = starters.get(at)?.id;
    }
    if (at === a.id) starters.delete(a.id);
  }
  const children = new Map<string, Agent[]>();
  for (const a of agents) {
    const starter = starters.get(a.id);
    if (starter) children.set(starter.id, [...(children.get(starter.id) ?? []), a]);
  }
  const grow = (agent: Agent): Branch => ({
    agent,
    link: starters.get(agent.id)?.kind ?? null,
    children: (children.get(agent.id) ?? []).sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id)).map(grow),
  });
  return agents
    .filter((a) => !starters.has(a.id) && (a.coordinator || children.has(a.id)))
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))
    .map(grow);
}

/** A tree's agents, each one before what it started. */
export const agentsIn = (branch: Branch): Agent[] => [branch.agent, ...branch.children.flatMap(agentsIn)];

export const CARD = { w: 260, h: 120 };
const GAP = { column: 28, level: 76, wrap: 48, tree: 88 };
/** More workers than this go on to another row. */
const ROW = 4;

export interface Point {
  x: number;
  y: number;
}

export type Positions = Record<string, Point>;

export interface Edge {
  from: string;
  to: string;
  kind: LinkKind;
  /** The line between the two cards, drawn from `from` to `to`. */
  path: string;
}

export interface Box extends Point {
  w: number;
  h: number;
}

export interface Layout {
  positions: Positions;
  edges: Edge[];
  /** What holds every card. */
  bounds: Box;
}

const STEP = CARD.w + GAP.column;
const bottomOf = (p: Point): Point => ({ x: p.x + CARD.w / 2, y: p.y + CARD.h });
const topOf = (p: Point): Point => ({ x: p.x + CARD.w / 2, y: p.y });

/** How many children go side by side: many workers with none of their own wrap. */
function columnsOf(branch: Branch): number {
  const n = branch.children.length;
  return n > ROW && branch.children.every((c) => !c.children.length) ? Math.ceil(n / Math.ceil(n / ROW)) : n;
}

function sizeOf(branch: Branch): { w: number; h: number } {
  const n = branch.children.length;
  if (!n) return { w: CARD.w, h: CARD.h };
  const columns = columnsOf(branch);
  const sizes = branch.children.map(sizeOf);
  const rows = Math.ceil(n / columns);
  return {
    w: rows > 1 ? columns * STEP - GAP.column : sizes.reduce((sum, s) => sum + s.w + GAP.column, -GAP.column),
    h: CARD.h + GAP.level + (rows > 1 ? rows * (CARD.h + GAP.wrap) - GAP.wrap : Math.max(...sizes.map((s) => s.h))),
  };
}

/**
 * Roots on top and what they started below, each parent centred on its children.
 * Every root is on the same vertical line, and the trees stack up from the oldest,
 * which stays at the bottom: a new orchestration goes above the others without
 * moving them. `moved` wins over the automatic place.
 */
export function layout(trees: Branch[], moved: Positions = {}): Layout {
  const positions: Positions = {};
  const links: (Omit<Edge, "path"> & { bends: Point[] })[] = [];
  /** Places a branch around the middle `x`, from `y` down. */
  const place = (branch: Branch, x: number, y: number) => {
    positions[branch.agent.id] = { x: x - CARD.w / 2, y };
    const kids = branch.children;
    if (!kids.length) return;
    const columns = columnsOf(branch);
    const top = y + CARD.h + GAP.level;
    const bus = top - GAP.level / 2;
    const link = (child: Branch, bends: Point[]) => links.push({ from: branch.agent.id, to: child.agent.id, kind: child.link ?? "message", bends });
    if (columns === kids.length) {
      let left = x - sizeOf(branch).w / 2;
      for (const child of kids) {
        const { w } = sizeOf(child);
        const middle = left + w / 2;
        link(child, [{ x, y: bus }, { x: middle, y: bus }]);
        place(child, middle, top);
        left += w + GAP.column;
      }
      return;
    }
    // The line to a lower row goes down between the cards of the rows above.
    const gutter = x - (columns * STEP) / 2;
    kids.forEach((child, i) => {
      const row = Math.floor(i / columns);
      const inRow = Math.min(columns, kids.length - row * columns);
      const middle = x + ((i % columns) - (inRow - 1) / 2) * STEP;
      const at = top + row * (CARD.h + GAP.wrap);
      if (!row) link(child, [{ x, y: bus }, { x: middle, y: bus }]);
      else {
        const lane = gutter + Math.round((middle - gutter) / STEP) * STEP;
        const turn = at - GAP.wrap / 2;
        link(child, [{ x, y: bus }, { x: lane, y: bus }, { x: lane, y: turn }, { x: middle, y: turn }]);
      }
      place(child, middle, at);
    });
  };
  let bottom = 0;
  for (const tree of [...trees].reverse()) {
    const top = bottom - sizeOf(tree).h;
    place(tree, 0, top);
    bottom = top - GAP.tree;
  }
  for (const id of Object.keys(positions)) if (moved[id]) positions[id] = moved[id];
  const edges = links.map(({ bends, ...edge }): Edge => {
    const [from, to] = [bottomOf(positions[edge.from]), topOf(positions[edge.to])];
    const path = moved[edge.from] || moved[edge.to] ? between(from, to) : elbows([from, ...bends, to]);
    return { ...edge, path };
  });
  return { positions, edges, bounds: boundsOf(Object.values(positions)) };
}

function boundsOf(points: Point[]): Box {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...points.map((p) => p.x));
  const y = Math.min(...points.map((p) => p.y));
  return {
    x,
    y,
    w: Math.max(...points.map((p) => p.x)) + CARD.w - x,
    h: Math.max(...points.map((p) => p.y)) + CARD.h - y,
  };
}

/** From the bottom of a card to the top of another, wherever they were dragged to. */
function between(from: Point, to: Point): string {
  if (to.y - from.y >= GAP.wrap) {
    const y = (from.y + to.y) / 2;
    return elbows([from, { x: from.x, y }, { x: to.x, y }, to]);
  }
  const bend = Math.max(60, Math.abs(to.y - from.y) / 2);
  return `M${from.x} ${from.y}C${from.x} ${from.y + bend} ${to.x} ${to.y - bend} ${to.x} ${to.y}`;
}

const CORNER = 10;

/** Straight stretches with rounded corners. */
export function elbows(points: Point[]): string {
  const far = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const all = points.filter((p, i) => !i || far(points[i - 1], p) > 0.5);
  let path = `M${all[0].x} ${all[0].y}`;
  for (let i = 1; i < all.length - 1; i++) {
    const [a, b, c] = [all[i - 1], all[i], all[i + 1]];
    const r = Math.min(CORNER, far(a, b) / 2, far(b, c) / 2);
    const near = (p: Point) => `${b.x + ((p.x - b.x) / far(b, p)) * r} ${b.y + ((p.y - b.y) / far(b, p)) * r}`;
    path += `L${near(a)}Q${b.x} ${b.y} ${near(c)}`;
  }
  const end = all[all.length - 1];
  return `${path}L${end.x} ${end.y}`;
}

/** What is seen going from one card to another. */
export type Cargo = "task" | "report" | "failed" | "question" | "reply" | "note";

export interface Flight {
  key: string;
  from: string;
  to: string;
  cargo: Cargo;
}

/** Older news is not shown as if it were happening now. */
const FRESH = 10_000;

const cargoOf = (m: Message): Cargo =>
  m.kind === "worker_done" ? (m.subject === "failed" ? "failed" : "report")
  : m.kind === "escalation" ? "failed"
  : m.kind === "handoff" ? "task"
  : m.kind;

/** What left since the last look: the tasks of new links and the messages after `last`. */
export function departures(edges: Edge[], known: Set<string>, messages: Message[], last: number, positions: Positions, now: number): Flight[] {
  const started = edges.filter((e) => !known.has(e.to));
  // The message that created a session is its task: it goes once.
  const fresh = messages.filter(
    (m) => m.id > last && now - m.created_at < FRESH && positions[m.from_agent] && positions[m.to_agent] && !started.some((e) => e.to === m.to_agent),
  );
  return [
    ...started.map((e): Flight => ({ key: `start-${e.to}`, from: e.from, to: e.to, cargo: "task" })),
    ...fresh.map((m): Flight => ({ key: `message-${m.id}`, from: m.from_agent, to: m.to_agent, cargo: cargoOf(m) })),
  ];
}

/** The way of a flight: along their line, backwards when it goes up, or over the cards when nothing links them. */
export function wayOf(flight: Pick<Flight, "from" | "to">, edges: Edge[], positions: Positions): { path: string; back: boolean; loose: boolean } | null {
  const edge = edges.find((e) => (e.from === flight.from && e.to === flight.to) || (e.from === flight.to && e.to === flight.from));
  if (edge) return { path: edge.path, back: edge.from !== flight.from, loose: false };
  if (!positions[flight.from] || !positions[flight.to]) return null;
  const [a, b] = [topOf(positions[flight.from]), topOf(positions[flight.to])];
  const y = Math.min(a.y, b.y) - 50;
  return { path: `M${a.x} ${a.y}C${a.x} ${y} ${b.x} ${y} ${b.x} ${b.y}`, back: false, loose: true };
}

/** Where the canvas is drawn: `screen = world * scale + (x, y)`. */
export interface Camera extends Point {
  scale: number;
}

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 2;
const PADDING = 40;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Everything in view, centred and never enlarged. What still does not fit shows its top left. */
export function fit(w: number, h: number, bounds: Box): Camera {
  const scale = clamp(Math.min((w - PADDING * 2) / (bounds.w || 1), (h - PADDING * 2) / (bounds.h || 1)), MIN_SCALE, 1);
  const start = (room: number, size: number) => Math.max(PADDING, (room - size * scale) / 2);
  return { scale, x: start(w, bounds.w) - bounds.x * scale, y: start(h, bounds.h) - bounds.y * scale };
}

/** Zooms by `factor`, keeping what is under (x, y) in its place. */
export function zoomAt(cam: Camera, x: number, y: number, factor: number): Camera {
  const scale = clamp(cam.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / cam.scale;
  return { scale, x: x - (x - cam.x) * k, y: y - (y - cam.y) * k };
}

/** The zoom of a wheel event: a mouse notch is one clear step, a trackpad's small deltas add up. */
export function wheelFactor(e: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">): number {
  const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
  // A pinch arrives as Ctrl and the wheel, with much smaller deltas.
  const small = e.ctrlKey && Math.abs(pixels) < 50;
  return Math.exp(-clamp(pixels, -150, 150) * (small ? 0.01 : 0.0018));
}

/** The camera moved just enough to show the whole card at `at`. */
export function reveal(cam: Camera, w: number, h: number, at: Point): Camera {
  const margin = 16;
  const shift = (start: number, size: number, room: number) =>
    start < margin ? margin - start : start + size > room - margin ? Math.max(margin - start, room - margin - start - size) : 0;
  return {
    ...cam,
    x: cam.x + shift(at.x * cam.scale + cam.x, CARD.w * cam.scale, w),
    y: cam.y + shift(at.y * cam.scale + cam.y, CARD.h * cam.scale, h),
  };
}

/** The stored places, without anything unusable. */
export function parsePositions(stored: string | null): Positions {
  let value: unknown;
  try {
    value = JSON.parse(stored ?? "{}");
  } catch {
    // Not JSON: start over.
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Positions = {};
  for (const [id, at] of Object.entries(value as Record<string, Partial<Point> | null>)) {
    if (Number.isFinite(at?.x) && Number.isFinite(at?.y)) out[id] = { x: at!.x!, y: at!.y! };
  }
  return out;
}

/** The places of the agents that still exist; the same object when none is gone. */
export function prune(moved: Positions, agents: Record<string, unknown>): Positions {
  const kept = Object.entries(moved).filter(([id]) => id in agents);
  return kept.length === Object.keys(moved).length ? moved : Object.fromEntries(kept);
}

export const DEFAULT_WIDTH = 460;

export function parseWidth(stored: string | null): number {
  const width = Number(stored);
  return Number.isFinite(width) && width >= MIN_PANEL ? width : DEFAULT_WIDTH;
}

const POSITIONS_KEY = "orpheus.orchestration.places";
const WIDTH_KEY = "orpheus.orchestration.width";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Places and sizes are only a convenience.
  }
}

export const loadPositions = () => parsePositions(read(POSITIONS_KEY));
export const savePositions = (moved: Positions) => write(POSITIONS_KEY, JSON.stringify(moved));
export const loadWidth = () => parseWidth(read(WIDTH_KEY));
export const saveWidth = (width: number) => write(WIDTH_KEY, String(width));

/** The agent a view has open, on its own screen or beside the canvas. */
const agentOn = (view: View): string | undefined =>
  view.name === "agent" ? view.id : view.name === "orchestration" ? view.agent : undefined;

/** The agent that stops being on screen when one view replaces the other. */
export function agentLeft(from: View, to: View): string | undefined {
  const id = agentOn(from);
  // Going to the queue may be going to review this very agent.
  if (to.name === "queue") return undefined;
  return id === agentOn(to) ? undefined : id;
}
