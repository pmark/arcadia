/**
 * An in-memory OperatorSource over the fixtures. Writes change memory only and
 * are lost on reload. It behaves like the loop where the app depends on it
 * (answering a card resolves the task's open card), and no further.
 */
import type { FilingTest } from "../contract/filingTest.ts";
import { activeTasks, recentTasks, triesOf } from "../design/activeTasks.ts";
import { activityHistory } from "../design/activityHistory.ts";

/** Which coding agent each fixture worker ran on; the rest are unknown, as a custom worker command would be. */
const FIXTURE_AGENTS: Record<string, string> = { "talk-email": "Claude Code", "talk-typo": "Codex" };
import { checkPlaceLinks, DETECT_SOURCE_ID, type PlaceLink } from "../contract/places.ts";
import type { DevLauncherInfo } from "../contract/devServices.ts";
import { isHandLaunched, lastFinished, nextStep, planCounts, planQueue, startRefusal } from "../design/plans.ts";
import {
  OperatorError,
  type StandingAllow,
  PLAN_DRAFT_LIMITS,
  artifactFiles,
  artifactPath,
  isOpenCard,
  loopSwitchLine,
  type Board,
  type BoardStep,
  type DecisionCard,
  type Brand,
  type ConversationMessage,
  type LoopPlan,
  type PlanSave,
  type LoopProject,
  type LoopSwitch,
  type PortfolioSettings,
  DIGEST_MAX_MINUTES,
  PERSONA_NAME_MAX,
  type Persona,
  DRAWN_MARK,
  type OperatorSource,
  type LoopTask,
  type ProjectSummary,
  type SessionEntry,
  type TaskNote,
  type TaskSession,
  type TaskStatus,
  type VisitMarks,
  type WayProject,
  type WayStatus,
  type StepRevisionInput
} from "../contract/operator.ts";
import { digestFor, markSeen } from "../design/digest.ts";
import { briefSince, composeBrief } from "../design/brief.ts";
import { projectHealth } from "../design/status.ts";
import { needsYouNow } from "../design/attention.ts";
import { ownStep } from "../../../../src/loop/ownStep.ts";
import { DEFAULT_PINGS } from "../../../../src/loop/pingKinds.ts";
import { bringBack, followWait, letGo, park, planPark, planWaiting, wakeParked, type ParkFacts } from "../../../../src/loop/backBurner.ts";
import { asideAsks, asideGroups, asideKey, asideLabel, asideMembers, asideStepsOf, bringBackAside, resolveAsideScope, setAside, type AsideAnswer } from "../../../../src/loop/setAside.ts";
import { keepMessages, missingAction, missingDetails, nextCheckedAt, prepareInstruction, ticksAfterRewrite } from "../../../../src/loop/instructions.ts";
import { withCards } from "../contract/conversation.ts";
import { checkThreadKey, foldMarks, threadVerbs, withThreads, type ThreadEvent } from "../contract/threads.ts";
import { messageMover, type MessageMoveInput } from "../contract/messageMove.ts";
import {
  BRANDS,
  FIXTURE_CHECKLIST,
  FIXTURE_NOW,
  PERSONAS,
  PORTFOLIO_BRAND,
  fixtureCards,
  fixtureConversation,
  fixtureDesigns,
  fixtureDoc,
  fixtureDocs,
  fixtureProjects
} from "./data.ts";
import { fixtureBoard } from "./board.ts";
import { fixturePortfolioVelocity, fixtureVelocity } from "./velocity.ts";
import { fixtureReleases } from "./releases.ts";
import { fixtureSiteCounting, fixtureUsage } from "./usage.ts";
import { fixtureSessions } from "./sessions.ts";
import { sessionsNow } from "../../../../src/loop/sessionsNow.ts";
import { fixtureDirectSessions } from "./directSessions.ts";
import { FIXTURE_ARTIFACTS, fixtureArtifactDataUrl } from "./artifacts.ts";
import { FIXTURE_ICONS, fixtureIconDataUrl, type FixtureIcon } from "./icons.ts";
import { fixtureFolders, fixtureListing, fixtureResolve } from "./folders.ts";
import { folderNameIssue, markIssue, newProjectNote } from "../contract/newProject.ts";

/** The calendar day (YYYY-MM-DD) in the operator's time zone, as the loop's velocity counts days. */
const pacificDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** A fixture worker finishes this long after its launch, so the board can be seen moving. */
const FIXTURE_WORK_MS = 8_000;

const clone = <T>(v: T): T => structuredClone(v);

export interface FixtureSourceOptions {
  latencyMs?: number;
  now?: () => string;
  /** Receives a function that appends to the in-memory conversations (the live coordinator's log). */
  exposeLog?: (append: (message: ConversationMessage) => void) => void;
  /** Runs in the browser with no server: pictures are inlined as data URLs. */
  inBrowser?: boolean;
  /** The operator's last look at Focus, to start from (default: acknowledged at start, so not away), so the digest can be seen. */
  visits?: VisitMarks;
  /** Steps arrive prepared, as with ARCADIA_PREPARED_STEPS=1 on a host. */
  preparedSteps?: boolean;
}

/** The development services the fixture host can start from a tap (server/devServices.ts on a real host). */
export const FIXTURE_LAUNCHERS: Record<string, DevLauncherInfo[]> = {
  ppn: [{ service: "design-system", url: "https://mac.example-tailnet.ts.net:4324/", port: 4324 }]
};

