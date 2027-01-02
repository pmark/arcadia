/**
 * Zen Mode's words (Zen design §4.1, §4.2): one sentence for the whole
 * portfolio, a smaller line under it, and the asks in the order Zen shows
 * them. Pure, so the same words are tested, shown and spoken.
 */
import { PERSONA_IDS, type CardOption, type DecisionCard, type Portfolio, type ProjectSummary, type YourStep } from "../contract/operator.ts";
import { STATUS_WORD } from "../design/status.ts";
import { inWorkOrder, needsYouNow, portfolioSteps, stepsNeedingYou } from "../design/attention.ts";
import { waitFacts } from "../design/waitFacts.ts";
import { personaName } from "../contract/personaNames.ts";

const NUMBER = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function count(n: number): string {
  return n < NUMBER.length ? NUMBER[n] : String(n);
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What an ask says in everyday words: its plain sentence when it has one, else its own title. */
export function askWords(card: DecisionCard): string {
  const words = card.plain?.request ? card.plain.sentence : card.title;
  return words.replace(/[.?!]*$/, ".");
}

/** The asks Zen puts in front of the operator, in order: things to decide, then things that went wrong. */
export function zenAsks(open: readonly DecisionCard[]): DecisionCard[] {
  const asking = open.filter(needsYouNow);
  return [...asking.filter((card) => card.kind === "needs-you"), ...asking.filter((card) => card.kind !== "needs-you")];
}

export const ZEN_UNCHECKED = "Arcadia couldn't check everything.";

export interface ZenState {
  /** The page heading: "All calm." or "One thing needs you." */
  sentence: string;
  /** The smaller line under it. Never a count of zero. */
  line: string;
  asks: DecisionCard[];
  /** Plans stopped at the operator's own step, beyond the asks: counted with them by the one rule (design/attention.ts). */
  steps: YourStep[];
}

/** A stopped plan in Zen's words: "“Launch the shop” has stopped at your step “Sign the form”." */
export function stepWords(step: YourStep): string {
  return `“${step.plan.title.replace(/[.!?]+$/, "")}” has stopped at your step “${step.title.replace(/[.!?]+$/, "")}”.`;
}

/**
 * `unread`: a record behind the order couldn't be read, so with nothing to show it says so. Not knowing isn't calm.
 * `order`: the host's shared work order; the stopped plans follow it (attention.ts inWorkOrder).
 */
export function zenState(portfolio: Portfolio, open: readonly DecisionCard[], ranked?: DecisionCard[], unread = false,
  order?: readonly { project: string; target: { kind: string; id: string } }[] | null): ZenState {
  const asks = ranked ?? zenAsks(open);
  // Counted against every open card, so a step a held card is about stays counted once, as the card.
  const steps = inWorkOrder(stepsNeedingYou(open, portfolioSteps(portfolio)), order);
  const n = asks.length + steps.length;
  const moving = portfolio.projects.filter((project) => !project.paused && project.health === "working").length;
  const movingLine = moving > 0 ? `${cap(count(moving))} ${moving === 1 ? "project" : "projects"} moving.` : "";
  const unavailable = portfolio.projects.filter((project) => project.unavailable).length;
  const unavailableLine = unavailable === 0 ? "" :
    `${cap(count(unavailable))} ${unavailable === 1 ? "project is" : "projects are"} unavailable.`;
  if (n === 0) {
    if (unavailableLine) return { sentence: unavailableLine, line: movingLine, asks, steps };
    if (unread) return { sentence: ZEN_UNCHECKED, line: [movingLine, "Something may need you."].filter(Boolean).join(" "), asks, steps };
    const line = portfolio.projects.length === 0 ? "No projects yet." : [movingLine, "Nothing needs you."].filter(Boolean).join(" ");
    return { sentence: "All calm.", line, asks, steps };
  }
  const sentence = `${cap(count(n))} ${n === 1 ? "thing needs" : "things need"} you.`;
  const slug = asks[0]?.project ?? steps[0].project;
  const where = portfolio.projects.find((project) => project.slug === slug);
  // Plain words only (§6): the ask's own words, or Arcadia's when they would leak.
  const words = zenWords(asks[0] ? askWords(asks[0]) : stepWords(steps[0]), portfolio.projects) ?? ZEN_UNEXPLAINED;
  const line = [`${where ? `${zenProjectName(where, portfolio.projects)}: ` : ""}${words}`, unavailableLine].filter(Boolean).join(" ");
  return { sentence, line, asks, steps };
}

/** A project's mark, named for a screen reader: "Number Trek, working: building the new level map". */
export function markName(project: ProjectSummary, asking: boolean, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): string {
  const state = asking ? "needs you" : project.paused ? "paused" : STATUS_WORD[project.health].toLowerCase();
  const summary = (zenWords(project.summary, projects) ?? "").replace(/[.]+$/, "");
  return `${zenProjectName(project, projects)}, ${state}${summary ? `: ${summary}` : ""}`;
}

/** What a tapped mark says in place: "Number Trek: building the new level map." */
export function markSaid(project: ProjectSummary, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): string {
  const name = zenProjectName(project, projects);
  const summary = zenWords(project.summary, projects);
  return summary ? `${name}: ${summary.replace(/[.]*$/, ".")}` : `${cap(name)}.`;
}

/** "2 more after this", or nothing on the last one. */
export function moreAfter(left: number): string {
  return left > 0 ? `${cap(count(left))} more after this.` : "";
}

/* ---------- Plain words, enforced (Zen design §6) ---------- */

/** The people behind Arcadia's work have names in the full app; Zen says what they do instead (§3.4). */
const PERSONA_NAMES = ["Rowan", "Ellis", "Sage", "Mira", "Iris", "Nadia", "Clara", "Quinn", "Vida", "Flynn", "Signal", "Relay", "Claudia"];

/** What Zen never shows or speaks: ids, hashes, links, paths, branches, pull request numbers, commands, persona names and the loop's jargon. */
const LEAKS: readonly RegExp[] = [
  // Record ids: task_…, att_…, card-…, plan-3, msg-…, wrk_…
  /\b(?:task|att|card|plan|msg|wrk|agentask|proposal|module|batch)[_-][a-z0-9]/i,
  // Commit hashes: seven or more hex characters with a digit and a letter.
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/,
  /https?:\/\/|\bwww\./i,
  // Pull requests and Issues: #3536, PR 12.
  /#\d+|\bPR\s*#?\d+/,
  // Files and paths: src/app.ts, /Users/…, ~/notes, a/b/c, loop/task_… branches.
  /[\w.-]+\/[\w.-]*\.[a-z]{1,5}\b/i,
  /(?:^|[\s("“])(?:~|\.{1,2})?\/[\w.-]/,
  /\b[\w.-]+\/[\w.-]+\/[\w./-]*/,
  /\b(?:loop|feat|fix|chore|codex|claude|main)\/[\w.-]+/,
  // Commands: code marks, flags, shell prompts and the tools Arcadia's builders run.
  /`/,
  /(?:^|\s)--?[a-z][\w-]*/,
  /\$\s|\b(?:pnpm|npm|npx|git|gh|node|bash|sudo|curl|rm|arcadia)\s+[a-z-]/,
  new RegExp(`\\b(?:${PERSONA_NAMES.join("|")})\\b`),
  /\b(?:tick|ticks|rail|rails|gate|gates|worker|workers|attempt|attempts|criteria|criterion|slug|slugs|worktree|repo)\b/i,
  /\b(?:pull requests?|head SHA|merge conflict|check run|check suite|commits?|branches|checkout|worktrees|repos|CI|SHA|CodeRabbit)\b/i,
  /\b(?:Action|Actions|Decision|Decisions|Milestone|Milestones)\b/
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Zen's plain-words guard: the text, trimmed, when it is safe to show or
 * speak in Zen; null when it carries an id, a link, a path, a command, a
 * persona name or loop jargon, or one of the given project slugs. The caller
 * uses its fallback on null. A slug that is just its title in lower case
 * ("garden" for Garden) is an everyday word and passes.
 */
export function zenWords(text: string | null | undefined, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  if (LEAKS.some((re) => re.test(t))) return null;
  // A name the operator gave an agent in Settings is a persona name too.
  const chosen = PERSONA_IDS.map(personaName).filter((name) => !PERSONA_NAMES.includes(name));
  if (chosen.some((name) => new RegExp(`(?<![\\p{L}\\d_-])${escapeRe(name)}(?![\\p{L}\\d_-])`, "u").test(t))) return null;
  for (const p of projects) {
    if (p.slug === p.title.toLowerCase()) continue;
    if (new RegExp(`(?<![\\w-])${escapeRe(p.slug)}(?![\\w-])`).test(t)) return null;
  }
  return t;
}

/** A project's name in Zen: its title, or "a project" when the title would leak (§6 fallbacks). */
export function zenProjectName(project: Pick<ProjectSummary, "slug" | "title"> | null | undefined, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): string {
  return (project && zenWords(project.title, projects)) || "a project";
}

/* ---------- An ask in Zen (§3.2, §3.3, §4.3) ---------- */

export interface ZenChoice {
  /** The card option it answers; null for "Got it" on a notice. */
  optionId: string | null;
  label: string;
  consequence: string;
  /** Marked in words: "Arcadia suggests this". */
  suggested: boolean;
}

export interface ZenAskView {
  sentence: string;
  /** One smaller line, or "". */
  line: string;
  /** The four facts, each in plain words; facts that would leak are left out. */
  facts: { term: string; value: string }[];
  /** One or two big buttons. */
  big: ZenChoice[];
  /** The rest, behind the quiet "Other choices". */
  other: ZenChoice[];
  /** "Look closer" opens this card in the full app. */
  lookCloser: boolean;
  /** Zen asks "Yes?" before sending any pick but the safe one (an ask the full app always keeps deliberate). */
  confirm: boolean;
  /** The worker's exact request, behind the quiet "Exact words" (closed in Zen). Never guarded: it is exactly what will run. */
  exact: string | null;
}

/** Arcadia's own sentence when an ask can't be put plainly (§6). */
export const ZEN_UNEXPLAINED = "Arcadia needs a decision.";

const UNKNOWN_PLAIN = /something technical I can't explain simply/i;

/**
 * How Zen puts one ask (Zen design §3.2, §3.3): the sentence, a smaller line,
 * the four facts, at most two big buttons and the rest behind "Other
 * choices". An ask Zen can't explain (no plain words a permission ask needs,
 * words that would leak, or a never-routine tier) offers only its safe pick,
 * when it has one, and "Look closer". Changes no option and no answer: the
 * choices are the card's own.
 */
export function zenAskView(card: DecisionCard, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): ZenAskView {
  const plain = card.plain?.request ? card.plain : undefined;
  const permit = card.questionKey.startsWith("permit:");
  const exact = plain?.request ?? (permit ? card.body.trim() || null : null);
  const choice = (o: CardOption, suggested: boolean): ZenChoice => ({ optionId: o.id, label: o.label, consequence: agentWords(o.consequence), suggested });
  const details = plain
    ? [
        { term: "Happens", value: plain.happens },
        { term: "Undo", value: plain.undo },
        { term: "Costs", value: plain.cost },
        { term: "Seen by", value: plain.seenBy }
      ].flatMap((f) => {
        const value = zenWords(f.value, projects);
        return value ? [{ term: f.term, value }] : [];
      })
    : [];
  const timing = card.kind === "needs-you" || card.wait ? waitFacts(card.wait) : [];
  const facts = [...details, ...timing];
  const words = zenWords(plain ? plain.sentence : card.title, projects) ?? (isStartCard(card) ? startFallback(card, projects) : null);
  const safeId = plain?.safe.optionId ?? null;
  const safe = card.options.find((o) => o.id === safeId) ?? null;
  const labelsPlain = card.options.every((o) => zenWords(o.label, projects) !== null);
  const unexplained = !words || !labelsPlain || (permit && !plain) || (plain ? plain.tier === "never-routine" || UNKNOWN_PLAIN.test(plain.sentence) : false);
  if (unexplained) {
    return {
      sentence: words ? words.replace(/[.?!]*$/, ".") : ZEN_UNEXPLAINED,
      line: words ? "" : "Look closer?",
      facts: words ? facts : timing,
      big: safe && zenWords(safe.label, projects) ? [choice(safe, false)] : [],
      other: [],
      lookCloser: true,
      confirm: false,
      // A permission ask's exact words are its request alone; any other ask Zen can't explain shows its own text.
      exact: exact ?? (permit ? null : [card.title, card.body, ...card.options.map(({ label, consequence }) => `${label}: ${consequence}`)].filter(Boolean).join("\n"))
    };
  }
  const line = plain ? "" : (zenWords(firstLine(card.body), projects) ?? "");
  if (card.options.length === 0) {
    const outage = card.kind === "product-outage";
    const big = outage ? [] : [{ optionId: null, label: "Got it", consequence: "", suggested: false }];
    return { sentence: words.replace(/[.?!]*$/, "."), line, facts, big, other: [], lookCloser: outage, confirm: false, exact };
  }
  const suggestedId = card.recommended ?? safeId;
  const first = card.options.find((o) => o.id === suggestedId) ?? card.options[0];
  const second = (safe && safe !== first ? safe : null) ?? card.options.find((o) => o !== first);
  const big = [choice(first, first.id === suggestedId), ...(second ? [choice(second, false)] : [])];
  const other = card.options.filter((o) => o !== first && o !== second).map((o) => choice(o, false));
  return {
    sentence: words.replace(/[.?!]*$/, words.endsWith("?") ? "?" : "."),
    line,
    facts,
    big,
    other,
    lookCloser: false,
    confirm: plain?.tier === "always-ask",
    exact
  };
}

/**
 * A "Start it?" card whose plan title would leak (a slug, a persona name,
 * loop jargon) still asks in plain words, so the operator can start the plan
 * from Zen: its choices are always Zen's own "Start it" and "Not now".
 */
function startFallback(card: Pick<DecisionCard, "project">, projects: readonly Pick<ProjectSummary, "slug" | "title">[]): string {
  const project = projects.find((p) => p.slug === card.project);
  const name = project ? zenWords(project.title, projects) : null;
  return name ? `Start the plan you asked for in ${name}?` : "Start the plan you asked for?";
}

/** What an answer brings about, with the loop's "worker" called an agent, as everywhere in Operator: else the guard above would drop the whole sentence. */
export const agentWords = (text: string): string => text.replace(/\ba worker\b/g, "an agent").replace(/\bworker(s?)\b/g, "agent$1");

/** What a request's body says after its first line: why it is asked, in the words it came with. */
export const bodyRest = (body: string): string => body.trim().split(/\n/).slice(1).join("\n").trim();

/** The body's first line, when it is short enough to stand under the sentence; else "". */
function firstLine(body: string): string {
  const line = body.trim().split(/\n/)[0]?.trim() ?? "";
  return line.length > 0 && line.length <= 160 ? line : "";
}

/** A "Start it?" card for drafted plans (src/loop/momentum.ts), whose answer approves them. */
export function isStartCard(card: Pick<DecisionCard, "questionKey">): boolean {
  return card.questionKey.startsWith("momentum:");
}

/**
 * What Zen says once an ask is answered (§4.3, §5.3): the result in plain
 * words. A Start says "Started" only once the host has approved the plan:
 * `card` is the answered card the host sent back, or the open card while the
 * answer still waits with Undo. A Start the host refused (src/loop/momentum.ts
 * applyMomentumAnswer) says the plan stays a draft; a paused project says
 * nothing starts yet.
 */
export function zenResult(card: DecisionCard, choice: Pick<ZenChoice, "optionId" | "consequence">, project: Pick<ProjectSummary, "slug" | "title" | "paused"> | null, projects: readonly Pick<ProjectSummary, "slug" | "title">[] = []): string {
  if (choice.optionId === null) return "Got it.";
  if (isStartCard(card)) {
    if (choice.optionId === "later") return "Not now. It waits until you start it.";
    const refused = card.answer?.refused?.length ?? 0;
    if (refused > 0) {
      // A Start it? card for one requested draft names one plan; the dry-project card can name several, and some may have started.
      if (card.questionKey.startsWith("momentum:asked:")) return "It didn't start: Arcadia couldn't approve the plan. It waits as a draft in Plans.";
      return `Not everything started: Arcadia couldn't approve ${refused === 1 ? "one plan. It waits as a draft" : `${refused} plans. They wait as drafts`} in Plans.`;
    }
    if (!card.answer) return "Starting it.";
    if (project?.paused) return `It's ready, but ${zenProjectName(project, projects)} is paused, so nothing starts yet.`;
    return "Started. The builder takes the first step next.";
  }
  const said = zenWords(choice.consequence, projects);
  return said ? `Done. ${said.replace(/[.?!]*$/, ".")}` : "Done.";
}

/* ---------- Start something (§4.4 to §4.7, §5.3) ---------- */

/**
 * The projects to offer for "Which project is it for?", suggested first: a
 * project whose name the words mention, then the last one touched, then the
 * rest by latest activity.
 */
export function suggestProjects<P extends Pick<ProjectSummary, "slug" | "title" | "lastActivityAt">>(projects: readonly P[], words: string, lastSlug: string | null = null): P[] {
  const said = words.toLowerCase();
  const named = (p: P) => (p.title.trim() && said.includes(p.title.trim().toLowerCase()) ? 1 : 0);
  return [...projects].sort(
    (a, b) => named(b) - named(a) || (b.slug === lastSlug ? 1 : 0) - (a.slug === lastSlug ? 1 : 0) || (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "")
  );
}

/** The read-back before anything is sent (§4.6). */
export function planReadBack(projectName: string, words: string): string {
  return `Ask Arcadia to plan this for ${projectName}: “${words.trim().replace(/[.]+$/, "")}”.`;
}

/**
 * The message Zen sends to the project's planner: a request for a draft plan.
 * Drafting starts nothing; the draft comes back as a "Start it?" ask.
 */
export function planRequest(words: string): string {
  return `Please draft a plan for this, for me to start when it's ready: ${words.trim()}`;
}

/* ---------- Hear status (§4.1, §5.4) ---------- */

/** "this morning", "earlier today", "yesterday", or null for longer ago, in the device's own time. */
export function sinceWords(since: Date, now: Date): string | null {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (day(since) === day(now)) return since.getHours() < 12 ? "this morning" : "earlier today";
  if (day(now) - day(since) <= 26 * 3600 * 1000 && day(now) !== day(since)) return "yesterday";
  return null;
}

/**
 * What finished since the operator last looked (§5.4): at most two, then
 * "and three more". Empty when nothing did. Step titles that would leak are
 * said as "a step".
 */
export function finishedLine(projects: readonly ProjectSummary[], since: Date, now: Date): string {
  const done = projects
    .filter((p) => p.lastDone && Date.parse(p.lastDone.at) > since.getTime())
    .sort((a, b) => (b.lastDone!.at ?? "").localeCompare(a.lastDone!.at ?? ""));
  if (done.length === 0) return "";
  const said = done.slice(0, 2).map((p) => {
    const step = zenWords(p.lastDone!.title, projects);
    return `${zenProjectName(p, projects)} finished ${step ? `“${step.replace(/[.]+$/, "")}”` : "a step"}`;
  });
  const rest = done.length - said.length;
  const when = sinceWords(since, now);
  return `${when ? `Since ${when}` : "Since you last looked"}: ${said.join(", and ")}${rest > 0 ? `, and ${count(rest)} more` : ""}.`;
}

/** What "Tell me" says (§3.5 B): the home's own sentence and line, then what finished. The words heard are the words shown. */
export function tellMe(state: Pick<ZenState, "sentence" | "line">, finished: string): string {
  return [state.sentence, state.line, finished].filter(Boolean).join(" ");
}
