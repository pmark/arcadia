/**
 * A seeded portfolio of any size for the room display's tests and its device
 * glance test (docs/design/zen/room-display.md): `?source=fixtures&projects=100&seed=2612&urgent=97`.
 * The same count, seed and urgent place always give the same portfolio.
 */
import type { ActiveTask, DecisionCard, LoopTask, OperatorSource, Portfolio, ProjectSummary, ProjectWorkStatus, ReleasesView, Status, TaskStatus, WorkPriority } from "../contract/operator.ts";
import { createFixturePrFlow, fixturePrs } from "./prFlow.ts";

export interface AmbientFixtureOptions {
  count: number;
  seed: number;
  /** 1-based place of the only project that needs the operator; 0 for none. */
  urgentAt: number;
  /** 1-based places of projects that one unpaid GitHub bill holds up together. */
  sharedAt?: number[];
  /** 1-based places of the projects whose finished changes are ready to merge, one each; it also gives the projects achievements. */
  launchAt?: number[];
  /** Seconds the finished changes are still read and tested before they are ready. */
  readyIn?: number;
  /** 1-based places of two projects with a plain question each: one that spends money, one that reaches people. */
  asksAt?: number[];
  /** 1-based places of projects where work stopped and nobody is on it. */
  stoppedAt?: number[];
  /** Fixed clock for the advances and heartbeats. */
  now?: number;
}

const FIRST = ["Harbor", "Juniper", "Copper", "Lantern", "Meadow", "Quarry", "Willow", "Cobalt", "Orchard", "Summit", "Tidal", "Ember", "Granite", "Prairie", "Falcon", "Cedar", "Atlas", "Beacon", "Maple", "Delta"];
const SECOND = ["Ledger", "Garden", "Radio", "Atlas", "Clinic", "Studio", "Market", "Index", "Journal", "Kitchen", "Library", "Map", "Workshop", "Courier", "Almanac"];
/* Calm states only: the urgent place is the one project that needs the operator. */
const CALM: Status[] = ["working", "working", "waiting", "idle", "done", "working", "waiting", "blocked", "failed", "idle"];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** From a project just begun to one with many systems. */
const SIZES: readonly number[][] = [[64, 30, 22, 14, 9, 6, 5, 4], [310, 160, 120, 90, 84, 70, 52, 40, 36, 30, 28, 22, 20, 17, 14, 12, 11, 9, 8, 7, 6, 5, 4, 4, 3, 3], [5], [22, 9, 4], [130, 80, 66, 40, 31, 24, 16, 12, 9, 7, 5, 4, 3], [40, 18, 11, 6, 4]];

const WORK: Pick<ActiveTask, "title" | "persona" | "agent" | "progress" | "lastOutput">[] = [
  { title: "Draw the opening hours", persona: "iris", agent: "Claude Code", progress: { done: 3, total: 5, now: "Choosing the colors" }, lastOutput: "The hours read well on a phone. I'm trying a warmer green." },
  { title: "Make the booking form work", persona: "ellis", agent: "Codex", progress: { done: 1, total: 4, now: "Saving a booking" }, lastOutput: "The form opens. Next it has to remember what people type." },
  { title: "Test the checkout from start to end", persona: "quinn", agent: "Claude Code", progress: { done: 6, total: 7, now: "Paying with an old card" }, lastOutput: "Six of seven walks went through." },
  { title: "Find out why visitors leave", persona: "mira", agent: "Claude Code", lastOutput: "Most leave on the second page. I'm reading what they saw there." },
  { title: "Write the welcome letter", persona: "clara", agent: "OpenCode", progress: { done: 2, total: 3, now: "The last paragraph" } },
  { title: "Read the finished change", persona: "sage", agent: "Codex", lastOutput: "Two files left to read." }
];
/** Who works there, so the sample's robots have names, work and last words. */
const crewFor = (i: number, count: number, now: number): ActiveTask[] =>
  Array.from({ length: count }, (_, n) => ({ ...WORK[(i * 2 + n) % WORK.length], id: `work-${i}-${n}`, state: "working", pending: [], startedAt: new Date(now - (4 + 7 * i + 11 * n) * 60_000).toISOString(), activeAt: new Date(now - 20_000).toISOString(), session: true }));

