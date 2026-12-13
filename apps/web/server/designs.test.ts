import { describe, expect, it } from "vitest";
import { designState, readDesign } from "./designs.ts";

describe("designs from docs/design", () => {
  it("reads title, state, summary and first asset picture", () => {
    const md = "# Give each Project its own coordinator\n\n**Status:** design for the operator's review, 2026-12-11.\n\n**The ask:** one conversation per Project.\n\n| a | b |\n\n(`asset:arcadia/design/project-coordinator/1-room.jpg`)\n";
    const d = readDesign("project-coordinator", "docs/design/project-coordinator/README.md", md, null);
    expect(d).toMatchObject({ title: "Give each Project its own coordinator", state: "choosing", summary: "The ask: one conversation per Project.", image: { project: "arcadia", key: "design/project-coordinator/1-room.jpg" } });
  });

  it("drops link targets from the summary and reads front matter ending the file", () => {
    expect(readDesign("r", "p", "# R\n\nMethod: [arcadia-design](../../x.md) at work.\n", null).summary).toBe("Method: arcadia-design at work.");
    expect(readDesign("r", "p", "---\nstatus: built\n---", null).state).toBe("built");
  });

  it("prefers front matter and refuses unsafe picture keys", () => {
    const md = "---\ntitle: Zen Mode\nstatus: built\nplan: plan-7\ndescription: A calm layer.\n---\n# Other\n\n![x](asset:arcadia/../secret.png)\n";
    expect(readDesign("zen", "docs/design/zen/design.md", md, "2026-12-12T00:00:00Z")).toMatchObject({ title: "Zen Mode", state: "built", planId: "plan-7", summary: "A calm layer.", image: null });
  });

  it("maps status words", () => {
    expect(designState("Chosen by the operator")).toBe("chosen");
    expect(designState("")).toBe("exploring");
    expect(designState("Approved by the operator (Decision 0123).")).toBe("chosen");
    expect(designState("Decision needed: which layout")).toBe("choosing");
    expect(designState("Built a prototype; for your review.")).toBe("choosing");
    expect(designState("not accepted")).toBe("exploring");
    expect(designState("Not building yet; waiting for the operator")).toBe("choosing");
    expect(designState("Chosen, to be built next.")).toBe("chosen");
    expect(designState("Built. Reviewed in Decision 0200.")).toBe("built");
    expect(designState("Shipped in #3469")).toBe("built");
    // Generic "choose" words describe the design, not an ask: the build still counts.
    expect(designState("Built. Lets users choose themes; choices persist.")).toBe("built");
    expect(designState("Two layouts; choose between them.")).toBe("choosing");
    // A settled outcome beats an earlier ask that the text still mentions.
    expect(designState("Approved after the operator's review; was up for review on 12-10.")).toBe("chosen");
    expect(designState("Merged in #3470; it had been sent for your review.")).toBe("built");
    // The real project-coordinator status: waiting on the operator, never "built".
    expect(designState("design for the operator's review, 2026-12-11. Nothing is built from it until the operator approves. It grants no authority.")).toBe("choosing");
    // Synthetic: chosen, with a negated "built" that must not count.
    expect(designState("design, 2026-12-11. The operator chose Resume only. Writing to a running worker is not built.")).toBe("chosen");
  });

  it("shows a picture only from the project's own asset store", () => {
    const md = "# D\n\n![x](asset:other/shots/a.png)\n";
    expect(readDesign("d", "p", md, null, "mine").image).toBeNull();
    expect(readDesign("d", "p", md.replace("other", "mine"), null, "mine").image).toEqual({ project: "mine", key: "shots/a.png" });
    expect(readDesign("d", "p", md + "![y](asset:Mine/shots/b.png)\n", null, "mine").image).toEqual({ project: "mine", key: "shots/b.png" });
  });
});
