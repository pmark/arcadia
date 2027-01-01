import { expect, it } from "vitest";
import type { DecisionCard, ProjectSummary, WorkPriority } from "../contract/operator.ts";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import type { Front } from "./one.ts";
import { zenTopics } from "./zenTopics.ts";

const projects = [{ slug: "garden", title: "Garden" }] as ProjectSummary[];
const card = (id: string): DecisionCard => ({
  id, project: "garden", taskId: "worker", kind: "needs-you", questionKey: id,
  title: `Question ${id}?`, body: "", links: [], options: [{ id: "yes", label: "Yes", consequence: "Continue" }],
  recommended: null, createdAt: "", batchId: null, answer: null, selectionRevision: `revision-${id}`,
});
const ask = (id: string): Front => ({ kind: "ask", key: `card:${id}`, card: card(id) });

it("leads with urgent work, leaves deferred requests out, and gives a ready merge a place", async () => {
  const flow = await createFixturePrFlow().view();
  const priority = { ranked: [{ target: { kind: "card", id: "urgent" }, level: 1 }] } as WorkPriority;
  const topics = zenTopics(
    [ask("second"), ask("later"), ask("urgent"), ask("fourth")], [card("second"), card("agent")], projects,
    priority, new Set(["card:later"]), flow, Date.now(),
  );
  expect(topics.map(({ key }) => key)).toEqual(["card:urgent", "card:second", "merge", "card:fourth", "card:agent"]);
  expect(topics[0]).toMatchObject({
    title: "Question urgent?", href: "#/p/garden/card/urgent",
    subject: { slug: "garden", about: { kind: "card", id: "urgent" }, revision: "revision-urgent" },
  });
  expect(topics[2].title).toBe("2 pull requests are ready for your merge");
});

it("offers no merge when the only operator pull request is stale", async () => {
  const flow = await createFixturePrFlow().view();
  const stale = { ...flow, prs: flow.prs.filter(({ stage }) => stage !== "ready") };
  expect(zenTopics([], [], projects, null, new Set(), stale, Date.now())).toEqual([]);
});
