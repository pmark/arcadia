import { describe, expect, it } from "vitest";
import type { DocsIndex } from "../src/contract/operator.ts";
import { fixtureCards, fixtureDocs, fixtureProjects } from "../src/fixtures/data.ts";
import { indexLines, memoryForTurn, stateLines } from "./memory.ts";

const project = fixtureProjects().find((p) => p.slug === "ppn")!;
const docs: DocsIndex = { project: "ppn", indexPath: "docs/INDEX.md", entries: fixtureDocs("ppn") };
const cards = fixtureCards();

describe("coordinator memory", () => {
  it("lists the docs index by its own sections", () => {
    const lines = indexLines(project, docs);
    expect(lines[0]).toBe("The Project's memory is its docs index, docs/INDEX.md, with 6 notes. Read a note before you answer about it.");
    expect(lines).toContain("Modules:");
    expect(lines).toContain("- Privacy rules (docs/privacy.md): What client data may leave the device.");
  });

  it("says so when there is no index", () => {
    expect(indexLines(project, null)).toEqual(["This Project has no docs index at docs/INDEX.md yet, so you know only what you read in its repository."]);
  });

  it("caps a long index and counts the rest", () => {
    const many: DocsIndex = { ...docs, entries: Array.from({ length: 75 }, (_, i) => ({ path: `docs/n${i}.md`, title: `Note ${i}`, description: "", section: "All", updatedAt: null })) };
    const lines = indexLines(project, many);
    expect(lines.filter((l) => l.startsWith("- "))).toHaveLength(60);
    expect(lines.at(-1)).toBe("and 15 more in docs/INDEX.md.");
  });

  it("says where the work stands: plans, running tasks, open cards", () => {
    const lines = stateLines(project, cards);
    expect(lines[0]).toBe("Where the work stands:");
    expect(lines.some((l) => /^- Plan "Ship intake v2" \(approved\): \d+ of \d+ tasks done\.$/.test(l))).toBe(true);
    expect(lines.some((l) => l.startsWith('- Running: "Build the client-facing intake page"'))).toBe(true);
    expect(lines.some((l) => l.startsWith("- Waiting on the operator: card"))).toBe(true);
    expect(lines.some((l) => l.includes("Export notes as PDF"))).toBe(false); // drafts are not under way
  });

  it("gives a fresh session everything, a resumed one only a changed index", () => {
    const fresh = memoryForTurn({ project, docs, cards, resumed: false });
    expect(fresh.lines).toContain("Where the work stands:");
    expect(memoryForTurn({ project, docs, cards, resumed: true, seenHash: fresh.hash }).lines).toEqual([]);
    const grown: DocsIndex = { ...docs, entries: [...docs.entries, { path: "docs/launch.md", title: "Launch", description: "The launch checklist.", section: "Start", updatedAt: null }] };
    const changed = memoryForTurn({ project, docs: grown, cards, resumed: true, seenHash: fresh.hash });
    expect(changed.lines[0]).toBe("The docs index changed since your session began. It now reads:");
    expect(changed.lines).toContain("- Launch (docs/launch.md): The launch checklist.");
    expect(changed.lines).not.toContain("Where the work stands:");
    expect(changed.hash).not.toBe(fresh.hash);
  });
});
