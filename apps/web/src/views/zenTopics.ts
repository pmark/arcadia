import { href } from "../client/router.ts";
import { siteHref } from "../client/siteWaiting.ts";
import { MERGE_HASH } from "../components/MergeDock.tsx";
import { priorityHref } from "../components/WorkPriority.tsx";
import { type About, type DecisionCard, type ProjectSummary, type WorkPriority } from "../contract/operator.ts";
import type { PrFlowView } from "../contract/prFlow.ts";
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
  const topics: ZenTopic[] = [];
  function cardTopic(card: DecisionCard, key: string, title: string): ZenTopic | null {
    const project = known.get(card.project);
    if (!project || card.answer) return null;
    return {
      key, title, label: `Question · ${project}`,
      href: href({ name: "project", slug: card.project, tab: "map", sheet: { kind: "card", id: card.id } }),
      subject: { slug: card.project, about: { kind: "card", id: card.id }, revision: card.selectionRevision },
    };
  }
  const requests = fronts.filter(({ key }) => !later.has(key));
  const urgent = requests.filter((front) => frontUrgent(front, priority, now));
  for (const front of [...urgent, ...requests.filter((front) => !urgent.includes(front))]) {
    const title = inPlainWords(frontTitle(front), projects, front.kind === "work" ? "Review this step" : front.kind === "site" ? SITE_WORDS : "A question for you").title;
    if (front.kind === "ask" || front.kind === "fix") {
      const topic = cardTopic(front.card, front.key, title);
      if (topic) topics.push(topic);
    } else if (front.kind === "cause") {
      // Grouped issues are resolved from the normal work view, not from a member's individual decision.
      topics.push({ key: front.key, title, label: "Review", href: href({ name: "board", step: null, home: "full" }) });
    } else if (front.kind === "site") {
      const project = known.get(front.site.project);
      if (project) topics.push({ key: front.key, title, label: front.site.state === "ready" ? `Publish · ${project}` : `Site · ${project}`, href: siteHref(front.site.project) });
    } else if (front.kind === "work") {
      const { work } = front;
      const project = known.get(work.project);
      if (!project) continue;
      const target = work.target;
      const about: About = target.kind === "step" ? { kind: "step", code: target.id } : { kind: target.kind, id: target.id };
      topics.push({ key: front.key, title, label: `Review · ${project}`, href: priorityHref(work), subject: { slug: work.project, about } });
    }
  }
  for (const card of extraAsks) {
    const key = `card:${card.id}`;
    if (later.has(key) || topics.some((topic) => topic.key === key)) continue;
    const title = inPlainWords(frontTitle({ kind: "ask", key, card }), projects, "A question for you").title;
    const topic = cardTopic(card, key, title);
    if (topic) topics.push(topic);
  }
  const merges = flow?.on && !later.has("merge")
    ? flow.prs.filter(({ owner, stage, move }) => owner === "operator" && stage === "ready" && move === "merge")
    : [];
  if (merges.length) {
    const title = merges.length === 1 ? "One pull request is ready for your merge" : `${merges.length} pull requests are ready for your merge`;
    topics.splice(2, 0, { key: "merge", title, label: "Review pull requests", href: MERGE_HASH });
  }
  return topics;
}
