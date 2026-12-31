import { createHash, randomUUID } from "node:crypto";
import { raiseCard } from "./cards.js";
import { addPlan, addTask, setPlanStatus } from "./model.js";
import { auditPage, auditRoot, enrollment, type Audit, type Property } from "./productAudit.js";
import { ratingWeek, type ProductUsage, type UsageWeek } from "./productUsage.js";
import { publicSiteReader, type SiteReader } from "./releases.js";
import type { LoopStore } from "./store.js";
import type { DecisionCard } from "./types.js";

const DAY = 86_400_000;
const day = (at: Date) => at.toISOString().slice(0, 10);
const shift = (at: string, days: number) => day(new Date(Date.parse(at) + days * DAY));
const gates = "Publishing, spending, store changes and messages each need separate approval every time.";

interface Sample extends UsageWeek { source: string; report: string; asOf: string; value: number }
interface Idea { change: string; reason: string; evidence: string; priority: number }
export interface Trial extends Idea {
  url: string;
  marker: string;
  task?: string;
  before?: Sample;
  live?: string;
  result?: string;
}
type Offer = DecisionCard & { trial: Trial };
const offer = (card: DecisionCard): card is Offer => !!card.trial;
const accepted = (card: Offer) => card.answer?.by === "operator" && card.answer.optionId === "yes";
const held = (slug: string) => slug.replace(/[-_]/g, "").toLowerCase() === "numbertrek";

function samples(usage: ProductUsage, now: Date, report: string): Sample[] {
  const metric = usage.lines.find((line) => line.key === "visitors")?.metric;
  if (metric?.state !== "measured" || metric.stale || metric.asOf > day(now)) return [];
  // An estimate from a sample can be far off, so it never supports a comparison.
  return metric.weeks.flatMap(({ start, end, value, estimate }) =>
    value !== null && !estimate && end <= day(now) && end === shift(start, 7) && end <= shift(metric.asOf, 1)
      ? [{ start, end, value, source: metric.source, report, asOf: metric.asOf }] : []
  ).sort((a, b) => a.start.localeCompare(b.start));
}

/** Playbook order: a barrier to discovery, then a measured drop, then a gap
 * in how the page presents itself. A crawl tells us nothing about ranking. */
function bestIdea(audit: Audit, visits: Sample[], slug: string): Idea | null {
  const page = audit.measurements.routeMeasurements[0];
  if (!page) return null;
  const context = slug === "ppn" ? " The Dec 26, 2026 baseline found lookalikes on a brand search in one search tool." : "";
  const finding = (priority: number, change: string, reason: string): Idea => ({
    priority, change, reason: "PPN search audit, " + audit.completedAt.slice(0, 10) + ". " + reason + context,
    evidence: reason
  });
  if (page.indexable === false) return finding(1, "Check the public landing page's indexing block and lift it only if unintended",
    "The page asks search engines to leave it out.");
  if (!page.title) return finding(2, "Give the landing page a title naming the product and who it helps", "The page has no title.");
  const last = visits.at(-1);
  const prior = visits.find((week) => week.end === last?.start && week.source === last.source);
  if (prior && last && last.end >= shift(last.asOf, -6) && prior.value >= 20 && last.value <= prior.value * 0.7) {
    const evidence = prior.value + " to " + last.value;
    return { priority: 3, change: "Rewrite the landing page title around the problem the product solves",
      reason: "Weekly visits fell from " + evidence + " (" + prior.start + " and " + last.start + "). " + last.source + ", " + last.asOf + "." + context,
      evidence };
  }
  if (!page.description) return finding(4, "Add a short search description that explains who the landing page helps", "The page has no description.");
  if (page.h1Count === 0) return finding(5, "Name the product and its benefit in one main heading", "The page has no main heading.");
  return null;
}

function eligible(store: LoopStore, property: Property) {
  return !held(property.slug) && store.readProject(property.slug)?.settings.customerPages?.[0]?.url === property.url
    && !/(^|\.)numbertrek\.com$/.test(new URL(property.url).hostname);
}

