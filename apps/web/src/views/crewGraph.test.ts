import { describe, expect, it } from "vitest";
import type { LoopTask, Persona } from "../contract/operator.ts";
import { crewGraph } from "./crewGraph.ts";

const P = (id: Persona["id"], role: string): Persona => ({ id, name: id, role, title: "", purpose: "" });
const people = [P("rowan", "lead"), P("ellis", "implementer"), P("sage", "code-reviewer"), P("mira", "researcher")];
const T = (id: string, persona: Persona["id"], status: LoopTask["status"], dependsOn: string[] = []): LoopTask => ({ id, planId: "p", title: id, acceptance: [], persona, status, dependsOn, order: 0, attempts: [], openCardId: null });

describe("crewGraph", () => {
  const tasks = [T("a", "ellis", "running"), T("b", "ellis", "ready", ["a"]), T("c", "sage", "needs-you"), T("d", "mira", "done"), T("e", "mira", "ready")];
  tasks[4].withdrawn = true;
  const g = crewGraph(people, tasks, 1.6);

  it("leaves idle crew out and keeps the lead", () => {
    const ids = g.nodes.filter((n) => n.kind === "persona").map((n) => n.id);
    expect(ids).toEqual(["p:rowan", "p:ellis", "p:sage"]);
  });

  it("ties tasks to their holder and dependencies to each other", () => {
    expect(g.edges).toContainEqual({ from: "p:ellis", to: "t:b", kind: "holds" });
    expect(g.edges).toContainEqual({ from: "t:a", to: "t:b", kind: "needs" });
    expect(g.nodes.some((n) => n.id === "t:d" || n.id === "t:e")).toBe(false);
  });

  it("fits every node inside the box, the same way every time", () => {
    for (const n of g.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(1);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(1);
    }
    expect(crewGraph(people, tasks, 1.6)).toEqual(g);
  });

  it("draws a lone lead in the middle", () => {
    const solo = crewGraph(people, [], 1);
    expect(solo.nodes).toEqual([{ kind: "persona", id: "p:rowan", persona: "rowan", x: 0.5, y: 0.5 }]);
  });
});
