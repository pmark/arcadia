import type { LoopTask, Persona, PersonaId } from "../contract/operator.ts";

/** A task still in someone's hands: not finished, skipped or taken out of its plan. */
export const isOpen = (t: LoopTask) => t.status !== "done" && t.status !== "skipped" && !t.withdrawn;

export type CrewNode = { kind: "persona"; id: string; persona: PersonaId; x: number; y: number } | { kind: "task"; id: string; task: LoopTask; x: number; y: number };
export type CrewEdge = { from: string; to: string; kind: "leads" | "holds" | "needs" };

export interface CrewGraph {
  nodes: CrewNode[];
  edges: CrewEdge[];
}

/**
 * The crew at work as a force-directed graph: the lead in the middle, each
 * active persona tied to the lead, each open task tied to whoever holds it,
 * and a dashed tie where one open task waits on another. Idle personas are
 * left out. Positions come back in 0..1 on both axes; the layout is computed
 * once, deterministically (same input, same picture), so nothing moves on
 * screen and reduced motion needs no special case.
 */
export function crewGraph(people: Persona[], tasks: LoopTask[], aspect = 1): CrewGraph {
  const open = tasks.filter(isOpen);
  const lead = people.find((p) => p.role === "lead") ?? people.find((p) => p.id === "rowan") ?? null;
  const active = people.filter((p) => p !== lead && open.some((t) => t.persona === p.id));
  const leadHolds = lead ? open.some((t) => t.persona === lead.id) : false;

  const pid = (id: string) => `p:${id}`;
  const tid = (id: string) => `t:${id}`;
  const nodes: CrewNode[] = [];
  const edges: CrewEdge[] = [];
  if (lead) nodes.push({ kind: "persona", id: pid(lead.id), persona: lead.id, x: 0, y: 0 });
  active.forEach((p, i) => {
    const a = (i / Math.max(1, active.length)) * Math.PI * 2;
    nodes.push({ kind: "persona", id: pid(p.id), persona: p.id, x: Math.cos(a), y: Math.sin(a) });
    if (lead) edges.push({ from: pid(lead.id), to: pid(p.id), kind: "leads" });
  });
  const shown = new Set([...active.map((p) => p.id), ...(lead && leadHolds ? [lead.id] : [])]);
  const held = open.filter((t) => shown.has(t.persona));
  held.forEach((t, i) => {
    const owner = nodes.find((n) => n.id === pid(t.persona));
    const a = i * 2.39996; // golden angle: siblings fan out instead of stacking
    nodes.push({ kind: "task", id: tid(t.id), task: t, x: (owner?.x ?? 0) * 1.6 + Math.cos(a) * 0.4, y: (owner?.y ?? 0) * 1.6 + Math.sin(a) * 0.4 });
    edges.push({ from: pid(t.persona), to: tid(t.id), kind: "holds" });
  });
  const heldIds = new Set(held.map((t) => t.id));
  for (const t of held) for (const d of t.dependsOn) if (heldIds.has(d)) edges.push({ from: tid(d), to: tid(t.id), kind: "needs" });

  settle(nodes, edges, lead ? pid(lead.id) : null, aspect);
  return { nodes, edges };
}

function settle(nodes: CrewNode[], edges: CrewEdge[], pinned: string | null, aspect: number) {
  if (nodes.length < 2) {
    for (const n of nodes) Object.assign(n, { x: 0.5, y: 0.5 });
    return;
  }
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const links = edges.map((e) => ({ a: index.get(e.from)!, b: index.get(e.to)!, rest: e.kind === "leads" ? 1.6 : e.kind === "holds" ? 0.8 : 1.1, k: e.kind === "needs" ? 0.02 : 0.08 }));
  const pin = pinned ? index.get(pinned)! : -1;
  for (let step = 0; step < 400; step++) {
    const cool = 1 - step / 400;
    const fx = new Array<number>(nodes.length).fill(0);
    const fy = new Array<number>(nodes.length).fill(0);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        let dx = nodes[i].x - nodes[j].x;
        let dy = nodes[i].y - nodes[j].y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) {
          dx = 0.01 * (i - j);
          dy = 0.01;
          d2 = dx * dx + dy * dy;
        }
        const f = 0.12 / d2;
        const d = Math.sqrt(d2);
        fx[i] += (dx / d) * f;
        fy[i] += (dy / d) * f;
        fx[j] -= (dx / d) * f;
        fy[j] -= (dy / d) * f;
      }
    }
    for (const l of links) {
      const dx = nodes[l.b].x - nodes[l.a].x;
      const dy = nodes[l.b].y - nodes[l.a].y;
      const d = Math.max(1e-3, Math.hypot(dx, dy));
      const f = l.k * (d - l.rest);
      fx[l.a] += (dx / d) * f;
      fy[l.a] += (dy / d) * f;
      fx[l.b] -= (dx / d) * f;
      fy[l.b] -= (dy / d) * f;
    }
    for (let i = 0; i < nodes.length; i++) {
      if (i === pin) continue;
      fx[i] -= nodes[i].x * 0.01;
      fy[i] -= nodes[i].y * 0.01;
      const m = Math.hypot(fx[i], fy[i]);
      const cap = 0.2 * cool + 0.005;
      const s = m > cap ? cap / m : 1;
      nodes[i].x += fx[i] * s;
      nodes[i].y += fy[i] * s;
    }
  }
  // Fit into 0..1 with a margin, keeping proportions for the box's aspect (width / height).
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(1e-3, x1 - x0);
  const h = Math.max(1e-3, y1 - y0);
  const scale = Math.min(1 / w, aspect / h);
  const margin = 0.1;
  for (const n of nodes) {
    n.x = margin + (1 - 2 * margin) * (0.5 + (n.x - (x0 + x1) / 2) * scale);
    n.y = margin + (1 - 2 * margin) * (0.5 + ((n.y - (y0 + y1) / 2) * scale) / aspect);
  }
}