export function checkOffer(store: LoopStore, card: DecisionCard) {
  if (!offer(card)) return;
  const property = enrollment(auditRoot(store))?.properties.find((item) => item.slug === card.project);
  if (!property || property.url !== card.trial.url || !eligible(store, property)) throw new Error("This page is no longer eligible.");
}

// The card is durable first. If the process stops between the two writes,
// the host can replay this answer without queueing a second copy.
export function queueTrial(store: LoopStore, card: DecisionCard, now: Date) {
  if (!offer(card) || !accepted(card) || card.trial.task) return;
  checkOffer(store, card);
  const { trial } = card;
  const stamp = 'data-page-revision="' + trial.marker + '"';
  const taskId = store.updateProject(card.project, (project) => {
    const existing = project.tasks.find((task) => task.acceptance.some((line) => line.includes(stamp)));
    if (existing) return existing.id;
    const plan = addPlan(project, { title: trial.change, outcome: "Help more visitors find " + trial.url }, now);
    const task = addTask(project, {
      planId: plan.id, title: trial.change, persona: "ellis",
      acceptance: [
        trial.change + " on " + trial.url + ". Verify the change against the current page. " + trial.reason,
        "Include " + stamp + " on the changed element in the served HTML so the host can verify this revision. No tracking.",
        "Test the customer path. Prepare a pull request only. " + gates
      ]
    }, now);
    setPlanStatus(project, plan.id, "approved", now);
    return task.id;
  }, now);
  store.updateCards((file) => {
    const saved = file.cards.find((item) => item.id === card.id);
    if (saved?.trial) saved.trial.task = taskId;
  });
}

function compare(before?: Sample, after?: Sample): string {
  const enough = before && after && before.source === after.source && before.report === after.report && Math.min(before.value, after.value) >= 20;
  const verdict = !enough ? "Too few to tell" : before.value === after.value ? "Didn't move" : after.value > before.value ? "Moved up" : "Moved down";
  const describe = (sample?: Sample) => sample ? sample.value + " (" + sample.start + " through " + shift(sample.end, -1) + ", " + sample.source + ", reported " + sample.asOf + ")" : "unknown";
  return verdict + ". Site visits in seven full days before and after went from " + describe(before) + " to " + describe(after) + ". This comparison can't tell us what caused any change.";
}

async function follow(store: LoopStore, card: Offer, visits: Sample[], now: Date, read: SiteReader) {
  const trial = card.trial;
  if (!trial.task) return queueTrial(store, card, now);
  const task = store.requireProject(card.project).tasks.find((item) => item.id === trial.task);
  const next = { ...trial };
  if (store.requireProject(card.project).settings.customerPages?.[0]?.url !== trial.url) {
    next.result = "Too few to tell. The public page changed address.";
  } else if (!task || task.withdrawn || task.status === "skipped") {
    next.result = "The task was set aside.";
  } else if (!trial.live) {
    // A merge or another release on this site isn't proof. Observe exactly
    // this revision on the public customer path before starting the clock.
    if (task.status === "done" && !task.pendingMerges?.length) {
      const page = await read(trial.url);
      if (page.status === 200 && (!page.url || page.url === trial.url) && page.body.includes('data-page-revision="' + trial.marker + '"')) next.live = day(now);
    }
  } else {
    // Skip the mixed release day. Reports can be rolling or calendar weeks.
    const after = visits.find((week) => week.start > trial.live! && week.start <= shift(trial.live!, 7));
    if (after || day(now) >= shift(trial.live, 16)) {
      next.result = compare(trial.before, after);
    }
  }
  if (next.live === trial.live && !next.result) return;
  store.updateCards((file) => {
    const saved = file.cards.find((item) => item.id === card.id);
    if (saved?.trial && !saved.trial.result && saved.trial.live === trial.live) saved.trial = next;
  });
}

export function trialUpdates(store: LoopStore, slug: string): string[] {
  return store.readCards().cards.filter(offer).filter((card) => card.project === slug && accepted(card))
    .map(({ trial }) => trial.change + ". " + (trial.live
      ? "Seen on the public page " + trial.live + ". " + (trial.result ?? "Check visits from " + shift(trial.live, 8) + ".")
      : trial.result ?? "Waiting to see this change on the public page."));
}

