/**
 * Says in the app's log when its own thread was held up, and by what. Every
 * page, poll and press waits on that thread, so a job that keeps it busy for a
 * second stops the whole app, and nothing else records that it happened.
 *
 * The first hold-up is only logged. It also turns on V8's own sampling
 * profiler for a while, so the next one can name the functions that ran. Off
 * the rest of the time: a healthy app pays for one timer. Only function and
 * file names are written, never arguments or records.
 */
import { Session, type Profiler } from "node:inspector";
import { loadavg } from "node:os";
import { basename } from "node:path";

const LOOK_MS = 500;
/** Shorter than this, a press still feels answered. */
const HELD_MS = 1_000;
/** How long the profiler stays on after a hold-up, and how much of it is kept at once. */
const PROFILE_MS = 10 * 60_000;
const ROTATE_MS = 60_000;
/** At most one line a minute: a Mac under heavy load can hold the app up again and again. */
const LOG_EVERY_MS = 60_000;
/** Longer than this is a Mac that slept, not a job that ran. */
const ASLEEP_MS = 5 * 60_000;

/** The app's own functions that ran longest in a profile's last `ms`, with what each one called counted in: outermost first. */
export function heaviest(profile: Profiler.Profile, ms: number, count = 4): string[] {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map(profile.nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node.id] as const)));
  const from = profile.endTime - ms * 1_000;
  const spent = new Map<string, number>();
  let at = profile.startTime;
  let total = 0;
  (profile.samples ?? []).forEach((id, i) => {
    const took = profile.timeDeltas?.[i] ?? 0;
    at += took;
    if (at < from) return;
    const seen = new Set<string>();
    for (let next: number | undefined = id; next !== undefined; next = parents.get(next)) {
      const { functionName, url } = nodes.get(next)!.callFrame;
      if (functionName && /\/(?:src|apps\/web\/server)\//.test(url) && !url.includes("/node_modules/")) seen.add(`${functionName} (${basename(url).split("?")[0]})`);
    }
    total += took;
    for (const name of seen) spent.set(name, (spent.get(name) ?? 0) + took);
  });
  return [...spent].filter(([, took]) => took >= total * 0.2).sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, took]) => `${name} ${Math.round((took / total) * 100)}%`);
}

export function watchStalls(log: (line: string) => void, { heldMs = HELD_MS, logEveryMs = LOG_EVERY_MS }: { heldMs?: number; logEveryMs?: number } = {}): () => void {
  let session: Session | null = null;
  let profileUntil = 0;
  let rotatedAt = 0;
  let loggedAt = -Infinity;
  let last = performance.now();

  const start = () => {
    session!.post("Profiler.start");
    rotatedAt = performance.now();
  };
  const off = () => {
    session?.disconnect();
    session = null;
  };
  /** What ran, when the profiler was on for it. In this process the answer comes back before post returns. */
  const take = (ms: number): string[] => {
    let named: string[] = [];
    session?.post("Profiler.stop", (error, result) => {
      if (!error) named = heaviest(result.profile, ms);
    });
    return named;
  };

  const look = () => {
    const now = performance.now();
    const held = now - last - LOOK_MS;
    try {
      if (held >= heldMs && held < ASLEEP_MS) {
        const named = take(held);
        if (now - loggedAt >= logEveryMs) {
          loggedAt = now;
          log(`The app answered nothing for ${(held / 1_000).toFixed(1)} s (load ${loadavg()[0].toFixed(0)}).${named.length ? ` Mostly in ${named.join(", ")}.` : ""}`);
        }
        profileUntil = now + PROFILE_MS;
        if (!session) {
          session = new Session();
          session.connect();
          session.post("Profiler.enable");
          session.post("Profiler.setSamplingInterval", { interval: 10_000 });
        }
        start();
      } else if (session && now > profileUntil) off();
      else if (session && now - rotatedAt > ROTATE_MS) {
        session.post("Profiler.stop");
        start();
      }
    } catch {
      // Watching is a help, never a reason the app stops.
      off();
    }
    last = performance.now();
  };
  const timer = setInterval(look, LOOK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    off();
  };
}
