/**
 * Rowan tells the operator when work in the conversation ends (asked for there or launched from the Focus Board)
 * (docs/design/project-coordinator, "Tells you when it ends").
 *
 * After each watch of the workers, the host looks for attempts of
 * conversation tasks that ended since it last looked and starts one short
 * coordinator turn per ending (CoordinatorChat.report). The coordinator says
 * in a sentence what happened and what is the operator's to decide; it may
 * raise a card (raise_card) and nothing else. When it can't answer, a plain
 * sentence goes in its place, so an ending is never silent.
 *
 * Work that stopped because no fresh session could take it over is told
 * the same way in every plan, in Arcadia's own fixed words (no model turn).
 *
 * Endings are remembered in one small JSON file, so a restart never repeats
 * a report; the first run only takes note of what had already ended.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { hasDoubts, type DecisionCard, type LoopProject, type LoopTask, type OperatorSource, type Persona } from "../src/contract/operator.ts";
import { outputsFromLinks, outputsPart } from "../src/contract/outputs.ts";
import type { CoordinatorChat, CoordinatorReport } from "./coordinator.ts";

export interface TaskReporterOptions {
  now?: () => Date;
  source: OperatorSource;
  chat: Pick<CoordinatorChat, "report">;
  /** The ledger of reported attempts, one JSON file. */
  file: string;
  log?: (line: string) => void;
}

export interface TaskReporter {
  /** Reports every new ending once. Safe to call often; overlapping calls share one run. */
  check(): Promise<void>;
}

interface Ledger {
  reported: string[];
  /** Plan close-outs already reported, as "<planId>@<closedAt>": a plan that closes again is news again. */
  closed?: string[];
  /** Endings before this time were before reporting began (or before a kind of work joined it), so they are never news. */
  since: string;
}

const KEEP = 1000;
const CANCELLED = "Cancelled by the operator.";