export async function checkAdvice(store: LoopStore, usage: (slug: string) => ProductUsage, now: Date, read: SiteReader = publicSiteReader, audit = auditPage) {
  const root = auditRoot(store);
  const config = enrollment(root);
  if (!config || store.readProject("ppn")?.repoPath !== config.checkout) return;
  const week = ratingWeek(now);
  const errors: string[] = [];
  const candidates: (Property & Idea & { before?: Sample })[] = [];
  const cards = store.readCards().cards.filter(offer);
  for (const property of config.properties) {
    const { slug, url } = property;
    try {
      const history = cards.filter((card) => card.project === slug);
      if (!eligible(store, property)) continue;
      const active = history.filter((card) => accepted(card) && !card.trial.result);
      // Several report files can share a provider label. Don't compare
      // across a switch, and never put the private paths on a card.
      const sources = store.requireProject(slug).settings.usage ?? [];
      const report = createHash("sha256").update(JSON.stringify(sources.map(({ kind, report, site, reader, export: fn }) =>
        [kind, report, site, reader, fn]))).digest("hex");
      const visits = samples(usage(slug), now, report);
      for (const card of active) await follow(store, card, visits, now, read);
      const run = await audit(root, config.checkout, property, now, read);
      if (active.length) continue;
      const idea = bestIdea(run, visits, slug);
      if (!idea || history.some(({ trial, answer }) => answer?.by === "operator" && trial.url === url && trial.change === idea.change && trial.evidence === idea.evidence)) continue;
      // Freeze the baseline before the operator can start the work. A late
      // public check must never move the baseline past the actual release.
      const before = visits.at(-1);
      candidates.push({ slug, url, ...idea, before: before && before.end >= shift(day(now), -7) ? before : undefined });
    } catch {
      errors.push(slug);
    }
  }
  // One decision for the whole portfolio. Recheck under the cards lock so
  // overlapping host checks cannot offer different projects in the same week.
  const thisWeek = (card: Offer) => ratingWeek(new Date(card.createdAt)) === week ||
    (card.answer?.by === "operator" && ratingWeek(new Date(card.answer.answeredAt)) === week);
  const obsolete = cards.filter((card) => !card.answer && !errors.includes(card.project) &&
    !candidates.some((item) => item.slug === card.project && item.url === card.trial.url && item.change === card.trial.change && item.evidence === card.trial.evidence));
  const winner = candidates.sort((a, b) => a.priority - b.priority)[0];
  if (obsolete.length || (winner && !cards.some((card) => !card.answer || thisWeek(card)))) {
    store.updateCards((file) => {
      const offers = file.cards.filter(offer);
      for (const card of offers) {
        if (!card.answer && obsolete.some((old) => old.id === card.id)) {
          card.answer = { by: "arcadia", expired: true, optionId: null, answeredAt: now.toISOString(), note: "The evidence changed." };
        }
      }
      if (!winner || offers.some((card) => !card.answer || thisWeek(card))) return;
      const { slug, ...idea } = winner;
      const raised = raiseCard(file, {
        project: slug, taskId: null, kind: "needs-you", questionKey: "product-advice:" + slug + ":" + week,
        title: idea.change + "?", links: [idea.url], recommended: "yes",
        body: idea.reason + " My guess is that this will bring more site visits. Check seven full days after it goes live. " +
          (idea.before ? "Compare with the week starting " + idea.before.start + " (" + idea.before.source + ")." : "The week before is unknown."),
        options: [
          { id: "yes", label: "Yes, queue it", consequence: "Queue one task for this Project. " + gates },
          { id: "no", label: "No", consequence: "Leave it out until there is new evidence." }
        ]
      }, now);
      if (raised.kind === "raised") raised.card.trial = { ...idea, marker: randomUUID() };
    });
  }
  if (errors.length) throw new Error("Couldn't check weekly suggestions for " + errors.join(", ") + ".");
}
