import { href } from "../client/router.ts";
import { siteHref } from "../client/siteWaiting.ts";
import { MERGE_HASH } from "../components/MergeDock.tsx";
import { priorityHref } from "../components/WorkPriority.tsx";
import { type About, type DecisionCard, type ProjectSummary, type WorkPriority } from "../contract/operator.ts";
import type { PrFlowView } from "../contract/prFlow.ts";
import { needsYouNow } from "../design/attention.ts";
import { frontTitle, frontUrgent, inPlainWords, SITE_WORDS, type Front } from "./one.ts";

export interface ZenTopic {
  key: string;
  title: string;
  label: string;
  href: string;
  subject?: { slug: string; about: About; revision?: string };
}

/** Show the host's first few current requests. The list never answers or launches them. */
export function zenTopics(
  fronts: readonly Front[],
  extraAsks: readonly DecisionCard[],
  projects: ProjectSummary[],
  priority: WorkPriority | null,
  later: ReadonlySet<string>,
  flow: PrFlowView | null,
  now: number,
): ZenTopic[] {
  const known = new Map(projects.filter((project) => !project.unavailable).map((project) => [project.slug, project.title]));
  const urgent: ZenTopic[] = [];
  const questions: ZenTopic[] = [];
  const topics: ZenTopic[] = [];
  const seenCards = new Set<string>();
  function addCard(card: DecisionCard, key: string, fallback: string, isUrgent: boolean) {
    const project = known.get(card.project);
    if (!project || !needsYouNow(card) || seenCards.has(key)) return;
    seenCards.add(key);
    const isQuestion = card.kind === "needs-you";
    // Use the recorded question. An Agent Ask's plain sentence can be the same for every proposal.
    const title = (isQuestion && card.title.trim()) || fallback;
    (isUrgent ? urgent : isQuestion ? questions : topics).push({
      key, title, label: `Question · ${project}`,
      href: href({ name: "project", slug: card.project, tab: "map", sheet: { kind: "card", id: card.id } }),
      subject: { slug: card.project, about: { kind: "card", id: card.id }, revision: card.selectionRevision },
    });
  }
  for (const front of fronts) {
    if (later.has(front.key)) continue;
    const isUrgent = frontUrgent(front, priority, now) || (front.kind === "ask" && front.card.kind === "product-outage");
    const group = isUrgent ? urgent : topics;
    const title = inPlainWords(frontTitle(front), projects, front.kind === "work" ? "Review this step" : front.kind === "site" ? SITE_WORDS : "A question for you").title;
    if (front.kind === "ask" || front.kind === "fix") {
      addCard(front.card, front.key, title, isUrgent);
    } else if (front.kind === "cause") {
      // Grouped issues are resolved from the normal work view, not from a member's individual decision.
      group.push({ key: front.key, title, label: "Review", href: href({ name: "board", step: null, home: "full" }) });
    } else if (front.kind === "site") {
      const project = known.get(front.site.project);
      if (project) group.push({ key: front.key, title, label: front.site.state === "ready" ? `Publish · ${project}` : `Site · ${project}`, href: siteHref(front.site.project) });
    } else if (front.kind === "work") {
      const { work } = front;
      const project = known.get(work.project);
      if (!project) continue;
      const target = work.target;
      const about: About = target.kind === "step" ? { kind: "step", code: target.id } : { kind: target.kind, id: target.id };
      group.push({ key: front.key, title, label: `Review · ${project}`, href: priorityHref(work), subject: { slug: work.project, about } });
    }
  }
  for (const card of extraAsks) {
    const key = `card:${card.id}`;
    if (!later.has(key)) addCard(card, key, "A question for you", false);
  }
  const leading = [...urgent, ...questions];
  const merges = flow?.on && !later.has("merge")
    ? flow.prs.filter(({ owner, stage, move }) => owner === "operator" && stage === "ready" && move === "merge")
    : [];
  if (merges.length) {
    const title = merges.length === 1 ? "One pull request is ready for your merge" : `${merges.length} pull requests are ready for your merge`;
    leading.splice(2, 0, { key: "merge", title, label: "Review pull requests", href: MERGE_HASH });
  }
  return [...leading, ...topics];
}