export function createTaskReporter(opts: TaskReporterOptions): TaskReporter {
  const log = opts.log ?? (() => undefined);
  const now = opts.now ?? (() => new Date());
  let running: Promise<void> | null = null;

  const read = (): Ledger | null => {
    if (!existsSync(opts.file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(opts.file, "utf8")) as Partial<Ledger>;
      // A ledger from before `since` existed: from now on is new; what ended before stays unreported.
      const since = typeof parsed.since === "string" ? parsed.since : now().toISOString();
      const strings = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
      // A ledger from before close-outs were reported has no `closed`: plans closed until now are old news (seeded in once()).
      return { reported: strings(parsed.reported), ...(Array.isArray(parsed.closed) ? { closed: strings(parsed.closed) } : {}), since };
    } catch {
      return { reported: [], closed: [], since: now().toISOString() };
    }
  };
  const write = (ledger: Ledger) => {
    mkdirSync(dirname(opts.file), { recursive: true });
    const tmp = `${opts.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ since: ledger.since, reported: ledger.reported.slice(-KEEP), closed: (ledger.closed ?? []).slice(-KEEP) }, null, 2)}\n`, "utf8");
    renameSync(tmp, opts.file);
  };

  const once = async () => {
    const portfolio = await opts.source.portfolio();
    const projects: LoopProject[] = [];
    for (const summary of portfolio.projects) projects.push(await opts.source.project(summary.slug));
    const ledger = read();
    if (!ledger) {
      // First run: what already ended was before this feature; only later endings are news.
      write({ since: now().toISOString(), reported: projects.flatMap((p) => endedAttempts(p).map(({ attempt }) => attempt.id)), closed: projects.flatMap(closedPlanKeys) });
      return;
    }
    if (!ledger.closed) ledger.closed = projects.flatMap(closedPlanKeys);
    write(ledger);
    const done = new Set(ledger.reported);
    const people = await opts.source.personas().catch(() => [] as Persona[]);
    const closed = new Set(ledger.closed ?? []);
    projects: for (const project of projects) {
      const endings = endedAttempts(project).filter(({ attempt }) => !done.has(attempt.id) && (attempt.endedAt ?? "") >= ledger.since);
      const cards = endings.length > 0 ? await opts.source.cards({ project: project.slug }).catch(() => [] as DecisionCard[]) : [];
      for (const { task, attempt } of endings) {
        // A stop the operator pressed needs no report; they know.
        if (attempt.summary !== CANCELLED) {
          const result = await opts.chat.report(project.slug, endingReport(task, attempt, cards, people, project.slug));
          if (result === "busy") continue projects; // the operator is talking with Rowan; report after that turn
        }
        done.add(attempt.id);
        ledger.reported.push(attempt.id);
        write(ledger);
      }
      // A plan closes when its last step settles, often when a PR merges long after the ending: its close-out is reported once, on its own.
      for (const plan of closedPlans(project)) {
        const key = closedKey(plan);
        if (closed.has(key) || (plan.closeout?.closedAt ?? "") < ledger.since) continue;
        const result = await opts.chat.report(project.slug, closeoutReport(plan));
        if (result === "busy") continue projects;
        closed.add(key);
        ledger.closed = [...(ledger.closed ?? []), key];
        write(ledger);
      }
    }
  };

  return {
    check() {
      running ??= once()
        .catch((error: unknown) => log(`Reporting finished work failed: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          running = null;
        });
      return running;
    }
  };
}

type Attempt = LoopTask["attempts"][number];

/**
 * Ended attempts of the tasks the conversation draws (asked for there, or launched from the Focus Board), oldest first,
 * and every stopped handoff. An attempt that a fresh session took over didn't end the work, so it isn't one.
 */
export function endedAttempts(project: Pick<LoopProject, "plans" | "tasks">): { task: LoopTask; attempt: Attempt }[] {
  const plans = new Set(project.plans.filter((p) => p.source?.kind === "conversation" || p.source?.kind === "board").map((p) => p.id));
  return project.tasks
    .flatMap((task) => task.attempts.filter((a, i) => a.endedAt !== null && (a.handoffFailed || (plans.has(task.planId) && !task.scheduleId && !handedOver(task, i)))).map((attempt) => ({ task, attempt })))
    .sort((a, b) => (a.attempt.endedAt ?? "").localeCompare(b.attempt.endedAt ?? ""));
}

/** A later try of the same transfer exists: the old session's end, or a try that was tried again. */
function handedOver(task: LoopTask, i: number): boolean {
  const from = task.attempts[i].contextFrom ?? task.attempts[i].id;
  return task.attempts.slice(i + 1).some((later) => later.contextFrom === from);
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const pullOf = (links: string[]) => links.filter((l) => /\/pull\/\d+/.test(l)).at(-1);

/** The report turn for one ending: what happened, what to say, and the plain sentence if the coordinator can't. */
export function endingReport(task: LoopTask, attempt: Attempt, cards: DecisionCard[], people: Persona[], project: string): CoordinatorReport {
  const who = people.find((p) => p.id === attempt.persona)?.name ?? attempt.persona;
  const card = task.openCardId ? cards.find((c) => c.id === task.openCardId && !c.answer) : undefined;
  if (attempt.handoffFailed) {
    return {
      text: "", exact: true, fallback: `“${task.title}”: ${attempt.summary ?? "This work stopped partway."}${card ? `\n\n${card.options.map((o) => `**${o.label}**: ${o.consequence}`).join("\n\n")}` : ""}`,
      parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }, ...(card ? [{ kind: "card" as const, cardId: card.id }] : [])], about: { kind: "task", id: task.id }
    };
  }
  const pr = pullOf(attempt.links);
  const summary = clip((attempt.summary ?? "").trim(), 600);
  const doubts = attempt.outcome === "done" && hasDoubts(attempt.report);
  const how = attempt.outcome === "done" ? (doubts ? "finished, with concerns" : "finished") : attempt.outcome === "needs-you" ? "stopped to ask the operator something" : "couldn't finish";
  const facts = [
    `Task ${task.id}, “${task.title}”, done by ${who}, ${how}.`,
    `Done when: ${task.acceptance.join("; ")}`,
    ...(summary ? [`${who}'s summary: ${summary}`] : []),
    ...(attempt.links.length ? [`Links: ${attempt.links.slice(0, 5).join(" ")}`] : []),
    ...reportFacts(attempt, who),
    ...(card ? [`Open card ${card.id} (${card.kind}): “${card.title}”${card.options.length ? `; options: ${card.options.map((o) => o.label).join(", ")}` : ""}`] : []),
    `The task is now ${task.status}.`
  ];
  const text = [
    "The host reports: work in this Project's conversation has ended. This turn has no operator message, so don't start, stop, merge or answer anything.",
    "",
    ...facts,
    "",
    "Tell the operator in one sentence what happened and what, if anything, is theirs to decide. If the worker had concerns or left a criterion unmet, name the one that matters most. A worker's card already asks its own question: point to it, never raise a second one. If it couldn't finish, add one short sentence on what you would do next (a spec cause means the step's \"Done when\" should change first; intent means the plan needs rethinking; blocked means something outside the work needs fixing), and wait for their word. Use raise_card only for a decision no card asks yet."
  ].join("\n");
  const fallback =
    attempt.outcome === "done"
      ? `${who} finished “${task.title}”${doubts ? ", with concerns" : ""}.${pr ? ` ${pr} is yours to decide.` : ""}`
      : attempt.outcome === "needs-you"
        ? `${who} needs you on “${task.title}”${card ? `: ${card.title}` : "."}`
        : `${who} couldn't finish “${task.title}”${summary ? `: ${clip(summary, 200)}` : "."}`;
  // What the worker delivered goes under Rowan's message, whichever words it says (docs/design/library).
  const outputs = outputsFromLinks(attempt.links, { project, by: attempt.persona, at: attempt.endedAt ?? attempt.startedAt, task: task.id });
  return { text, fallback, parts: [{ kind: "ref", ref: { kind: "task", id: task.id } }, ...outputsPart(outputs)], verbs: ["raise_card"], about: { kind: "task", id: task.id } };
}

const CAUSES: Record<NonNullable<Attempt["cause"]>, string> = {
  code: "the code doesn't meet the step yet",
  spec: "the step's \"Done when\" is wrong or missing something",
  intent: "the step asks for the wrong thing",
  blocked: "something outside the work blocks it"
};

/** What the worker's own report adds: unmet criteria, concerns, deviations, and where a failure lives. */
function reportFacts(attempt: Attempt, who: string): string[] {
  const report = attempt.report;
  const facts: string[] = [];
  if (attempt.cause) facts.push(`${who} says the problem is ${attempt.cause}: ${CAUSES[attempt.cause]}.`);
  const unmet = (report?.checks ?? []).filter((check) => check.met !== "yes");
  if (unmet.length) facts.push(`Not fully met: ${unmet.map((check) => `“${clip(check.criterion, 160)}” (${check.met})`).join("; ")}`);
  if (report?.concerns?.length) facts.push(`Concerns: ${report.concerns.map((line) => clip(line, 200)).join("; ")}`);
  if (report?.deviations?.length) facts.push(`Did differently: ${report.deviations.map((line) => clip(line, 200)).join("; ")}`);
  if (report?.skills?.length) facts.push(`Skills it kept for next time: ${report.skills.map((skill) => `${skill.name} (${skill.action})`).join(", ")}`);
  return facts;
}

type ClosedPlan = LoopProject["plans"][number] & { closeout: NonNullable<LoopProject["plans"][number]["closeout"]> };

/**
 * Plans that closed with a close-out. Only approved plans close (the
 * conversation's and the board's own plans are standing holders that never
 * do), so this is every real plan of the Project: Rowan's drafts, promoted
 * ideas, imported plans. The PR flow's holder is left out.
 */
function closedPlans(project: Pick<LoopProject, "plans">): ClosedPlan[] {
  return project.plans.filter((plan): plan is ClosedPlan => plan.status === "done" && plan.closeout !== undefined && plan.source?.kind !== "pr-flow");
}

const closedKey = (plan: ClosedPlan) => `${plan.id}@${plan.closeout.closedAt}`;
const closedPlanKeys = (project: Pick<LoopProject, "plans">) => closedPlans(project).map(closedKey);

/** The report turn for a plan that closed: its planned-against-actual headline, and what it saved for later. */
export function closeoutReport(plan: ClosedPlan): CoordinatorReport {
  const { closeout } = plan;
  const facts = [
    `The plan “${plan.title}” is finished: ${closeout.headline}`,
    ...(closeout.notBuilt?.length ? [`Asked for and not built (say this first, plainly): ${closeout.notBuilt.map((line) => clip(line, 200)).join("; ")}`] : []),
    ...(closeout.concerns.length ? [`Concerns: ${closeout.concerns.map((line) => clip(line, 200)).join("; ")}`] : []),
    ...(closeout.decisions.length ? [`Decisions: ${closeout.decisions.map((line) => clip(line, 200)).join("; ")}`] : []),
    ...(closeout.skills?.length ? [`Skills learned: ${closeout.skills.map((skill) => `${skill.name} (${skill.action})`).join(", ")}`] : []),
    ...(closeout.deferred.length ? [`Saved as proposals for later: ${closeout.deferred.map((line) => clip(line, 120)).join("; ")}`] : [])
  ];
  const text = [
    "The host reports: a plan in this Project's conversation has closed. This turn has no operator message, so don't start, stop, merge or answer anything.",
    "",
    ...facts,
    "",
    "Tell the operator in one or two sentences that it is finished and how it went, naming the concern that matters most, if any, and that ideas were saved for later, if any. Raise no card."
  ].join("\n");
  return { text, fallback: `“${plan.title}” is finished: ${closeout.headline}`, parts: [{ kind: "ref", ref: { kind: "plan", id: plan.id } }], verbs: [] };
}
