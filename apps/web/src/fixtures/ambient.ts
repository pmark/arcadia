/**
 * A seeded portfolio of any size for the room display's tests and its device
 * glance test (docs/design/zen/room-display.md): `?source=fixtures&projects=100&seed=2612&urgent=97`.
 * The same count, seed and urgent place always give the same portfolio.
 */
import type { DecisionCard, OperatorSource, Portfolio, ProjectSummary, ProjectWorkStatus, Status, TaskStatus, WorkPriority } from "../contract/operator.ts";

export interface AmbientFixtureOptions {
  count: number;
  seed: number;
  /** 1-based place of the only project that needs the operator; 0 for none. */
  urgentAt: number;
  /** 1-based places of projects that one unpaid GitHub bill holds up together. */
  sharedAt?: number[];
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

export function ambientFixture({ count, seed, urgentAt, now = Date.now() }: AmbientFixtureOptions): { portfolio: Portfolio; priority: WorkPriority } {
  const random = rng(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const projects: ProjectSummary[] = [];
  const statuses: ProjectWorkStatus[] = [];
  for (let i = 1; i <= count; i++) {
    const title = `${pick(FIRST)} ${pick(SECOND)} ${i}`;
    const slug = `room-${i}`;
    const health: Status = i === urgentAt ? "attention" : pick(CALM);
    const running = health === "working" ? 1 + Math.floor(random() * 2) : 0;
    const counts: Record<TaskStatus, number> = { ready: Math.floor(random() * 3), running, "needs-you": health === "attention" ? 1 : 0, done: Math.floor(random() * 6), failed: health === "failed" ? 1 : 0, skipped: 0 };
    const total = 3 + Math.floor(random() * 6);
    const done = Math.min(total, counts.done);
    const doneAgo = random() < 0.8 ? Math.floor(random() * 3 * 86_400_000) : null;
    projects.push({
      slug,
      title,
      brand: null,
      summary: `${title} is ${health}.`,
      health,
      openCards: health === "attention" ? 1 : 0,
      counts,
      paused: health === "idle" && random() < 0.3,
      lastActivityAt: new Date(now - Math.floor(random() * 30 * 60_000)).toISOString(),
      plans: {
        running: running ? 1 + (i % 2) : 0,
        next: Array.from({ length: i % 4 === 3 ? 0 : 1 + (i % 2) }, (_, n) => ({ id: `next-${i}-${n}`, title: `Milestone ${2 + n + (i % 4)}`, paused: false })),
        toStart: i % 3 === 0 ? [{ id: `draft-${i}`, title: `Idea ${i}` }] : []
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
      milestone: { planId: `plan-${i}`, title: `Milestone ${1 + (i % 4)}`, done, total },
      moving: []
    });
  }
  return { portfolio: { id: "room", title: "Portfolio", brand: null, projects }, priority: { revision: `fixture-${seed}`, ranked: [], rotationAvailable: false, statuses } };
}

/** The fixture source with its portfolio and work statuses replaced by a seeded one. */
export function withAmbientFixture(source: OperatorSource, options: AmbientFixtureOptions): OperatorSource {
  const { portfolio, priority } = ambientFixture(options);
  const held = (options.sharedAt ?? []).filter((i) => i >= 1 && i <= options.count).map((i): DecisionCard => ({
    id: `shared-${i}`, project: `room-${i}`, taskId: null, kind: "failed", questionKey: `shared-${i}`, title: "Blocked: Check the finished work", body: "GitHub Actions won't start any job because of billing.", links: [],
    options: [{ id: "unblocked", label: "Try again", consequence: "" }, { id: "skip", label: "Skip it", consequence: "" }], recommended: null, createdAt: portfolio.projects[i - 1].lastActivityAt!, batchId: null, answer: null
  }));
  return { ...source, ...(held.length ? { cards: () => Promise.resolve(held) } : {}), portfolio: () => Promise.resolve(portfolio), workPriority: () => Promise.resolve(priority) };
}

/** Reads `projects`, `seed`, `urgent` and `shared` ("2,5") from a fixture preview's query; null when `projects` is absent. */
export function ambientFixtureOptions(params: URLSearchParams): AmbientFixtureOptions | null {
  const count = Number(params.get("projects"));
  if (!params.has("projects") || !Number.isInteger(count) || count < 0 || count > 500) return null;
  const seed = Number(params.get("seed") ?? 1);
  const urgentAt = Number(params.get("urgent") ?? 0);
  const sharedAt = (params.get("shared") ?? "").split(",").map(Number).filter((i) => Number.isInteger(i) && i > 0);
  return { ...(sharedAt.length ? { sharedAt } : {}), count, seed: Number.isFinite(seed) ? seed : 1, urgentAt: Number.isInteger(urgentAt) ? urgentAt : 0 };
}
