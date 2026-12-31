/**
 * The Sessions map's layout: a small force simulation. Every session is
 * pulled to the work it shares with others (or to its Project), and all of
 * them push apart. Pure and repeatable: the same sessions land in the same
 * places, and a node that was there before starts where it stood, so a
 * refresh never throws the map around.
 */
import type { SessionRow } from "../contract/operator.ts";

export interface MapNode { id: string; kind: "project" | "work" | "session"; label: string; r: number; x: number; y: number; sessions: number; row?: SessionRow }
export interface MapLink { a: string; b: string; length: number }
export interface SessionMap { nodes: MapNode[]; links: MapLink[]; box: { x: number; y: number; w: number; h: number } }

/** Dots drawn at once; the newest come first. */
export const MAP_LIMIT = 600;
/** How far one dot pushes another. */
const CELL = 60;

export function sessionMap(rows: SessionRow[], tie: "work" | "project", opts: { titleOf: (slug: string) => string; radius: (row: SessionRow) => number; before?: ReadonlyMap<string, { x: number; y: number }> }): SessionMap {
  const nodes = new Map<string, MapNode>();
  const links: MapLink[] = [];
  const add = (id: string, make: () => Omit<MapNode, "id" | "x" | "y" | "sessions">) => {
    let node = nodes.get(id);
    if (!node) {
      // New nodes start on a widening spiral, so nothing needs chance.
      const n = nodes.size;
      const at = opts.before?.get(id) ?? { x: Math.cos(n * 2.4) * 14 * Math.sqrt(n), y: Math.sin(n * 2.4) * 14 * Math.sqrt(n) };
      nodes.set(id, node = { id, ...make(), x: at.x, y: at.y, sessions: 0 });
    }
    node.sessions += 1;
    return node;
  };
  for (const row of rows.slice(0, MAP_LIMIT)) {
    const project = `project:${row.project}`;
    add(project, () => ({ kind: "project", label: opts.titleOf(row.project), r: 14 }));
    add(row.id, () => ({ kind: "session", label: row.title, r: opts.radius(row), row }));
    if (tie === "work" && row.work) {
      const work = `work:${row.work.key}`;
      const hub = add(work, () => ({ kind: "work", label: row.work!.title, r: 5 }));
      if (hub.sessions === 1) links.push({ a: work, b: project, length: 80 });
      links.push({ a: row.id, b: work, length: 18 });
    } else links.push({ a: row.id, b: project, length: tie === "work" ? 80 : 50 });
  }
  const all = [...nodes.values()];
  settle(all, links.map((l) => ({ a: nodes.get(l.a)!, b: nodes.get(l.b)!, length: l.length })), opts.before?.size ? 40 : 120);
  const pad = 40;
  const xs = all.flatMap((n) => [n.x - n.r, n.x + n.r]);
  const ys = all.flatMap((n) => [n.y - n.r, n.y + n.r]);
  const x = Math.min(0, ...xs) - pad;
  const y = Math.min(0, ...ys) - pad;
  return { nodes: all, links, box: { x, y, w: Math.max(0, ...xs) + pad - x, h: Math.max(0, ...ys) + pad - y } };
}

function settle(nodes: MapNode[], links: { a: MapNode; b: MapNode; length: number }[], steps: number): void {
  const n = nodes.length;
  const slot = new Map(nodes.map((node, i) => [node, i]));
  const ends = links.map((l) => ({ a: slot.get(l.a)!, b: slot.get(l.b)!, length: l.length }));
  const hubs = nodes.flatMap((node, i) => (node.kind === "project" ? [i] : []));
  const hub = nodes.map((node) => node.kind === "project");
  const weight = nodes.map((node) => (node.kind === "project" ? 900 : node.kind === "work" ? 160 : 60));
  // The more there is, the less it is drawn to the middle, so a busy week still opens out.
  const calm = Math.min(1, 120 / n);
  const px = Float64Array.from(nodes, (node) => node.x);
  const py = Float64Array.from(nodes, (node) => node.y);
  const mx = new Float64Array(n);
  const my = new Float64Array(n);
  const push = (i: number, j: number) => {
    let dx = px[i] - px[j];
    const dy = py[i] - py[j];
    if (dx === 0 && dy === 0) dx = i < j ? -0.5 : 0.5;
    const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
    const overlap = Math.max(0, nodes[i].r + nodes[j].r + 2 - d) * 0.5;
    const force = Math.min(12, ((hub[i] && hub[j] ? 9_000 : weight[j]) / (d * d)) * 4) + overlap;
    mx[i] += (dx / d) * force;
    my[i] += (dy / d) * force;
  };
  for (let step = 0; step < steps; step++) {
    const heat = 1 - step / steps;
    for (let i = 0; i < n; i++) {
      mx[i] = -px[i] * 0.012 * calm;
      my[i] = -py[i] * 0.018 * calm;
    }
    for (const { a, b, length } of ends) {
      const dx = px[b] - px[a];
      const dy = py[b] - py[a];
      const d = Math.hypot(dx, dy) || 1;
      const pull = ((d - length) / d) * 0.3;
      // The lighter end does most of the moving.
      const share = nodes[b].sessions / (nodes[a].sessions + nodes[b].sessions);
      mx[a] += dx * pull * share;
      my[a] += dy * pull * share;
      mx[b] -= dx * pull * (1 - share);
      my[b] -= dy * pull * (1 - share);
    }
    // Only near neighbours push, found through a grid; Project hubs push each other from anywhere.
    const grid = new Map<number, number[]>();
    const cell = (x: number, y: number) => (Math.floor(x / CELL) + 5_000) * 10_000 + Math.floor(y / CELL) + 5_000;
    for (let i = 0; i < n; i++) {
      const key = cell(px[i], py[i]);
      const held = grid.get(key);
      if (held) held.push(i);
      else grid.set(key, [i]);
    }
    for (let i = 0; i < n; i++) {
      for (let cx = -1; cx <= 1; cx++) {
        for (let cy = -1; cy <= 1; cy++) {
          for (const j of grid.get(cell(px[i] + cx * CELL, py[i] + cy * CELL)) ?? []) if (j !== i && !(hub[i] && hub[j])) push(i, j);
        }
      }
      if (hub[i]) for (const j of hubs) if (j !== i) push(i, j);
    }
    const most = 4 + 26 * heat;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(mx[i], my[i]);
      const k = (d > most ? most / d : 1) * (0.3 + 0.7 * heat);
      px[i] += mx[i] * k;
      py[i] += my[i] * k;
    }
  }
  nodes.forEach((node, i) => {
    node.x = px[i];
    node.y = py[i];
  });
}
