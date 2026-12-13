import { describe, expect, it } from "vitest";
import type { LoopTask, Persona } from "../contract/operator.ts";
import { crewGraph } from "./crewGraph.ts";

const P = (id: Persona["id"], role: string): Persona => ({ id, name: id, role, title: "", purpose: "" });
const people = [P("rowan", "lead"), P("ellis", "implementer"), P("sage", "code-reviewer"), P("mira", "researcher"), P("quinn", "qa")];
const T = (id: string, persona: Persona["id"], status: LoopTask["status"], dependsOn: string[] = []): LoopTask => ({ id, planId: "p", title: id, acceptance: [], persona, status, dependsOn, order: 0, attempts: [], openCardId: null });

describe("crewGraph", () => {
  const tasks = [
    T("a", "ellis", "running"),
    T("b", "ellis", "ready", ["a"]),
    T("c", "sage", "needs-you", ["a", "b"]),
    T("d", "mira", "done"),
    T("e", "mira", "ready"),
    T("f", "sage", "ready", ["b"]),
    T("g", "quinn", "ready", ["c"])
  ];
  tasks[4].withdrawn = true;
  const g = crewGraph(people, tasks);
  const node = (id: string) => g.nodes.find((n) => n.persona === id)!;

  it("draws personas only: idle crew left out, the lead kept as the hub", () => {
    expect(g.nodes.map((n) => n.persona)).toEqual(["rowan", "ellis", "sage", "quinn"]);
    expect(node("rowan")).toMatchObject({ lead: true, x: 0.5, y: 0.5, tasks: [], status: "idle" });
  });

  it("collapses each persona's open tasks into a count, most urgent first", () => {
    expect(node("ellis").tasks.map((t) => t.id)).toEqual(["a", "b"]);
    expect(node("ellis").status).toBe("working");
    expect(node("sage").tasks.map((t) => t.id)).toEqual(["c", "f"]);
    expect(node("sage").status).toBe("attention");
  });

  it("draws only spokes from the lead, never dependency lines between tasks", () => {
    expect(g.edges).toEqual([
      { from: "rowan", to: "ellis" },
      { from: "rowan", to: "sage" },
      { from: "rowan", to: "quinn" }
    ]);
  });

  it("puts each name on the side of its plate away from the middle", () => {
    expect(node("ellis").above).toBe(true);
    expect(node("sage").above).toBe(false);
    expect(node("quinn").above).toBe(false);
  });

  it("spaces the ring evenly so names never stack, the same way every time", () => {
    const ring = g.nodes.filter((n) => !n.lead);
    for (const n of ring) {
      expect(Math.hypot(n.x - 0.5, n.y - 0.5)).toBeCloseTo(0.32);
      expect(n.x).toBeGreaterThan(0);
      expect(n.x).toBeLessThan(1);
    }
    expect(ring[0]).toMatchObject({ x: 0.5 });
    expect(ring[0].y).toBeLessThan(0.5);
    expect(crewGraph(people, tasks)).toEqual(g);
  });

  it("draws a lone lead in the middle", () => {
    const solo = crewGraph(people, []);
    expect(solo.nodes).toEqual([{ persona: "rowan", lead: true, x: 0.5, y: 0.5, tasks: [], status: "idle", above: false }]);
    expect(solo.edges).toEqual([]);
  });
});
