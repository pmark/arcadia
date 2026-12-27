/**
 * A seeded portfolio of any size for the room display's tests and its device
 * glance test (docs/design/zen/room-display.md): `?source=fixtures&projects=100&seed=2612&urgent=97`.
 * The same count, seed and urgent place always give the same portfolio.
 */
import type { DecisionCard, OperatorSource, Portfolio, ProjectSummary, ProjectWorkStatus, ReleasesView, Status, TaskStatus, WorkPriority } from "../contract/operator.ts";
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

export function ambientFixture({ count, seed, urgentAt, launchAt, now = Date.now() }: AmbientFixtureOptions): { portfolio: Portfolio; priority: WorkPriority } {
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
      brand: launchAt ? { name: title, accent: ["#e2583a", "#1f9e83", "#7a5be0", "#2f7fd8", "#8a9a1f", "#d4568c"][i % 6], mark: { kind: "emoji", value: ["🌿", "📚", "🎧", "🧭", "🍲", "🎨"][i % 6] } } : null,
      summary: `${title} is ${health}.`,
      health,
      openCards: health === "attention" ? 1 : 0,
      counts,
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

/** The preview's two finished changes, shared out over these places. Merging one here lands it, as the host would. */
export function ambientPrFlow(places: readonly number[]) {
  const all = fixturePrs().filter(({ stage }) => stage !== "stale");
  const yours = all.filter(({ stage, owner }) => stage === "ready" && owner === "operator");
  return createFixturePrFlow(all, (pr) => (yours.includes(pr) ? `room-${places[yours.indexOf(pr) % places.length]}` : null));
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

/** The fixture source with its portfolio and work statuses replaced by a seeded one. */
export function withAmbientFixture(source: OperatorSource, options: AmbientFixtureOptions): OperatorSource {
  const { portfolio, priority } = ambientFixture(options);
  const held = (options.sharedAt ?? []).filter((i) => i >= 1 && i <= options.count).map((i): DecisionCard => ({
    id: `shared-${i}`, project: `room-${i}`, taskId: null, kind: "failed", questionKey: `shared-${i}`, title: "Blocked: Check the finished work", body: "GitHub Actions won't start any job because of billing.", links: [],
    options: [{ id: "unblocked", label: "Try again", consequence: "" }, { id: "skip", label: "Skip it", consequence: "" }], recommended: null, createdAt: portfolio.projects[i - 1].lastActivityAt!, batchId: null, answer: null
  }));
  return { ...source, ...(held.length ? { cards: () => Promise.resolve(held) } : {}), ...(options.launchAt ? { releases: () => Promise.resolve(ambientReleases(portfolio.projects, options.now ?? Date.now())) } : {}), portfolio: () => Promise.resolve(portfolio), workPriority: () => Promise.resolve(priority) };
}

/** Reads `projects`, `seed`, `urgent`, `shared` ("2,5") and `launch` ("1,4") from a fixture preview's query; null when `projects` is absent. */
export function ambientFixtureOptions(params: URLSearchParams): AmbientFixtureOptions | null {
  const count = Number(params.get("projects"));
  if (!params.has("projects") || !Number.isInteger(count) || count < 0 || count > 500) return null;
  const seed = Number(params.get("seed") ?? 1);
  const urgentAt = Number(params.get("urgent") ?? 0);
  const places = (name: string) => (params.get(name) ?? "").split(",").map(Number).filter((i) => Number.isInteger(i) && i > 0);
  const sharedAt = places("shared");
  const launchAt = places("launch");
  return { ...(launchAt.length ? { launchAt } : {}), ...(sharedAt.length ? { sharedAt } : {}), count, seed: Number.isFinite(seed) ? seed : 1, urgentAt: Number.isInteger(urgentAt) ? urgentAt : 0 };
}
