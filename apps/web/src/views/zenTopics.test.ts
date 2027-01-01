import { expect, it } from "vitest";
import type { DecisionCard, ProjectSummary, WorkPriority } from "../contract/operator.ts";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import { siteWaitingTitle, type SiteWaiting } from "../contract/projectSite.ts";
import { frontTitle, inPlainWords, withSites, type Front } from "./one.ts";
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

it("brings a site's new version forward, one tap from its preview, instead of the deploy step it covers", () => {
  const arcade = [{ slug: "arcade", title: "The Martian Rover Arcade" }] as ProjectSummary[];
  const one: Omit<SiteWaiting, "title"> = { project: "arcade", state: "ready", sha: "27c3d0e".padEnd(40, "0"), changes: 6, steps: ["DEPLOY-1"] };
  const site: SiteWaiting = { ...one, title: siteWaitingTitle(arcade[0].title, one) };
  const step = (id: string): Front => ({ kind: "work", key: `step:${id}`, work: { id, project: "arcade", title: "Deploy it", target: { kind: "step", id } } as never });
  const fronts = withSites([step("DEPLOY-1"), step("A-2")], [site]);
  expect(fronts.map(({ key }) => key)).toEqual(["site:arcade:ready:27c3d0e", "step:A-2"]);
  expect(zenTopics(fronts, [], arcade, null, new Set(), null, Date.now())[0]).toMatchObject({
    title: "The Martian Rover Arcade has 6 new changes ready to look at and publish.", href: "#/p/arcade/site"
  });
  // Every state's own words are plain enough for the calm screens.
  for (const state of ["ready", "refused", "failed"] as const) {
    const title = siteWaitingTitle("Arcade", { state, changes: null });
    expect(inPlainWords(frontTitle({ kind: "site", key: "", site: { ...site, title } }), [{ slug: "arcade", title: "Arcade" }] as never, "x").title).toBe(title);
  }
});