export function createFixtureSource(opts: FixtureSourceOptions = {}): OperatorSource {
  const projects = new Map(fixtureProjects().map((p) => [p.slug, p]));
  // Seed attempts describe a snapshot. Only attempts started in this preview run on its clock.
  const seeded = new Set([...projects.values()].flatMap((p) => p.tasks.flatMap((task) => task.attempts)));
  const cards = fixtureCards();
  const rankedCards = () => [...cards].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const conversations = new Map<string, ConversationMessage[]>();
  const now = opts.now ?? (() => new Date().toISOString());
  let seq = 0;
  /** Each fixture dev service start, by "<slug>/<service>", and how many status reads it has had. */
  const devStarts = new Map<string, { reads: number }>();
  const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq += 1)}`;
  /** A task id shaped like the loop's (task_<10 hex>), so what the app does with real ids is tried here too. */
  const taskId = () => `task_${(Date.now().toString(16) + (seq += 1).toString(16).padStart(4, "0")).slice(-10)}`;

  // The fixtures' loop is off, with no ticking host: the honest default.
  const loop = { enabled: false, killed: false, flag: false };
  // Without a given visit, the operator acknowledged a moment ago: not away, so no recap line.
  // A host where nothing was ever acknowledged is a separate case (design/digest.ts digestStart).
  const startedAt = now();
  let visits: VisitMarks = opts.visits ?? { lastSeenAt: startedAt, digestSince: null, ackedThrough: startedAt };
  // The fixtures' shared settings: Discord on, no phone push, the default hour window.
  let filing: FilingTest = { state: "never", limit: 100, model: "haiku" };
  let shared: PortfolioSettings = {
    digestEveryMinutes: 60,
    quietNights: true,
    triage: true,
    startSteps: true,
    pings: { ...DEFAULT_PINGS },
    appUrl: null,
    push: { ntfy: { enabled: false, server: "https://ntfy.sh", topic: null, keySet: false }, pushover: { enabled: false, keysSet: false }, discord: { enabled: true, channel: null } },
    secretsFile: "~/.config/arcadia/secrets.env",
    keysProblem: null,
    agents: {
      order: ["claude"],
      split: "in-order",
      available: [
        { id: "claude", label: "Claude Code", problem: null, limitedUntil: null, models: { offered: ["haiku", "sonnet", "opus", "fable"], efforts: ["low", "medium", "high", "xhigh", "max"], sizes: { light: "haiku", standard: "sonnet", heavy: "opus" } } },
        { id: "codex", label: "Codex", problem: null, limitedUntil: null, models: { offered: ["gpt-6-luna", "gpt-5.6-terra", "gpt-6.1-sol"], efforts: ["minimal", "low", "medium", "high", "xhigh"], sizes: { light: "gpt-6-luna", standard: "gpt-5.6-terra", heavy: "gpt-6.1-sol" } } }
      ]
    },
    personaNames: PERSONAS.map((p) => ({ id: p.id, role: p.title, defaultName: p.name, name: p.name }))
  };
  /** The roster as /personas sends it: each fixed id with the name chosen in Settings › Agent names. */
  const people = (): Persona[] => PERSONAS.map((p) => ({ ...p, defaultName: p.name, name: shared.personaNames?.find((r) => r.id === p.id)?.name ?? p.name }));
  const switchView = (): LoopSwitch => ({ ...loop, on: loop.enabled && !loop.killed, line: loopSwitchLine(loop) });
  const wait = async <T>(value: T): Promise<T> => {
    if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
    return clone(value);
  };
  const get = (slug: string): LoopProject => {
    const p = projects.get(slug);
    if (!p) throw new OperatorError("not_found", `No project ${slug}`);
    return p;
  };
  const convo = (slug: string) => {
    get(slug);
    let list = conversations.get(slug);
    if (!list) conversations.set(slug, (list = fixtureConversation(slug)));
    return list;
  };
  const brands = new Map<string, Brand>(Object.entries(BRANDS));
  // A drawn mark an emoji replaced, kept to put back (as the host keeps drawnMark in theme.json).
  const drawnMarks = new Map<string, Brand["mark"]>();
  const brand = (slug: string): Brand | null => brands.get(slug) ?? null;
  // As the host's projectIcon.ts does: the chosen icon, none, or the first found.
  const iconFile = (slug: string, choice = projects.get(slug)?.settings.icon): FixtureIcon | null => {
    const found = FIXTURE_ICONS[slug] ?? [];
    if (choice === "none") return null;
    if (choice && choice !== "auto") return found.find((f) => f.path === choice) ?? null;
    return found[0] ?? null;
  };
  const iconUrl = (slug: string, icon: FixtureIcon, preview = false) =>
    opts.inBrowser
      ? fixtureIconDataUrl(icon)
      : `/api/v1/projects/${slug}/icon?${preview ? `path=${encodeURIComponent(icon.path)}&` : ""}v=fixture-${(FIXTURE_ICONS[slug] ?? []).indexOf(icon)}`;
  const icon = (slug: string): string | null => {
    const file = iconFile(slug);
    return file ? iconUrl(slug, file) : null;
  };
  const folders = fixtureFolders();
  const titleOf = (slug: string) => projects.get(slug)?.title ?? slug;
  opts.exposeLog?.((message) => void convo(message.project).push(message));
  const board = fixtureBoard();
  // The operator's thread marks, as the host keeps them in threads.jsonl: one ledger every client of this source shares.
  const threadEvents: ThreadEvent[] = [];
  const standing: StandingAllow[] = [{ id: "allow_fixture1", label: "wc -c <files or words in its copy>", createdAt: "2026-12-18T17:40:00Z", project: "arcadia" }];

  /** The fixture's stand-in for a worker: running until FIXTURE_WORK_MS has passed, then done with a PR. */
  function settleWorkers(): void {
    for (const p of projects.values()) {
      for (const task of p.tasks) {
        const last = task.attempts.at(-1);
        if (task.status !== "running" || !last || seeded.has(last) || last.endedAt || Date.now() - Date.parse(last.startedAt) < FIXTURE_WORK_MS) continue;
        task.status = "done";
        last.endedAt = now();
        last.outcome = "done";
        if (task.sourceId === DETECT_SOURCE_ID) {
          // A pretend Detect services run: one verified production site, one dev server not running, staging missing.
          const at = now();
          const own = (p.settings.links ?? []).filter((l) => !l.detected);
          const next: PlaceLink[] = [
            ...own,
            { kind: "live", name: "Web · Production", url: "https://example.com/", service: "web", env: "production", detected: { at, verified: true, evidence: "wrangler.jsonc routes; 200" } },
            { kind: "dev", name: "Web · Development", url: "http://127.0.0.1:4321/", service: "web", env: "development", detected: { at, verified: false, evidence: "astro.config.mjs port; not running" }, launch: { command: "pnpm --filter web dev", cwd: ".", port: 4321 } }
          ];
          p.settings.links = next.filter((l, i, all) => all.findIndex((o) => o.url === l.url) === i);
          p.settings.placesDetection = { at, taskId: task.id, configured: ["web · Production", "web · Development"], kept: [], unverified: ["web · Development"], missing: ["web · Staging"], conflicts: [], previews: 2, problems: [] };
          last.summary = "Detected in the fixture: web's production site and dev server; no staging.";
          last.links = [];
          continue;
        }
        last.summary = "Done in the fixture: a pretend PR is open for you to read.";
        last.links = ["https://github.com/example/fixture/pull/1"];
      }
    }
  }

  /** Each task's fixture session: a canned transcript, plus whatever Resume added. */
  const sessionExtras = new Map<string, SessionEntry[]>();
  // Notes to a running worker; the fixture worker reads one about half a minute after it is sent.
  const sessionNotes = new Map<string, TaskNote[]>();
  const NOTE_READ_MS = 30_000;
  function notesOf(task: LoopTask): TaskNote[] {
    const list = sessionNotes.get(task.id) ?? [];
    const running = task.status === "running";
    for (const note of list) {
      if (note.state !== "queued") continue;
      if (!running) note.state = "missed";
      else if (Date.now() - Date.parse(note.at) > NOTE_READ_MS) note.state = "delivered";
    }
    return list.map((n) => ({ ...n }));
  }

  /** A resumed fixture worker answers the operator and finishes after FIXTURE_WORK_MS. */
  function settleResumed(task: LoopTask): void {
    const last = task.attempts.at(-1);
    if (task.status !== "running" || !last?.resumedFrom || last.endedAt || Date.now() - Date.parse(last.startedAt) < FIXTURE_WORK_MS) return;
    task.status = "done";
    last.endedAt = now();
    last.outcome = "done";
    last.summary = "Picked up your note and pushed the change.";
    sessionExtras.get(task.id)?.push(
      { kind: "text", text: "Done. I pushed the change to the same pull request.", at: now() },
      { kind: "outcome", outcome: { kind: "done", summary: last.summary }, at: now() }
    );
  }

  function fixtureSession(slug: string, task: LoopTask): TaskSession {
    settleResumed(task);
    const attempt = [...task.attempts].reverse().find((a) => a.sessionId);
    if (!attempt?.sessionId) throw new OperatorError("invalid", `"${task.title}" has no saved session yet.`);
    const first = task.attempts.find((a) => a.sessionId === attempt.sessionId) ?? attempt;
    const at = first.startedAt;
    const entries: SessionEntry[] = [
      { kind: "brief", text: `You are working on "${task.title}".\n\nDone when:\n${task.acceptance.map((a) => `- ${a}`).join("\n")}`, at },
      { kind: "text", text: "I'll read how this part of the app works first, then make the smallest change that meets each criterion.", at },
      { kind: "tools", steps: [{ tool: "Read", target: "README.md" }, { tool: "Grep", target: "intake" }, { tool: "Read", target: "IntakePage.tsx" }], at },
      { kind: "text", text: "Found it. Making the change now, then running the checks.", at },
      { kind: "tools", steps: [{ tool: "Edit", target: "IntakePage.tsx" }, { tool: "Edit", target: "useIntakeDraft.ts" }, { tool: "Bash", target: "Run the tests", output: "> vitest run\n\n ✓ IntakePage.test.tsx (6 tests)\n ✓ useIntakeDraft.test.ts (4 tests)\n\n Test Files  2 passed (2)\n      Tests  10 passed (10)" }], at }
    ];
    if (first.endedAt) {
      entries.push({ kind: "text", text: "That's everything the criteria ask for.", at: first.endedAt });
      if (first.outcome) entries.push({ kind: "outcome", outcome: { kind: first.outcome, summary: first.summary ?? "", links: first.links }, at: first.endedAt });
    }
    entries.push(...(sessionExtras.get(task.id) ?? []));
    const latest = [...task.attempts].reverse().find((a) => a.sessionId === attempt.sessionId) ?? attempt;
    const running = task.status === "running" && !latest.endedAt;
    const refusal =
      task.status === "running" ? `${task.title} is running; wait for it to finish, then resume.`
      : task.status === "ready" ? `"${task.title}" hasn't run yet; launch it instead.`
      : task.status === "skipped" ? `"${task.title}" is skipped, so there's nothing to resume.`
      : task.openCardId && cards.some((c) => c.id === task.openCardId && isOpenCard(c) && c.kind === "needs-you") ? `"${task.title}" is waiting on a card: answer it there, and the next worker gets your answer.`
      : null;
    return { project: slug, taskId: task.id, persona: task.persona, attemptId: latest.id, sessionId: attempt.sessionId, running, found: true, entries, truncated: false, resumeRefusal: refusal, notes: notesOf(task), ...(running && task.progress ? { checklist: FIXTURE_CHECKLIST } : {}) };
  }

  function stepView(step: Omit<BoardStep, "task">): BoardStep {
    const task = step.taskId ? projects.get(step.project)?.tasks.find((t) => t.id === step.taskId) : undefined;
    return {
      ...step,
      task: task
        ? { id: task.id, status: task.status, persona: task.persona, pendingMerges: [], openCardId: task.openCardId, attempts: task.attempts.length, last: task.attempts.at(-1) ?? null }
        : null
    };
  }

  const parkFacts: ParkFacts<Omit<BoardStep, "task">> = {
    done: (s) => {
      const task = stepView(s).task;
      return !!s.doneAt || (task?.status === "done" && task.pendingMerges.length === 0);
    },
    busy: (s) => {
      const status = stepView(s).task?.status;
      return status === "running" || status === "needs-you";
    },
  };

  // The operator's answers to "still yours to do?", as the host keeps them on its board (src/loop/setAside.ts).
  const asideAnswers: AsideAnswer[] = [];
  function asidesView(): Pick<Board, "asides" | "asideAsks"> {
    const asides = asideGroups(board.steps);
    const asks = asideAsks(board.steps, [...projects.values()], asideAnswers);
    return { ...(asides.length ? { asides } : {}), ...(asks.length ? { asideAsks: asks } : {}) };
  }

  function boardView(): Board {
    // The back burner: bring back what's due, as the loop does on each read (src/loop/backBurner.ts).
    wakeParked(board.steps, new Date(now()), parkFacts.done, parkFacts.busy);
    return {
      ...board,
      ...asidesView(),
      updatedAt: board.asOf,
      // Set aside with its group: kept, off the list (src/loop/setAside.ts).
      steps: board.steps.filter((step) => !step.parked?.aside).map(stepView),
      killed: false,
      launch: { on: true, reason: null },
      refresh: { on: true, reason: null, everyMinutes: 15 },
      ...(opts.preparedSteps ? { preparedSteps: true } : {})
    };
  }

  function findStep(code: string) {
    const step = board.steps.find((s) => s.code.toUpperCase() === code.toUpperCase());
    if (!step) throw new OperatorError("not_found", `No step ${code} on the Focus Board.`);
    return step;
  }

  /** New words for a step, its earlier ones kept, as the loop's reviseStep does (src/loop/board.ts). */
  function rewrite(step: (typeof board.steps)[number], revision: StepRevisionInput, by: string) {
    const before = { at: now(), by, why: revision.why, title: step.title, detail: step.detail, ...(step.instructions ? { instructions: step.instructions } : {}) };
    step.revisions = [...(step.revisions ?? []), before].slice(-10);
    if (revision.title !== undefined) step.title = revision.title;
    if (revision.detail !== undefined) step.detail = revision.detail;
    if (revision.instructions !== undefined) {
      const earlier = { instructions: step.instructions ?? [], checked: step.checked ?? [] };
      step.checked = ticksAfterRewrite(earlier.instructions, revision.instructions, step.checked ?? []);
      step.checkedAt = nextCheckedAt(step, new Date(now()));
      step.instructions = revision.instructions;
      followWait(step, earlier, now());
    }
  }

  function withActivity(p: LoopProject) {
    const recent = new Date(Date.now() - 2 * 60_000).toISOString();
    return p.tasks.map((x) => (x.status === "running" && !x.activeAt ? { ...x, activeAt: recent } : x));
  }

  function summary(p: LoopProject): ProjectSummary {
    const counts = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 } as Record<TaskStatus, number>;
    for (const task of p.tasks) counts[task.status] += 1;
    const open = cards.filter((c) => c.project === p.slug && isOpenCard(c));
    const health = open.some(needsYouNow) ? "attention" : projectHealth(p);
    const active = p.plans.find((pl) => pl.status === "approved");
    const times = p.tasks.flatMap((t) => t.attempts.map((a) => a.endedAt ?? a.startedAt));
    return {
      slug: p.slug,
      title: p.title,
      brand: brand(p.slug),
      icon: icon(p.slug),
      summary: p.settings.paused ? "Paused." : active ? active.outcome : "Nothing planned.",
      health,
      openCards: open.length,
      counts,
      paused: p.settings.paused,
      lastActivityAt: times.sort().at(-1) ?? null,
      activeTasks: activeTasks(withActivity(p), p.settings).map((t) => ({ ...t, agent: FIXTURE_AGENTS[t.id] ?? null })),
      tries: triesOf(p.tasks),
      recentTasks: recentTasks(p.tasks, Date.parse(FIXTURE_NOW)).map((t) => ({ ...t, agent: FIXTURE_AGENTS[t.id] ?? null })),
      plans: planCounts(p),
      lastDone: lastFinished(p.tasks)
    };
  }

  /**
   * A draft plan with its steps, agents' and the operator's alike. Like the loop (src/loop/model.ts draftPlan):
   * the same caps, trimmed lines, no blank criteria, no twin titles, and a promoted idea's empty draft is filled
   * in rather than twinned. `ask` raises its "Start it?" card, as the host does for a draft.
   */
  function draftInto(slug: string, draft: PlanSave["plan"], ask = true): LoopPlan {
    const p = get(slug);
    const L = PLAN_DRAFT_LIMITS;
    const bad = (m: string) => new OperatorError("invalid", m);
    const title = draft.title.trim();
    const acceptance = draft.acceptance.map((x) => x.trim()).filter(Boolean);
    if (!title) throw bad("Plan title is required.");
    if (title.length > L.title || draft.outcome.trim().length > L.outcome) throw bad("The title or outcome is too long; say it shorter.");
    if (acceptance.length === 0) throw bad('A plan needs at least one "Done when" check.');
    if (acceptance.length > L.checks || acceptance.some((x) => x.length > L.line)) throw bad(`A plan holds at most ${L.checks} "Done when" checks of ${L.line} characters.`);
    if (draft.steps.length === 0) throw bad("A plan needs at least one step.");
    if (draft.steps.length > L.steps) throw bad(`A plan holds at most ${L.steps} steps; split it into two plans.`);
    const steps = draft.steps.map((step, i) => {
      const operator = step.owner === "operator";
      let criteria = (step.acceptance ?? []).map((x) => x.trim()).filter(Boolean);
      if (!step.title.trim()) throw bad(`Step ${i + 1} title is required.`);
      if (operator && criteria.length === 0) criteria = [`Done: ${step.title.trim()}`];
      if (criteria.length === 0) throw bad(`Step ${i + 1} ("${step.title.trim()}") needs at least one acceptance criterion.`);
      if (criteria.length > L.criteria) throw bad(`Step ${i + 1} has more than ${L.criteria} criteria; split it.`);
      return { ...step, title: step.title.trim(), acceptance: criteria };
    });
    const twin = p.plans.find((x) => x.status !== "done" && x.title.trim().toLowerCase() === title.toLowerCase());
    const empty = twin && twin.status === "draft" && !p.tasks.some((t) => t.planId === twin.id) ? twin : null;
    if (twin && !empty) throw new OperatorError("conflict", `A plan called "${twin.title}" is already here (${twin.status}); change that one instead of making a second.`);
    let n = p.plans.length + 1;
    while (p.plans.some((x) => x.id === `plan-${n}`)) n += 1;
    const plan: LoopPlan = empty ?? {
      id: `plan-${n}`,
      moduleId: null,
      title,
      outcome: draft.outcome,
      acceptance,
      status: "draft",
      proposalId: null,
      priority: p.plans.length + 1,
      approvedAt: null,
      source: { kind: "coordinator" }
    };
    plan.acceptance = acceptance;
    if (empty && !empty.outcome.trim()) empty.outcome = draft.outcome;
    if (!empty) p.plans.push(plan);
    let previous: string | null = null;
    steps.forEach((step, i) => {
      const taskId = `${plan.id}-t${i + 1}`;
      const operator = step.owner === "operator" ? {
        owner: "operator" as const,
        instructions: (step.instructions?.length ? step.instructions : [step.title]).map((line, index) => {
          const part = typeof line === "string" ? { text: line } : line;
          return prepareInstruction(index === 0 && missingAction(part) ? { ...part, text: step.title } : part);
        })
      } : {};
      p.tasks.push({ id: taskId, planId: plan.id, title: step.title, acceptance: step.acceptance, persona: step.persona ?? "ellis" /* the loop infers one; the fixture keeps it simple */, status: "ready", dependsOn: draft.inOrder === false || !previous ? [] : [previous], order: i + 1, attempts: [], openCardId: null, ...operator });
      previous = taskId;
    });
    if (!ask) return plan;
    // Like the host (server/loopSource.ts draftPlan): the draft comes back as one "Start it?" card (src/loop/momentum.ts askedCard).
    const first = steps[0];
    cards.push({
      id: id("card"),
      project: slug,
      taskId: null,
      kind: "needs-you",
      questionKey: `momentum:asked:${plan.id}`,
      title: `Start "${plan.title}"?`,
      body: `${steps.length} ${steps.length === 1 ? "step" : "steps"}. The first: ${first.title.replace(/[.]+$/, "")}.`,
      links: [],
      options: [
        { id: "start-all", label: "Start it", consequence: `"${plan.title}" is approved and its first step starts on the next tick.` },
        { id: "later", label: "Not now", consequence: "Nothing starts. The plan waits as a draft in Plans." }
      ],
      recommended: "start-all",
      createdAt: now(),
      batchId: null,
      answer: null
    });
    return plan;
  }

  return {
    // The fixtures hold no vision ledger: say so honestly, as a host without one does.
    vision: async () => {
      throw new OperatorError("unavailable", "Vision is unavailable in the fixtures.");
    },
    saveVision: async () => {
      throw new OperatorError("unavailable", "Vision is unavailable in the fixtures.");
    },
    answerMilestone: async () => {
      throw new OperatorError("unavailable", "Vision is unavailable in the fixtures.");
    },
    changeTradeOffs: async () => {
      throw new OperatorError("unavailable", "Vision is unavailable in the fixtures.");
    },
    reviewSuggestion: async () => {
      throw new OperatorError("unavailable", "Vision is unavailable in the fixtures.");
    },
    weather: () => {
      const open = cards.filter(needsYouNow);
      const failed = [...projects.values()].flatMap((p) => p.tasks).filter((t) => t.status === "failed" && !open.some((c) => c.kind === "failed" && c.taskId === t.id)).length;
      return wait({
        health: failed ? ("failed" as const) : ("working" as const),
        line: failed ? `${failed} ${failed === 1 ? "task" : "tasks"} failed.` : "Arcadia is running.",
        reasons: [`${open.length} open cards`, `${failed} failed tasks`],
        at: FIXTURE_NOW
      });
    },
    sessionsNow: () => Promise.resolve(sessionsNow(fixtureSessions(24))),
    allSessions: (hours) => Promise.resolve(fixtureSessions(hours)),
    ...fixtureDirectSessions(),
    activity: async (query) => activityHistory([...projects.values()], cards, query, new Date(FIXTURE_NOW), (task) => FIXTURE_AGENTS[task.id] ?? null),
    workPriority: () => Promise.resolve(null),
    triage: () => Promise.resolve(null),
    portfolio: () =>
      wait({ id: "pmark", title: "Portfolio", brand: PORTFOLIO_BRAND, projects: [...projects.values()].map(summary) }),
    // As a host does: a running worker carries when it last wrote. The fixture's run "now", unless the data says it went quiet.
    project: (slug) => {
      const p = get(slug);
      return wait({ ...p, tasks: withActivity(p), brand: brand(slug), icon: icon(slug), ...(FIXTURE_LAUNCHERS[slug] ? { launchers: FIXTURE_LAUNCHERS[slug] } : {}) });
    },
    personas: () => wait(people()),
    conversation: (slug, o) => {
      const own = cards.filter((c) => c.project === slug);
      const steps = board.steps.filter((s) => s.project === slug).map(stepView);
      let list = withThreads(withCards(convo(slug), own, slug), { tasks: get(slug).tasks, cards: own, steps, marks: foldMarks(threadEvents, slug) });
      if (o?.about) {
        const key = checkThreadKey(o.about);
        list = list.filter((m) => m.thread?.key === key);
      }
      if (o?.before) {
        const i = list.findIndex((m) => m.id === o.before);
        if (i >= 0) list = list.slice(0, i);
      }
      return wait(o?.limit ? list.slice(-o.limit) : list);
    },
    ...(() => {
      const verbs = threadVerbs({
        read: (slug) =>
          Promise.resolve().then(() => {
            const p = get(slug);
            const own = cards.filter((c) => c.project === slug);
            return { messages: withCards(convo(slug), own, slug), tasks: p.tasks, cards: own, steps: board.steps.filter((s) => s.project === slug).map(stepView) };
          }),
        events: () => threadEvents,
        append: (event) => void threadEvents.push(event),
        now
      });
      return {
        threads: (slug: string, o?: Parameters<typeof verbs.threads>[1]) => verbs.threads(slug, o).then(wait),
        markThreadSeen: (slug: string, key: string, input?: Parameters<typeof verbs.markThreadSeen>[2]) => verbs.markThreadSeen(slug, key, input).then(wait),
        unmarkThreadSeen: (slug: string, key: string) => verbs.unmarkThreadSeen(slug, key).then(wait),
        addThread: (slug: string, input: Parameters<typeof verbs.addThread>[1]) => verbs.addThread(slug, input).then(wait),
        moveMessage: (slug: string, messageId: string, input: MessageMoveInput) => messageMover({
          read: (s) => Promise.resolve().then(() => {
            const own = cards.filter((c) => c.project === s);
            return { messages: withCards(convo(s), own, s), tasks: get(s).tasks, cards: own, steps: board.steps.filter((x) => x.project === s).map(stepView) };
          }),
          title: (s) => Promise.resolve().then(() => get(s).title),
          events: () => threadEvents,
          append: (event) => void threadEvents.push(event),
          now,
          transfer: (from, to, moved) => {
            const ids = new Set(moved.map((m) => m.id));
            const there = convo(to);
            for (const m of moved) if (!there.some((x) => x.id === m.id)) there.push(m);
            there.sort((a, b) => a.at.localeCompare(b.at));
            conversations.set(from, convo(from).filter((m) => !ids.has(m.id)));
          }
        })(slug, messageId, input).then(wait)
      };
    })(),
    say: (slug, text) => {
      const list = convo(slug);
      const message: ConversationMessage = { id: id("msg"), project: slug, at: now(), from: { kind: "operator" }, parts: [{ kind: "text", text }] };
      list.push(message);
      // Fixture coordinator: acknowledge so the UI has a reply to render.
      list.push({
        id: id("msg"),
        project: slug,
        at: now(),
        from: { kind: "persona", persona: "rowan" },
        parts: [{ kind: "text", text: "I saved your message in this sample project." }]
      });
      return wait(message);
    },
    cards: (o) =>
      wait(
        rankedCards()
          .filter((c) => (o?.project ? c.project === o.project : true))
          .filter((c) => (o?.open === undefined ? true : o.open ? isOpenCard(c) : !!c.answer))
      ),
    answerCard: (cardId, input) => {
      const card = cards.find((c) => c.id === cardId);
      if (!card) throw new OperatorError("not_found", `No card ${cardId}`);
      if (card.answer) throw new OperatorError("conflict", "Card already answered");
      if (card.kind === "fix-it") {
        if (input.optionId !== "fixed" && input.optionId !== "check-wrong") throw new OperatorError("invalid", "A fix-it card takes fixed or check-wrong");
        card.answer = { optionId: input.optionId, note: input.note ?? null, answeredAt: now(), by: "operator" };
        return wait(card);
      }
      const optionId = card.options.length ? input.optionId : null;
      if (card.options.length && !card.options.some((o) => o.id === optionId)) throw new OperatorError("invalid", "Unknown option");
      card.answer = { optionId, note: input.note ?? null, answeredAt: now(), by: "operator" };
      // A "Start it?" card for one draft (src/loop/momentum.ts): Start approves the plan.
      if (card.questionKey.startsWith("momentum:asked:") && optionId === "start-all") {
        const plan = projects.get(card.project)?.plans.find((x) => x.id === card.questionKey.slice("momentum:asked:".length));
        if (plan && plan.status === "draft") {
          plan.status = "approved";
          plan.approvedAt = now();
        } else if (!plan) card.answer.refused = ["The plan no longer exists."];
      }
      const task = card.taskId ? projects.get(card.project)?.tasks.find((t) => t.id === card.taskId) : undefined;
      if (task && task.openCardId === card.id) {
        task.openCardId = null;
        // Fixture convention: options with these ids skip the task, as their consequences say.
        if (optionId === "skip" || optionId === "none") task.status = "skipped";
        else if (task.status === "needs-you") task.status = "ready";
      }
      return wait(card);
    },
    raiseCard: (slug, input) => {
      get(slug);
      const question = input.question.trim().replace(/\s+/g, " ");
      if (!question || input.options.length < 2 || input.options.length > 4) throw new OperatorError("invalid", "A card needs a question and two to four options.");
      const same = (c: DecisionCard) => c.project === slug && c.taskId === null && c.title.toLowerCase() === question.toLowerCase();
      const answered = cards.find((c) => same(c) && c.answer);
      if (answered) return wait({ status: "already-answered" as const, card: answered });
      const open = cards.find((c) => same(c) && !c.answer);
      if (open) return wait({ status: "reused-open" as const, card: open });
      const options = input.options.map((o, i) => ({ id: `o${i + 1}`, label: o.label.trim(), consequence: o.consequence.trim() }));
      const card: DecisionCard = {
        id: id("card"),
        project: slug,
        taskId: null,
        kind: "needs-you",
        questionKey: `coordinator:${question.toLowerCase()}`,
        title: question,
        body: input.body.trim(),
        links: input.links ?? [],
        options,
        recommended: input.recommended == null ? null : (options[input.recommended]?.id ?? null),
        createdAt: now(),
        batchId: null,
        answer: null
      };
      cards.push(card);
      return wait({ status: "raised" as const, card });
    },
    addTask: (slug, oneLine) => {
      const p = get(slug);
      const plan = p.plans.find((pl) => pl.status === "approved") ?? p.plans[0];
      if (!plan) throw new OperatorError("conflict", "Project has no plan to add a task to");
      const task = {
        id: id(`${plan.id}-t`),
        planId: plan.id,
        title: oneLine,
        acceptance: [],
        persona: "rowan" as const,
        status: "ready" as const,
        dependsOn: [],
        order: Math.max(0, ...p.tasks.map((t) => t.order)) + 1,
        attempts: [],
        openCardId: null
      };
      p.tasks.push(task);
      return wait(task);
    },
    addProposal: (slug, draft) => {
      const p = get(slug);
      if (draft.moduleId && !p.modules.some((m) => m.id === draft.moduleId)) throw new OperatorError("invalid", "Unknown module");
      const proposal = { id: id("p"), ...draft, status: "exploring" as const, planId: null };
      p.proposals.push(proposal);
      return wait(proposal);
    },
    promoteProposal: (slug, proposalId) => {
      const p = get(slug);
      const proposal = p.proposals.find((x) => x.id === proposalId);
      if (!proposal) throw new OperatorError("not_found", "No such proposal");
      if (proposal.status !== "exploring") throw new OperatorError("conflict", "Only an exploring proposal can be promoted");
      const plan = {
        id: id("plan"),
        moduleId: proposal.moduleId,
        title: proposal.title,
        outcome: proposal.body.split(". ")[0] ?? proposal.title,
        status: "draft" as const,
        proposalId,
        priority: p.plans.length + 1,
        approvedAt: null
      };
      p.plans.push(plan);
      proposal.status = "promoted";
      proposal.planId = plan.id;
      return wait(plan);
    },
    approvePlan: (slug, planId) => {
      const plan = get(slug).plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      if (plan.status !== "draft" && plan.status !== "paused") throw new OperatorError("conflict", `Plan is ${plan.status}`);
      plan.status = "approved";
      plan.approvedAt = now();
      return wait(plan);
    },
    draftPlan: (slug, draft) => wait(draftInto(slug, draft)),
    savePlan: (slug, save) => {
      // Like the loop (src/loop/savePlan.ts), kept short: the same draft, then placed; queueing needs the operator's words.
      const to = save.place?.to;
      if (!["draft", "queued", "first", "back-burner"].includes(to)) throw new OperatorError("invalid", "Nothing was saved. Say where it goes: draft, queued, first, back-burner.");
      if (to === "back-burner" && !save.place.wake) throw new OperatorError("invalid", "Nothing was saved. The back burner needs its way back.");
      const words = save.operatorWords?.trim() ?? "";
      const wantsQueue = to === "queued" || to === "first" || (to === "back-burner" && save.place.comesBackAs === "queued");
      // A draft left in the queue gets its "Start it?" card, as the host's does.
      const plan = draftInto(slug, save.plan, to !== "back-burner" && !(wantsQueue && words));
      const heldAsDraft = wantsQueue && !words ? "Queueing needs the operator's own words, quoted with the request; it was saved as a draft." : null;
      if (wantsQueue && words) {
        plan.status = "approved";
        plan.approvedAt = now();
        if (to === "first") {
          const p = get(slug);
          for (const other of p.plans) if (other !== plan) other.priority += 1;
          plan.priority = 1;
        }
      }
      if (to === "back-burner") plan.parked = { wake: save.place.wake, at: now(), by: "operator", ...(save.place.why ? { why: save.place.why } : {}) } as LoopPlan["parked"];
      const steps = get(slug).tasks.filter((t) => t.planId === plan.id);
      const where = plan.parked ? "on the back burner" : plan.status === "approved" ? (to === "first" ? "as queued, first in line" : "as queued") : "as a draft";
      const reply = [
        `Saved "${plan.title}" in ${get(slug).title} ${where}.`,
        `Link: #/p/${slug}/plan/${plan.id}`,
        `Agents' steps (${steps.filter((t) => t.owner !== "operator").length}), your steps (${steps.filter((t) => t.owner === "operator").length}).`,
        ...steps.flatMap((task, i) => {
          if (task.owner !== "operator") return [];
          const missing = missingDetails(task.instructions ?? [], i + 1 < steps.length, !missingAction(save.plan.steps[i].instructions?.[0]));
          return missing.length ? [`  “${task.title}” is missing ${missing.join(", ")}.`] : [];
        }),
        `Saved at ${new Date(now()).toLocaleString("en-US", { timeZone: "America/Los_Angeles", timeZoneName: "short" })}.`,
        ...(heldAsDraft ? [heldAsDraft] : [])
      ];
      return wait({ plan, created: true, heldAsDraft, link: null, reply });
    },
    revisePlan: (slug, planId, revision) => {
      // Like the loop (src/loop/model.ts revisePlan), kept short: draft only, every step named, the left-out ones withdrawn.
      const p = get(slug);
      const plan = p.plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      if (plan.status !== "draft") throw new OperatorError("conflict", `"${plan.title}" is ${plan.status}; only a draft plan's steps can be revised.`);
      const acceptance = revision.acceptance.map((l) => l.trim()).filter(Boolean);
      if (acceptance.length === 0) throw new OperatorError("invalid", 'A plan needs at least one "Done when" check.');
      const live = p.tasks.filter((t) => t.planId === planId && !t.withdrawn).sort((a, b) => a.order - b.order);
      const kept = revision.steps.map((step, i) => {
        const task = live.find((t) => t.id === step.id);
        if (!task) throw new OperatorError("conflict", `Step ${step.id} isn't in "${plan.title}" any more; look again and revise it.`);
        const criteria = step.acceptance.map((l) => l.trim()).filter(Boolean);
        if (!step.title.trim() || criteria.length === 0) throw new OperatorError("invalid", `Step ${i + 1} needs a title and at least one acceptance criterion.`);
        return { task, title: step.title.trim(), criteria };
      });
      const stamp = now();
      plan.acceptance = acceptance;
      plan.updatedAt = stamp;
      kept.forEach(({ task, title, criteria }, i) => Object.assign(task, { title, acceptance: criteria, order: i + 1, dependsOn: i === 0 ? [] : [kept[i - 1].task.id], updatedAt: stamp }));
      for (const t of live) if (!kept.some((k) => k.task.id === t.id)) Object.assign(t, { withdrawn: true, status: t.status === "ready" ? "skipped" : t.status, updatedAt: stamp });
      return wait(plan);
    },
    movePlan: (slug, planId, to, past) => {
      const p = get(slug);
      const plan = p.plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      if (plan.status === "done") throw new OperatorError("invalid", `"${plan.title}" is done; only plans still to do are in the queue.`);
      if (isHandLaunched(plan)) throw new OperatorError("invalid", `"${plan.title}" holds work you start one step at a time; it isn't in the queue.`);
      // Like the loop (src/loop/model.ts movePlan): move, then renumber 1..n.
      const queue = planQueue(p.plans);
      const at = queue.indexOf(plan);
      queue.splice(at, 1);
      const other = past ? queue.findIndex((x) => x.id === past) : -1;
      if (past && other < 0) throw new OperatorError("invalid", `Plan ${past} isn't in the queue.`);
      if (other >= 0 && (to === "up" ? other >= at : other < at)) throw new OperatorError("conflict", "The queue changed since you looked; look again and move it.");
      const target = to === "top" ? 0 : other >= 0 ? (to === "up" ? other : other + 1) : to === "up" ? Math.max(0, at - 1) : Math.min(queue.length, at + 1);
      queue.splice(target, 0, plan);
      const stamp = now();
      queue.forEach((x, i) => {
        if (x.priority !== i + 1) {
          x.priority = i + 1;
          x.updatedAt = stamp;
        }
      });
      return wait(queue);
    },
    pausePlan: (slug, planId) => {
      const plan = get(slug).plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      if (isHandLaunched(plan)) throw new OperatorError("invalid", `"${plan.title}" holds work you start one step at a time; there is nothing to pause.`);
      if (plan.status !== "approved") throw new OperatorError("invalid", `"${plan.title}" is ${plan.status}; only a started plan can be paused.`);
      plan.status = "paused";
      plan.updatedAt = now();
      return wait(plan);
    },
    startPlan: (slug, planId) => {
      const p = get(slug);
      const plan = p.plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      const refused = startRefusal(plan);
      if (refused) throw new OperatorError("conflict", refused);
      if (!p.tasks.some((t) => t.planId === planId)) throw new OperatorError("conflict", `Plan ${planId} has no tasks; add at least one before approving.`);
      // The loop's approval check: every step needs criteria (src/loop/model.ts setPlanStatus).
      const bare = p.tasks.find((t) => t.planId === planId && t.acceptance.length === 0);
      if (bare && plan.status !== "approved") throw new OperatorError("conflict", `Task "${bare.title}" has no acceptance criteria; every task needs at least one before approval.`);
      if (plan.status !== "approved") {
        plan.status = "approved";
        plan.approvedAt = now();
      }
      const tasks = p.tasks.filter((t) => t.planId === planId).sort((a, b) => a.order - b.order);
      const next = nextStep(planId, p.tasks);
      // The loop's notes when nothing can start (src/loop/api.ts nothingToStart).
      if (!next) {
        const note = tasks.some((t) => t.status === "running")
          ? "A step is already running. The next one starts when it ends."
          : tasks.some((t) => t.status === "needs-you")
            ? "A step is waiting on you. Answer its card and the plan goes on."
            : tasks.some((t) => t.status === "failed")
              ? "A step failed. Open it to start it again or skip it."
              : "No step is ready to start yet.";
        return wait({ plan, taskId: null, note });
      }
      next.status = "running";
      next.attempts.push({ id: `a${next.attempts.length + 1}`, persona: next.persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], launchedBy: "operator" });
      return wait({ plan, taskId: next.id, note: null });
    },
    setPaused: (slug, paused) => {
      const p = get(slug);
      p.settings.paused = paused;
      return wait(p.settings);
    },
    standingAllows: () => wait(standing.map((rule) => ({ ...rule }))),
    removeStandingAllow: (id) => {
      const at = standing.findIndex((rule) => rule.id === id);
      if (at === -1) return Promise.reject(new OperatorError("not_found", "That rule is already gone."));
      standing.splice(at, 1);
      return wait({ removed: id });
    },
    setAutoMode: (slug, on) => {
      const p = get(slug);
      p.settings.autoMode = on;
      return wait(p.settings);
    },
    renameProject: (slug, title) => {
      const p = get(slug);
      const name = title.replace(/\s+/g, " ").trim();
      if (!name || [...name].length > 80) return Promise.reject(new OperatorError("invalid", "A project's name must be 1 to 80 characters."));
      p.title = name;
      const entry = board.projects.find((item) => item.slug === slug);
      if (entry) entry.title = name;
      return wait({ slug, title: name });
    },
    updateSettings: (slug, patch) => {
      const p = get(slug);
      for (const key of ["maxConcurrent", "maxStartsPerDay", "maxAttempts", "stallMinutes", "maxRunMinutes"] as const) {
        const v = patch[key];
        if (v !== undefined && (!Number.isInteger(v) || v < 1)) return Promise.reject(new OperatorError("invalid", `${key} must be a whole number of at least 1.`));
      }
      const next = { ...patch };
      if (next.instructions !== undefined) next.instructions = next.instructions.trim();
      if (next.reviewSkill !== undefined) next.reviewSkill = next.reviewSkill.trim();
      if (next.icon !== undefined) {
        next.icon = next.icon.trim();
        if (next.icon !== "auto" && next.icon !== "none" && !iconFile(slug, next.icon))
          return Promise.reject(new OperatorError("invalid", `${next.icon} isn't an image inside the project's folder (at most 256 KB).`));
      }
      if (next.links !== undefined) {
        try {
          next.links = checkPlaceLinks(next.links);
        } catch (error) {
          return Promise.reject(new OperatorError("invalid", error instanceof Error ? error.message : String(error)));
        }
      }
      p.settings = { ...p.settings, ...next };
      return wait(p.settings);
    },
    moveProject: (slug, input) => {
      const p = get(slug);
      if (p.tasks.some((t) => t.status === "running") && input.repoPath && input.repoPath !== p.repoPath)
        return Promise.reject(new OperatorError("conflict", "The folder can't move while a worker runs."));
      if (input.repoPath) p.repoPath = input.repoPath.trim();
      if (input.memoryIndex) p.memoryIndex = input.memoryIndex.trim();
      return wait({ repoPath: p.repoPath, memoryIndex: p.memoryIndex });
    },
    setTheme: (slug, input) => {
      const p = get(slug);
      const accent = input.accent.trim().toLowerCase();
      const mark = input.mark.trim();
      if (!/^#[0-9a-f]{6}$/.test(accent)) return Promise.reject(new OperatorError("invalid", "Pick a colour, written #rrggbb."));
      if (mark !== DRAWN_MARK && markIssue(mark)) return Promise.reject(new OperatorError("invalid", "A mark is one emoji."));
      const was = brands.get(slug);
      // As the host does: the tint and sky the theme had stay; an empty mark is the name's first letter; a drawn mark an emoji replaces is kept to put back.
      const drawn = was?.mark.kind === "path" ? was.mark : drawnMarks.get(slug);
      if (mark === DRAWN_MARK && !drawn) return Promise.reject(new OperatorError("invalid", "This room has no drawn mark; pick an emoji or the first letter."));
      if (drawn) drawnMarks.set(slug, drawn);
      const next: Brand = {
        ...was,
        name: p.title,
        accent,
        tintAlpha: was ? was.tintAlpha : 0.06,
        mark: mark === DRAWN_MARK && drawn ? drawn : { kind: "emoji", value: mark || p.title.charAt(0).toUpperCase() }
      };
      brands.set(slug, next);
      return wait(next);
    },
    digest: () => wait(digestFor(visits, [...projects.values()], cards, new Date(now()))),
    brief: (opts) => wait(composeBrief([...projects.values()], rankedCards(), briefSince(visits, new Date(now())), new Date(now()), opts?.timeZone)),
    seen: (input) => wait((visits = markSeen(visits, new Date(now()), input?.ack === true, input?.through))),
    portfolioSettings: () => wait(shared),
    filingTest: () => wait(filing),
    // The sample finishes on the next read, with invented scores.
    startFilingTest: () => {
      const startedAt = new Date(now()).toISOString();
      const started = { ...filing, state: "running" as const, startedAt };
      filing = { limit: 100, model: "haiku", state: "done", startedAt, finishedAt: startedAt, messages: 40, projects: { right: 30, wrongButSure: 1, asked: 9 }, threads: { right: 20, wrongButSure: 1, asked: 19 }, threadsConfirmed: 4, unanswered: 0, passes: false };
      return wait(started);
    },
    updatePortfolioSettings: (patch) => {
      const next: PortfolioSettings = clone(shared);
      if (patch.digestEveryMinutes !== undefined) {
        if (!Number.isInteger(patch.digestEveryMinutes) || patch.digestEveryMinutes < 0 || patch.digestEveryMinutes > DIGEST_MAX_MINUTES) return Promise.reject(new OperatorError("invalid", `The digest window is a whole number of minutes from 0 to ${DIGEST_MAX_MINUTES}.`));
        next.digestEveryMinutes = patch.digestEveryMinutes;
      }
      if (patch.quietNights !== undefined) next.quietNights = patch.quietNights;
      if (patch.triage !== undefined) next.triage = patch.triage;
      if (patch.startSteps !== undefined) next.startSteps = patch.startSteps;
      if (patch.pings) next.pings = { ...DEFAULT_PINGS, ...next.pings, ...patch.pings };
      if (patch.appUrl !== undefined) {
        const url = patch.appUrl?.trim() ?? "";
        if (url && !/^https?:\/\/[^\s/?#]+[^\s?#]*$/.test(url)) return Promise.reject(new OperatorError("invalid", "The app address must be a plain http(s) URL with no query or fragment."));
        next.appUrl = url ? url.replace(/\/+$/, "") : null;
      }
      if (patch.ntfy) {
        if (patch.ntfy.topic !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(patch.ntfy.topic.trim())) return Promise.reject(new OperatorError("invalid", "An ntfy topic is 1 to 64 letters, digits, - or _."));
        if (patch.ntfy.server !== undefined) next.push.ntfy.server = patch.ntfy.server.trim();
        if (patch.ntfy.topic !== undefined) next.push.ntfy.topic = patch.ntfy.topic.trim();
        if (patch.ntfy.enabled !== undefined) next.push.ntfy.enabled = patch.ntfy.enabled;
        if (next.push.ntfy.enabled && !next.push.ntfy.topic) next.push.ntfy.topic = "arcadia-fixture-topic";
      }
      if (patch.pushover?.enabled !== undefined) {
        if (patch.pushover.enabled && !next.push.pushover.keysSet) return Promise.reject(new OperatorError("invalid", `Pushover needs ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ${next.secretsFile} (owner-only, chmod 600) or in the environment.`));
        next.push.pushover.enabled = patch.pushover.enabled;
      }
      if (patch.discord) {
        if (patch.discord.enabled !== undefined) next.push.discord.enabled = patch.discord.enabled;
        if (patch.discord.channel !== undefined) next.push.discord.channel = patch.discord.channel?.trim().toLowerCase() || null;
      }
      if (patch.agents) {
        if (patch.agents.order.length === 0) return Promise.reject(new OperatorError("invalid", "Keep at least one coding agent on."));
        // Like the loop: a save without model defaults keeps them; null clears them.
        const models = "models" in patch.agents ? patch.agents.models ?? undefined : next.agents!.models;
        next.agents = { ...next.agents!, ...patch.agents, models };
        if (!models) delete next.agents.models;
      }
      if (patch.personaNames) {
        const rows = next.personaNames ?? [];
        for (const [id, raw] of Object.entries(patch.personaNames)) {
          const row = rows.find((r) => r.id === id);
          if (!row) return Promise.reject(new OperatorError("invalid", `There is no agent "${id}".`));
          const name = raw?.replace(/\s+/g, " ").trim() || row.defaultName;
          if (name.length > PERSONA_NAME_MAX || !/^\p{L}[\p{L}\p{M} '’.-]*$/u.test(name)) return Promise.reject(new OperatorError("invalid", `A name is up to ${PERSONA_NAME_MAX} letters, starting with a letter (spaces, - and ' allowed).`));
          row.name = name;
        }
        const taken = rows.find((r) => rows.some((o) => o !== r && (o.name.toLowerCase() === r.name.toLowerCase() || o.defaultName.toLowerCase() === r.name.toLowerCase())));
        if (taken) return Promise.reject(new OperatorError("invalid", `${taken.name} is another agent's name: pick another, so nobody is mistaken for someone else.`));
      }
      shared = next;
      return wait(shared);
    },
    way: () => wait(fixtureWay([...projects.values()])),
    loopSwitch: () => wait(switchView()),
    setLoop: (on) => {
      loop.enabled = on;
      if (on) loop.killed = false;
      return wait(switchView());
    },
    docs: (slug) => {
      const p = get(slug);
      return wait({ project: slug, indexPath: p.memoryIndex, entries: fixtureDocs(slug) });
    },
    designs: (slug) => {
      get(slug);
      return wait(fixtureDesigns(slug));
    },
    velocity: (slug) => wait(fixtureVelocity(slug, get(slug).title, pacificDay(now()))),
    portfolioVelocity: () => wait(fixturePortfolioVelocity(pacificDay(now()))),
    releases: () => wait(fixtureReleases(pacificDay(now()))),
    usage: (slug) => wait(fixtureUsage(slug, get(slug).title, pacificDay(now()))),
    siteCounting: () => wait(fixtureSiteCounting([...projects.values()].filter((p) => fixtureUsage(p.slug, p.title, pacificDay(now())).live), pacificDay(now()))),
    doc: (slug, path) => {
      get(slug);
      const body = fixtureDoc(slug, path);
      if (!body) throw new OperatorError("not_found", `No doc ${path}`);
      return wait(body);
    },
    folders: async (at) => {
      const full = fixtureResolve(folders, at);
      if (!full) throw new OperatorError("not_found", `There's no folder at ${at}.`);
      return wait(fixtureListing(folders, full, titleOf));
    },
    createProject: async (input) => {
      const base = fixtureResolve(folders, input.path);
      if (!base) throw new OperatorError("not_found", `There's no folder at ${input.path}.`);
      if (!input.title.trim()) throw new OperatorError("invalid", "Give the project a name.");
      if (input.title.trim().length > 80) throw new OperatorError("invalid", "That name is too long; keep it under 80 letters.");
      if (markIssue(input.mark)) throw new OperatorError("invalid", "A mark is one emoji.");
      if (!input.makeFolder && base === "/Users/you") throw new OperatorError("invalid", "~ itself can't be a project. Pick the folder inside it that holds the project.");
      const folderIssue = input.makeFolder ? folderNameIssue(input.makeFolder) : null;
      if (folderIssue) throw new OperatorError("invalid", folderIssue);
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(input.slug)) throw new OperatorError("invalid", "The short name can use only small letters, numbers and dashes.");
      if (!/^#[0-9a-f]{6}$/i.test(input.accent)) throw new OperatorError("invalid", "Pick a colour.");
      const did: string[] = [];
      let full = base;
      if (input.makeFolder) full = `${base}/${input.makeFolder.trim()}`;
      // Like the loop: the same short name on the same folder finishes that project instead of refusing it.
      const resuming = projects.get(input.slug)?.repoPath === full;
      if (projects.has(input.slug) && !resuming) throw new OperatorError("conflict", `There's already a project called ${titleOf(input.slug)} (${input.slug}). Pick another short name.`);
      const here = folders.get(full)?.project;
      if (here && here !== input.slug) throw new OperatorError("conflict", `That folder is already the project ${titleOf(here)}.`);
      if (input.makeFolder && folders.has(full) && !resuming) throw new OperatorError("conflict", `${input.makeFolder} already exists. Pick it instead, or use another name.`);
      if (input.makeFolder && !folders.has(full)) {
        folders.set(full, {});
        did.push(`Made the folder ${full.replace(/^\/Users\/you/, "~")}.`);
      }
      const facts = folders.get(full)!;
      if (!facts.git && input.startGit) {
        facts.git = true;
        did.push("Started a git repository.");
      }
      if (input.github && facts.git && !facts.github) {
        facts.github = input.github;
        did.push(`Connected it to github.com/${input.github}.`);
      }
      const title = input.title.trim();
      brands.set(input.slug, { name: title, accent: input.accent, tintAlpha: 0.06, mark: { kind: "emoji", value: input.mark || title.charAt(0) } });
      did.push("Saved its colour and mark in docs/design/theme.json.");
      if (!resuming) projects.set(input.slug, {
        slug: input.slug,
        title,
        repoPath: full,
        memoryIndex: "docs/INDEX.md",
        settings: { maxConcurrent: 1, maxStartsPerDay: 6, maxAttempts: 2, paused: false },
        modules: [],
        proposals: [],
        plans: [],
        tasks: []
      });
      facts.project = input.slug;
      did.push(resuming ? `${title} was already registered with Arcadia.` : `Registered ${title} with Arcadia.`);
      did.push(facts.hasIndex ? "Kept its memory index, docs/INDEX.md." : "Started its memory index, docs/INDEX.md.");
      facts.hasIndex = true;
      const onBoard = board.projects.some((p) => p.slug === input.slug);
      if (!onBoard) board.projects.push({ slug: input.slug, title, goal: input.goal.trim(), stand: [], registered: true, ...(facts.github ? { repo: facts.github } : {}) });
      did.push(onBoard ? "It was already on the Focus Board." : "Put it on the Focus Board.");
      if (!conversations.get(input.slug)?.length) conversations.set(input.slug, [{ id: id("msg"), project: input.slug, at: now(), from: { kind: "system" }, parts: [{ kind: "text", text: newProjectNote(title, input.goal) }] }]);
      return wait({ slug: input.slug, title, path: full, did });
    },
    board: () => {
      settleWorkers();
      return wait(boardView());
    },
    refreshBoard: async () => {
      // The fixture "reads GitHub" by stamping the time; its pull requests stay as invented.
      board.refreshedAt = now();
      for (const step of board.steps) if (step.live) step.live = { ...step.live, readAt: board.refreshedAt };
      return wait(boardView());
    },
    launchStep: (code) => {
      settleWorkers();
      const step = findStep(code);
      if (step.kind === "you") throw new OperatorError("invalid", `${step.code} is yours to do; only agent steps launch.`);
      if (step.doneAt) throw new OperatorError("conflict", `${step.code} is marked done.`);
      if (step.parked) throw new OperatorError("conflict", `${step.code} is on the back burner. Bring it back first.`);
      const p = get(step.project);
      let task = step.taskId ? p.tasks.find((t) => t.id === step.taskId) : undefined;
      if (task && task.status !== "ready" && task.status !== "skipped" && task.status !== "failed") {
        throw new OperatorError("conflict", `${step.code} is ${task.status === "running" ? "already running" : task.status === "done" ? "already done" : "waiting on your card"}.`);
      }
      if (!p.plans.some((pl) => pl.id === "board")) {
        p.plans.push({ id: "board", moduleId: null, title: "Focus Board", outcome: "Agent steps launched from the Focus Board.", status: "paused", proposalId: null, priority: 0, approvedAt: null, source: { kind: "board" } });
      }
      if (!task) {
        task = {
          id: taskId(),
          planId: "board",
          title: `${step.code}: ${step.title}`,
          acceptance: step.acceptance ?? [step.detail],
          persona: step.persona ?? "ellis",
          status: "ready",
          dependsOn: [],
          order: 1,
          attempts: [],
          openCardId: null
        };
        p.tasks.push(task);
        step.taskId = task.id;
      }
      task.status = "running";
      task.attempts.push({ id: id("att"), persona: task.persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], sessionId: crypto.randomUUID() });
      convo(step.project).push({ id: id("board"), project: step.project, at: now(), from: { kind: "system" }, parts: [{ kind: "text", text: `Launched from the Focus Board: ${step.code}, ${step.title}` }, { kind: "ref", ref: { kind: "task", id: task.id } }] });
      return wait(stepView(step));
    },
    startTask: async (slug, input) => {
      settleWorkers();
      const p = get(slug);
      if (p.settings.paused) throw new OperatorError("conflict", `${p.title} is paused.`);
      const title = input.title.trim();
      const acceptance = input.acceptance.map((a) => a.trim()).filter(Boolean);
      if (!title || acceptance.length === 0 || !input.ask.trim()) throw new OperatorError("invalid", "A task needs a title, acceptance criteria and the operator's words.");
      let plan = p.plans.find((pl) => pl.source?.kind === "conversation");
      if (!plan) {
        plan = { id: id("talk"), moduleId: null, title: "From the conversation", outcome: `Work the operator asked for in ${p.title}'s conversation.`, status: "paused", proposalId: null, priority: 0, approvedAt: null, source: { kind: "conversation" } };
        p.plans.push(plan);
      }
      const persona = input.persona ?? "ellis";
      const task: LoopTask = {
        id: taskId(),
        planId: plan.id,
        title,
        acceptance,
        persona,
        status: "running",
        dependsOn: [],
        order: p.tasks.filter((t) => t.planId === plan.id).length + 1,
        attempts: [{ id: id("att"), persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], sessionId: crypto.randomUUID() }],
        openCardId: null,
        ask: input.ask.trim(),
        ...(input.conversationIdea ? { conversationIdea: input.conversationIdea } : {})
      };
      p.tasks.push(task);
      return wait(task);
    },
    stopTask: async (slug, taskId) => {
      const p = get(slug);
      const task = p.tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      if (p.plans.find((pl) => pl.id === task.planId)?.source?.kind !== "conversation") throw new OperatorError("conflict", `"${task.title}" wasn't started from the conversation, so the conversation can't stop it.`);
      if (task.status !== "running" && task.status !== "ready") throw new OperatorError("conflict", `"${task.title}" can't be stopped while it is ${task.status}.`);
      const attempt = task.attempts.at(-1);
      if (task.status === "running" && attempt && !attempt.endedAt) Object.assign(attempt, { endedAt: now(), outcome: "failed", summary: "Cancelled by the operator." });
      task.status = "skipped";
      task.openCardId = null;
      return wait(task);
    },
    detectServices: async (slug) => {
      settleWorkers();
      const p = get(slug);
      if (p.settings.paused) throw new OperatorError("conflict", `${p.title} is paused.`);
      const existing = p.tasks.find((t) => t.sourceId === DETECT_SOURCE_ID);
      if (existing?.status === "running") throw new OperatorError("conflict", "Detect services is already running in this project.");
      let plan = p.plans.find((pl) => pl.source?.kind === "conversation");
      if (!plan) {
        plan = { id: id("talk"), moduleId: null, title: "From the conversation", outcome: `Work the operator asked for in ${p.title}'s conversation.`, status: "paused", proposalId: null, priority: 0, approvedAt: null, source: { kind: "conversation" } };
        p.plans.push(plan);
      }
      const attempt = { id: id("att"), persona: "quinn" as const, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], sessionId: crypto.randomUUID() };
      if (existing) {
        existing.status = "running";
        existing.attempts.push(attempt);
        return wait(existing);
      }
      const task: LoopTask = {
        id: taskId(),
        planId: plan.id,
        title: "Detect services for Where it runs",
        acceptance: ["Report each service's stable Development, Staging and Production address, checked, and how its dev server starts."],
        persona: "quinn",
        status: "running",
        dependsOn: [],
        order: p.tasks.filter((t) => t.planId === plan.id).length + 1,
        attempts: [attempt],
        openCardId: null,
        ask: "Detect services (pressed in Where it runs).",
        sourceId: DETECT_SOURCE_ID
      };
      p.tasks.push(task);
      return wait(task);
    },
    // One startable development service in the PPN fixture: the first tap starts it, two status reads later it is up.
    openDevService: async (slug, service) => {
      const launcher = FIXTURE_LAUNCHERS[slug]?.find((l) => l.service === service);
      if (!launcher) throw new OperatorError("not_found", `Starting ${service} from here isn't set up.`);
      const key = `${slug}/${service}`;
      const at = devStarts.get(key);
      if (at && at.reads >= 2) return wait({ service, state: "ready" as const, url: launcher.url, since: now(), relaunched: false });
      if (!at) devStarts.set(key, { reads: 0 });
      return wait({ service, state: "starting" as const, url: launcher.url, since: now() });
    },
    devServiceStatus: async (slug, service) => {
      const launcher = FIXTURE_LAUNCHERS[slug]?.find((l) => l.service === service);
      if (!launcher) throw new OperatorError("not_found", `Starting ${service} from here isn't set up.`);
      const at = devStarts.get(`${slug}/${service}`);
      if (!at) return wait({ service, state: "idle" as const, url: launcher.url });
      at.reads += 1;
      return wait(at.reads >= 2 ? { service, state: "ready" as const, url: launcher.url, since: now(), relaunched: true } : { service, state: "starting" as const, url: launcher.url, since: now() });
    },
    restartTask: async (slug, taskId) => {
      settleWorkers();
      const p = get(slug);
      const task = p.tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      if (p.plans.find((pl) => pl.id === task.planId)?.source?.kind !== "conversation" || task.status !== "ready") throw new OperatorError("conflict", `"${task.title}" can only start again when it came from the conversation and is ready.`);
      task.status = "running";
      task.attempts.push({ id: id("att"), persona: task.persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], sessionId: crypto.randomUUID() });
      return wait(task);
    },
    retryTask: async (slug, taskId) => {
      const task = get(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      if (task.status !== "failed") throw new OperatorError("conflict", `"${task.title}" changed meanwhile, so nothing was started.`);
      task.status = "running";
      task.attempts.push({ id: id("att"), persona: task.persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], sessionId: crypto.randomUUID() });
      return wait(task);
    },
    taskSession: async (slug, taskId) => {
      const task = get(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      return wait(fixtureSession(slug, task));
    },
    resumeTask: async (slug, taskId, message) => {
      const task = get(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      const session = fixtureSession(slug, task);
      if (task.status === "running") {
        // A running worker takes the words as a note after its next step, as on a real host.
        const list = sessionNotes.get(task.id) ?? [];
        list.push({ id: id("note"), text: message.trim(), at: now(), state: "queued" });
        sessionNotes.set(task.id, list);
        return wait(task);
      }
      if (session.resumeRefusal) throw new OperatorError("conflict", session.resumeRefusal);
      const from = task.attempts.find((a) => a.id === session.attemptId)!;
      if (task.openCardId) {
        const card = cards.find((c) => c.id === task.openCardId);
        if (card && !card.answer) card.answer = { optionId: card.options.some((o) => o.id === "retry") ? "retry" : null, note: `Resumed the session: ${message}`, answeredAt: now(), by: "operator" };
        task.openCardId = null;
      }
      task.status = "running";
      task.attempts.push({ id: id("att"), persona: task.persona, startedAt: now(), endedAt: null, outcome: null, summary: null, links: [], launchedBy: "operator", sessionId: session.sessionId, resumedFrom: from.id });
      const extras = sessionExtras.get(task.id) ?? [];
      extras.push({ kind: "said", text: message.trim(), at: now() }, { kind: "text", text: "Got it. Picking this up from where I stopped.", at: now() }, { kind: "tools", steps: [{ tool: "Edit", target: "IntakePage.tsx" }, { tool: "Bash", target: "Run the tests" }], at: now() });
      sessionExtras.set(task.id, extras);
      return wait(task);
    },
    changeTaskNote: async (slug, taskId, noteId, text) => {
      const task = get(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      notesOf(task);
      const list = sessionNotes.get(task.id) ?? [];
      const note = list.find((n) => n.id === noteId);
      if (!note || note.state !== "queued") throw new OperatorError("conflict", "The worker already has this note, so it can't be changed now.");
      if (text === null) list.splice(list.indexOf(note), 1);
      else note.text = text.trim();
      return wait(notesOf(task));
    },
    setUpProject: (slug, folder) => {
      const entry = board.projects.find((item) => item.slug === slug);
      if (!entry) return Promise.reject(new OperatorError("not_found", `${slug} isn't on the Focus Board.`));
      if (!folder && entry.repo) {
        return wait({ state: "choose" as const, slug, title: entry.title, repo: entry.repo, candidates: [{ path: `/Users/you/Dev/${slug}`, shown: `~/Dev/${slug}` }, { path: `/Users/you/old/${slug}`, shown: `~/old/${slug}` }], reason: `2 copies of ${entry.repo} are on this computer; pick the one to work in.` });
      }
      entry.registered = true;
      const where = folder ?? `/Users/you/Dev/${slug}`;
      return wait({ state: "registered" as const, slug, title: entry.title, path: where, shown: where.replace(/^\/Users\/you/, "~"), already: false });
    },
    addOwnStep: (input) => {
      const step = ownStep(input);
      const made = board.steps.find(({ code }) => code === step.code);
      if (!made) board.steps.push(step);
      return wait(stepView(made ?? step));
    },
    markStep: (code, patch) => {
      const step = findStep(code);
      if ([patch.park !== undefined, patch.letGo !== undefined, patch.done !== undefined].filter(Boolean).length > 1) throw new OperatorError("invalid", "Park, let go and done are separate changes; send one at a time.");
      // Every check comes first: a refused mark changes nothing (#3730).
      if (patch.tick !== undefined && patch.checked !== undefined) throw new OperatorError("invalid", "Send either checked or tick, not both.");
      if ((patch.tick !== undefined || patch.checked !== undefined) && step.kind !== "you") throw new OperatorError("invalid", `${step.code} has no instructions to tick.`);
      if (patch.tick !== undefined && (!Number.isInteger(patch.tick.index) || patch.tick.index < 0 || patch.tick.index >= (step.instructions?.length ?? 0))) throw new OperatorError("invalid", `${step.code} has no part ${patch.tick.index + 1}.`);
      if (patch.letGo && parkFacts.done(step)) throw new OperatorError("conflict", `${step.code} is already done; there's nothing to let go.`);
      if (patch.letGo && parkFacts.busy(step)) throw new OperatorError("conflict", `${step.code} is at work or waiting on you; it can't be let go now.`);
      if (patch.restoreWording) {
        if (!step.revisions?.length) throw new OperatorError("conflict", `${step.code} has no earlier wording to put back.`);
        const { title, detail, instructions } = step.revisions.at(-1)!;
        rewrite(step, { title, detail, ...(instructions?.length ? { instructions } : {}), why: "Put the earlier wording back." }, "operator");
        return wait(stepView(step));
      }
      if (patch.park) {
        const waiting = patch.park.sentPart === undefined ? null : planWaiting(step, patch.park.sentPart, patch.park.wake, patch.park.group === true, patch.tick?.index === patch.park.sentPart ? patch.tick.checked : (patch.checked ?? step.checked ?? []).includes(patch.park.sentPart));
        if (waiting && "refusal" in waiting) throw new OperatorError("conflict", waiting.refusal);
        const plan = planPark(step, patch.park.wake, patch.park.group === true, board.steps, parkFacts, stepView(step).task ?? undefined, new Date(now()));
        if ("refusal" in plan) throw new OperatorError("conflict", plan.refusal);
        for (const s of plan.steps) park(s, patch.park.wake, patch.park.why, "operator", now(), waiting?.waitingOn);
      } else if (patch.park === null) bringBack(step);
      if (patch.letGo) {
        if (parkFacts.done(step)) throw new OperatorError("conflict", `${step.code} is already done; there's nothing to let go.`);
        if (parkFacts.busy(step)) throw new OperatorError("conflict", `${step.code} is at work or waiting on you; it can't be let go now.`);
        letGo(step, patch.letGo.why, now());
      }
      if (patch.checked !== undefined) {
        if (step.kind !== "you") throw new OperatorError("invalid", `${step.code} has no instructions to tick.`);
        const count = step.instructions?.length ?? 0;
        step.checked = [...new Set(patch.checked)].filter((n) => n >= 0 && n < count).sort((a, b) => a - b);
        step.checkedAt = nextCheckedAt(step, new Date(now()));
      }
      if (patch.tick !== undefined && patch.checked !== undefined) throw new OperatorError("invalid", "Send either checked or tick, not both.");
      if (patch.tick !== undefined) {
        if (step.kind !== "you") throw new OperatorError("invalid", `${step.code} has no instructions to tick.`);
        if (patch.tick.index < 0 || patch.tick.index >= (step.instructions?.length ?? 0)) throw new OperatorError("invalid", `${step.code} has no part ${patch.tick.index + 1}.`);
        const ticks = new Set(step.checked ?? []);
        if (patch.tick.checked) ticks.add(patch.tick.index);
        else ticks.delete(patch.tick.index);
        step.checked = [...ticks].sort((a, b) => a - b);
        step.checkedAt = nextCheckedAt(step, new Date(now()));
      }
      if (patch.done === true) Object.assign(step, { doneAt: now(), doneBy: "operator", keepOpen: undefined, letGo: undefined });
      else if (patch.done === false) Object.assign(step, { keepOpen: step.doneAt ? true : step.keepOpen, doneAt: null, doneBy: null, letGo: undefined });
      return wait(stepView(step));
    },
    setAsideSteps: (input) => {
      const project = get(input.project);
      let label: string;
      let scope: typeof input.scope;
      try {
        scope = resolveAsideScope(project, input.scope);
        label = asideLabel(project, scope);
      } catch (error) {
        throw new OperatorError("not_found", (error as Error).message);
      }
      const members = asideMembers(board.steps, project, scope);
      if (!members.length) throw new OperatorError("invalid", `Nothing of yours is waiting in ${scope.kind === "project" ? project.title : `“${label}”`}.`);
      const key = asideKey(project.slug, scope);
      setAside(members, { key, kind: scope.kind, label, reason: input.reason }, input.why, now());
      const group = asideGroups(board.steps).find((entry) => entry.key === key)!;
      return wait({ key, codes: group.codes, line: group.line });
    },
    bringBackSteps: (key) => {
      const group = asideGroups(board.steps).find((entry) => entry.key === key);
      if (!group) throw new OperatorError("conflict", "Those steps aren't set aside any more.");
      bringBackAside(board.steps, key);
      const n = group.codes.length;
      return wait({ key, codes: group.codes, line: `${n === 1 ? "Your step is" : `Your ${n} steps are`} back on your list.` });
    },
    answerAsideAsk: (key, answer) => {
      const ask = asideAsks(board.steps, [...projects.values()], asideAnswers).find((entry) => entry.key === key);
      if (!ask) throw new OperatorError("conflict", "That question is already answered, or no longer applies.");
      asideAnswers.push({ key, codes: ask.codes, answer, at: now() });
      if (answer === "keep") return wait({ key, codes: ask.codes, line: "Kept on your list. Arcadia won't ask about these again." });
      const members = asideMembers(board.steps, get(ask.project), ask.scope).filter((step) => ask.codes.includes(step.code));
      setAside(members, { key, kind: ask.scope.kind, label: ask.label, reason: ask.reason }, undefined, now());
      const group = asideGroups(asideStepsOf(board.steps, key))[0];
      return wait({ key, codes: group?.codes ?? [], line: group?.line ?? "" });
    },
    reviseStep: (code, revision) => {
      const step = findStep(code);
      if (revision.instructions !== undefined && step.kind !== "you") throw new OperatorError("invalid", `${step.code} has no instructions.`);
      if (revision.title === undefined && revision.detail === undefined && revision.instructions === undefined) throw new OperatorError("invalid", "Nothing to change.");
      rewrite(step, revision.instructions ? { ...revision, instructions: keepMessages(step.instructions ?? [], revision.instructions) } : revision, "rowan");
      return wait(stepView(step));
    },
    // In the browser the pictures are inline; over the dev server the handler reads them below.
    artifactUrl: (cardId, file) => (opts.inBrowser ? fixtureArtifactDataUrl(file) : null) ?? artifactPath(cardId, file),
    projectIcons: (slug) => {
      const p = get(slug);
      const choice = p.settings.icon?.trim() || "auto";
      const current = iconFile(slug, choice);
      return wait({
        choice,
        current: current ? { path: current.path, url: iconUrl(slug, current) } : null,
        found: (FIXTURE_ICONS[slug] ?? []).map((f) => ({ path: f.path, url: iconUrl(slug, f, true) }))
      });
    },
    readProjectIcon: (slug, path) => {
      const file = path ? (FIXTURE_ICONS[slug] ?? []).find((f) => f.path === path) : projects.has(slug) ? iconFile(slug) : null;
      return Promise.resolve(file ? { bytes: new TextEncoder().encode(file.body), type: file.type } : null);
    },
    readArtifact: (cardId, file) => {
      const card = cards.find((c) => c.id === cardId);
      const named = card?.artifacts?.some((a) => artifactFiles(a).includes(file));
      const svg = named ? FIXTURE_ARTIFACTS[file] : undefined;
      return Promise.resolve(svg ? { bytes: new TextEncoder().encode(svg), type: "image/svg+xml" } : null);
    }
  };
}

/** A Way report over the fixture projects: the first is current, the rest are missing the agent guidance. */
export function fixtureWay(list: { slug: string; title: string; repoPath: string }[]): WayStatus {
  const all = (state: WayProject["files"]["constitution"]): WayProject["files"] => ({ constitution: state, agentsRegion: state, continuationProtocol: state, guidanceResources: state, instructionBudget: state, projectFiles: state });
  const projects: WayProject[] = list.map((p, i) => ({
    projectId: p.slug,
    projectName: p.title,
    repoPath: p.repoPath,
    status: i === 0 ? "current" : "stale",
    files: i === 0 ? all("match") : { ...all("match"), guidanceResources: "missing" },
    upgradePolicy: i === 1 ? "auto" : null,
    arcadiaSource: false
  }));
  return {
    projects,
    totals: {
      projects: projects.length,
      current: projects.filter((p) => p.status === "current").length,
      stale: projects.filter((p) => p.status === "stale").length,
      unknown: projects.filter((p) => p.status === "unknown").length
    },
    problems: []
  };
}
