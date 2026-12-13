import type { LoopTask, Persona, PersonaId, Status } from "../contract/operator.ts";
import { rollUp, taskStatus } from "../design/status.ts";

/** A task still in someone's hands: not finished, skipped or taken out of its plan. */
export const isOpen = (t: LoopTask) => t.status !== "done" && t.status !== "skipped" && !t.withdrawn;

/** One persona on the graph: where it sits (0..1 on both axes), what it holds and how that work stands. */
export interface CrewNode {
  persona: PersonaId;
  lead: boolean;
  x: number;
  y: number;
  /** Open tasks it holds, most urgent first. */
  tasks: LoopTask[];
  /** The roll-up of those tasks: what the operator most needs to see wins. */
  status: Status;
  /** Name above the plate (upper half of the ring), so the spoke from the middle never runs through it. */
  above: boolean;
}
/** The lead to each persona at work: the only lines drawn, all from the middle, so none cross. */
export type CrewEdge = { from: PersonaId; to: PersonaId };

export interface CrewGraph {
  nodes: CrewNode[];
  edges: CrewEdge[];
}

const URGENCY: Status[] = ["attention", "failed", "blocked", "working", "waiting", "unknown", "idle", "done"];
const byUrgency = (a: LoopTask, b: LoopTask) => URGENCY.indexOf(taskStatus(a.status)) - URGENCY.indexOf(taskStatus(b.status));

/**
 * The crew at work, glanceable: the lead in the middle and each persona that
 * holds open work on one ring around it, evenly spaced from the top. Tasks are
 * not drawn: each persona carries its count and the status that matters most.
 * Only spokes from the lead are drawn (no dependency lines: they were what made
 * the old graph a hairball), and each name sits on the outer side of its plate,
 * away from its spoke. Idle personas are left out; the lead stays as the hub.
 * Fixed positions, so the same crew draws the same picture and nothing moves.
 */
export function crewGraph(people: Persona[], tasks: LoopTask[]): CrewGraph {
  const open = tasks.filter(isOpen);
  const lead = people.find((p) => p.role === "lead") ?? people.find((p) => p.id === "rowan") ?? null;
  const holding = (id: PersonaId) => open.filter((t) => t.persona === id).sort(byUrgency);
  const node = (p: Persona, x: number, y: number): CrewNode => {
    const held = holding(p.id);
    return { persona: p.id, lead: p === lead, x, y, tasks: held, status: rollUp(held.map((t) => taskStatus(t.status))), above: y < 0.49 };
  };
  const ring = people.filter((p) => p !== lead && holding(p.id).length > 0);

  const nodes: CrewNode[] = [];
  const edges: CrewEdge[] = [];
  if (lead) nodes.push(node(lead, 0.5, 0.5));
  // With no lead to sit in the middle, a lone persona takes the middle instead.
  const centre = !lead && ring.length === 1;
  ring.forEach((p, i) => {
    const a = -Math.PI / 2 + (i / ring.length) * Math.PI * 2;
    nodes.push(centre ? node(p, 0.5, 0.5) : node(p, 0.5 + RING * Math.cos(a), 0.5 + RING * Math.sin(a)));
    if (lead) edges.push({ from: lead.id, to: p.id });
  });

  return { nodes, edges };
}

/** The ring's radius as a share of the box, leaving room for each name under its plate. */
const RING = 0.32;