export function ambientFixture({ count, seed, urgentAt, launchAt, stoppedAt, now = Date.now() }: AmbientFixtureOptions): { portfolio: Portfolio; priority: WorkPriority } {
  const random = rng(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const projects: ProjectSummary[] = [];
  const statuses: ProjectWorkStatus[] = [];
  for (let i = 1; i <= count; i++) {
    const title = `${pick(FIRST)} ${pick(SECOND)} ${i}`;
    const slug = `room-${i}`;
    const health: Status = i === urgentAt ? "attention" : pick(CALM);
    const some = health === "working" ? 1 + Math.floor(random() * 2) : 0;
    // The preview shows a few robots at work side by side.
    const running = some && launchAt ? some + (i % 3) : some;
    const counts: Record<TaskStatus, number> = { ready: Math.floor(random() * 3), running, "needs-you": health === "attention" ? 1 : 0, done: Math.floor(random() * 6), failed: health === "failed" ? 1 : 0, skipped: 0 };
    const total = 3 + Math.floor(random() * 6);
    const done = Math.min(total, counts.done);
    const doneAgo = random() < 0.8 ? Math.floor(random() * 3 * 86_400_000) : null;
    projects.push({
      slug,
      title,
      brand: launchAt ? { name: title, accent: ["#e2583a", "#1f9e83", "#7a5be0", "#2f7fd8", "#8a9a1f", "#d4568c"][i % 6], mark: { kind: "emoji", value: ["🌿", "📚", "🎧", "🧭", "🍲", "🎨"][i % 6] } } : null,
      summary: `${title} is ${health}.`,
      health,
      ...(launchAt && running ? { activeTasks: crewFor(i, running, now) } : {}),
      openCards: health === "attention" ? 1 : 0,
      counts,
      // As a host does: what failed is being tried again, unless nobody is on it.
      ...(stoppedAt?.includes(i) ? { troubles: [{ taskId: `stopped-${i}`, title: "Put the opening hours on the front page", who: "nobody" as const, canRetry: true }] } :
        { troubles: health === "failed" ? [{ taskId: `failed-${i}`, title: "Add the new photos", who: "arcadia" as const, nextAt: new Date(now + 25 * 60_000).toISOString(), canRetry: false }] : [] }),
      ...(launchAt ? { size: { parts: SIZES[i % SIZES.length] } } : {}),
      paused: health === "idle" && random() < 0.3,
      lastActivityAt: new Date(now - Math.floor(random() * 30 * 60_000)).toISOString(),
      plans: {
        running: running ? 1 + (i % 2) : 0,
        next: Array.from({ length: i % 4 === 3 ? 0 : 1 + (i % 2) }, (_, n) => ({ id: `next-${i}-${n}`, title: `Milestone ${2 + n + (i % 4)}`, paused: false })),
        toStart: i % 3 === 0 ? [{ id: `draft-${i}`, title: `Idea ${i}` }] : [],
        ...(launchAt ? { finished: { count: (i * 2) % 5, latest: Array.from({ length: (i * 2) % 5 }, (_, n) => ({ id: `finished-${i}-${n}`, title: ["Open the doors", "Take the first order", "Send the first newsletter", "Welcome ten people"][(i + n) % 4], at: new Date(now - (i + 14 * n) * 26 * 3_600_000).toISOString() })) } } : {})
      },
      lastDone: doneAgo === null ? null : { title: `Step ${done} of ${title}`, at: new Date(now - doneAgo).toISOString() }
    });
    statuses.push({
      project: slug,
      title,
      cause: "moving",
      text: "",
      next: { kind: "refresh", label: "Check again", consequence: "" },
      paused: false,
      milestone: { planId: `plan-${i}`, title: launchAt ? ["Spring opening", "Take bookings online", "First hundred readers", "A calmer checkout"][i % 4] : `Milestone ${1 + (i % 4)}`, done, total },
      moving: []
    });
  }
  return { portfolio: { id: "room", title: "Portfolio", brand: null, projects }, priority: { revision: `fixture-${seed}`, ranked: [], rotationAvailable: false, statuses } };
}

/**
 * The preview's finished changes, one at each of these places. Merging one here lands it, as the host would;
 * with three or more, GitHub turns the last one down, so that can be seen too.
 */
export function ambientPrFlow(places: readonly number[], readyInMs = 0) {
  const [first, second, ...rest] = fixturePrs().filter(({ stage, owner }) => stage === "ready" && owner === "operator");
  const others = ["Bigger photos on the front page", "Let people pay in one step", "A kinder welcome letter"].map((title, i) => ({ ...second, ...rest[i], number: 231 + i, url: `https://github.com/acme/storefront/pull/${231 + i}`, title, headSha: `c${i}d4e5f6a1b2`, waitingMinutes: 30 - i }));
  const yours = [first, second, ...others].slice(0, Math.max(2, places.length));
  const quiet = fixturePrs().filter(({ stage, owner }) => stage !== "stale" && !(stage === "ready" && owner === "operator"));
  return createFixturePrFlow([...yours, ...quiet], (pr) => {
    const at = yours.findIndex(({ number, repo }) => number === pr.number && repo === pr.repo);
    return at < 0 ? null : `room-${places[at % places.length]}`;
  }, { mergeMs: 2_500, readyInMs, ...(places.length > 2 ? { refuses: yours.at(-1)!.number } : {}) });
}

function ambientReleases(projects: readonly ProjectSummary[], now: number): ReleasesView {
  const day = (ago: number) => new Date(now - ago * 86_400_000).toISOString();
  return {
    timeZone: "America/Los_Angeles",
    weeks: Array.from({ length: 5 }, (_, w) => {
      const products = projects.map(({ slug, title }, i) => ({ slug, title, releases: (i + w) % 3 === 0 && i % 2 === 0 ? [{ version: `1.${5 - w}`, channel: `site:https://${slug}.example.com/`, link: `https://${slug}.example.com/`, firstUsableAt: day(7 * w + 2), changes: null }] : [] }));
      return { from: day(7 * w + 6).slice(0, 10), to: day(7 * w).slice(0, 10), count: products.filter(({ releases }) => releases.length).length, products };
    }),
    notTracked: [], unread: [], waiting: []
  };
}

/** Two everyday questions, with every fact the host would give. */
const ASKS: Pick<DecisionCard, "title" | "body" | "options" | "recommended" | "plain">[] = [
  {
    title: "Send the spring newsletter to 84 readers?", body: "", recommended: "send",
    options: [{ id: "send", label: "Send it", consequence: "84 readers get it within the hour." }, { id: "later", label: "Hold it", consequence: "It stays a draft." }],
    plain: { sentence: "Send the spring newsletter to 84 readers?", happens: "84 readers get it", undo: "Not once it's sent", cost: "Free", seenBy: "84 subscribers", tier: "always-ask", safe: { label: "Hold it", optionId: "later" }, request: "Send “Spring at the garden” to the list." }
  },
  {
    title: "Renew the web address for another year?", body: "", recommended: "renew",
    options: [{ id: "renew", label: "Renew it", consequence: "The site stays where people know it." }, { id: "no", label: "Don't renew", consequence: "It runs out on its own date." }],
    plain: { sentence: "Renew the web address for another year?", happens: "The address is renewed", undo: "No refund", cost: "$12 a year", seenBy: "Only you", tier: "always-ask", safe: { label: "Don't renew", optionId: "no" }, request: "Renew the address for one year at $12." }
  }
];

/** The fixture source with its portfolio and work statuses replaced by a seeded one. */
export function withAmbientFixture(source: OperatorSource, options: AmbientFixtureOptions): OperatorSource {
  const { portfolio, priority } = ambientFixture(options);
  const held = (options.sharedAt ?? []).filter((i) => i >= 1 && i <= options.count).map((i): DecisionCard => ({
    id: `shared-${i}`, project: `room-${i}`, taskId: null, kind: "failed", questionKey: `shared-${i}`, title: "Blocked: Check the finished work", body: "GitHub Actions won't start any job because of billing.", links: [],
    options: [{ id: "unblocked", label: "Try again", consequence: "" }, { id: "skip", label: "Skip it", consequence: "" }], recommended: null, createdAt: portfolio.projects[i - 1].lastActivityAt!, batchId: null, answer: null
  }));
  (options.asksAt ?? []).slice(0, ASKS.length).filter((i) => i >= 1 && i <= options.count).forEach((i, n) => held.unshift({ ...ASKS[n], id: `ask-${i}`, project: `room-${i}`, taskId: null, kind: "needs-you", questionKey: `ask-${i}`, links: [], createdAt: portfolio.projects[i - 1].lastActivityAt!, batchId: null, answer: null }));
  const answered = new Set<string>();
  const cards = () => Promise.resolve(held.filter(({ id }) => !answered.has(id)));
  const answerCard: OperatorSource["answerCard"] = (id, { optionId, note }) => {
    const card = held.find((one) => one.id === id);
    if (!card) return Promise.reject(new Error("That question is gone."));
    answered.add(id);
    return Promise.resolve({ ...card, answer: { optionId, note: note ?? null, answeredAt: new Date().toISOString(), by: "operator" } });
  };
  const retryTask: OperatorSource["retryTask"] = (slug, taskId) => {
    const project = portfolio.projects.find((one) => one.slug === slug);
    if (!project?.troubles?.some((one) => one.taskId === taskId)) return Promise.reject(new Error("Nothing is stopped there any more."));
    Object.assign(project, { troubles: [], health: "working", counts: { ...project.counts, running: 1 } });
    return Promise.resolve({ id: taskId } as LoopTask);
  };
  return { ...source, retryTask, ...(held.length ? { cards, answerCard } : {}), ...(options.launchAt ? { releases: () => Promise.resolve(ambientReleases(portfolio.projects, options.now ?? Date.now())) } : {}), portfolio: () => Promise.resolve(portfolio), workPriority: () => Promise.resolve({ ...priority, ranked: held.filter(({ id }) => id.startsWith("ask-") && !answered.has(id)).map(({ id, project, title }) => ({ target: { kind: "card", id }, project, title }) as WorkPriority["ranked"][number]) }) };
}

/** Reads `projects`, `seed`, `urgent`, `shared` ("2,5"), `asks` ("3,6"), `stopped` ("2") `launch` ("1,4") and `ready` (seconds until those are ready) from a fixture preview's query; null when `projects` is absent. */
export function ambientFixtureOptions(params: URLSearchParams): AmbientFixtureOptions | null {
  const count = Number(params.get("projects"));
  if (!params.has("projects") || !Number.isInteger(count) || count < 0 || count > 500) return null;
  const seed = Number(params.get("seed") ?? 1);
  const urgentAt = Number(params.get("urgent") ?? 0);
  const places = (name: string) => (params.get(name) ?? "").split(",").map(Number).filter((i) => Number.isInteger(i) && i > 0);
  const sharedAt = places("shared");
  const launchAt = places("launch");
  const asksAt = places("asks");
  const stoppedAt = places("stopped");
  const readyIn = Number(params.get("ready") ?? 0);
  return { ...(launchAt.length ? { launchAt } : {}), ...(readyIn > 0 ? { readyIn } : {}), ...(sharedAt.length ? { sharedAt } : {}), ...(asksAt.length ? { asksAt } : {}), ...(stoppedAt.length ? { stoppedAt } : {}), count, seed: Number.isFinite(seed) ? seed : 1, urgentAt: Number.isInteger(urgentAt) ? urgentAt : 0 };
}
