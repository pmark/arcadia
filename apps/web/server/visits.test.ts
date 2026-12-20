/**
 * The operator's last visit, kept on the host (docs/design/calm/README.md
 * §3.3): one mark shared by the phone and the laptop, and kept across
 * restarts; the digest reads it through the HTTP routes.
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOperatorHandler } from "./handler.ts";
import { createHttpSource } from "../src/client/http.ts";
import { createLoopSource, type LoopApiLike } from "./loopSource.ts";
import { VisitStore, visitsPath } from "./visits.ts";
import { fixtureCards, fixtureProjects } from "../src/fixtures/data.ts";
import { needsYouNow } from "../src/design/attention.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";

/** The read side of a LoopApi over these projects and cards; both stay live, so a test can add to them. */
function loopOver(projects: ReturnType<typeof fixtureProjects>, cards: ReturnType<typeof fixtureCards>): LoopApiLike {
  return {
    listProjects: () => projects.map((p) => ({ slug: p.slug, title: p.title, counts: {} as never, openCards: 0, blockedBy: null })),
    getProject: (slug: string) => projects.find((p) => p.slug === slug)!,
    listCards: (q: { open?: boolean } = {}) => cards.filter((c) => !q.open || !c.answer)
  } as unknown as LoopApiLike;
}

/** The fixtures, with one task merged at a known time. */
function fakeLoop(mergedAt: string): LoopApiLike {
  const projects = fixtureProjects();
  projects[0].tasks[0] = { ...projects[0].tasks[0], status: "done", mergedAt };
  return loopOver(projects, fixtureCards());
}

describe("the visit store", () => {
  it("keeps the marks in a file, and reads a missing or broken file as never seen", () => {
    const file = visitsPath(mkdtempSync(join(tmpdir(), "arcadia-visits-")));
    const store = new VisitStore(file);
    expect(store.read()).toEqual({ lastSeenAt: null, digestSince: null });
    store.write({ lastSeenAt: "2026-12-14T09:00:00.000Z", digestSince: "2026-12-14T07:02:00.000Z" });
    expect(new VisitStore(file).read()).toEqual({ lastSeenAt: "2026-12-14T09:00:00.000Z", digestSince: "2026-12-14T07:02:00.000Z" });
    writeFileSync(file, "{not json");
    expect(new VisitStore(file).read()).toEqual({ lastSeenAt: null, digestSince: null });
  });
});

describe("the digest over HTTP", () => {
  it("counts since the last visit, shares one mark across devices and restarts, and folds on Got it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-visits-"));
    const file = visitsPath(join(dir, "operators"));
    let clock = new Date("2026-12-14T07:00:00.000Z");
    const loop = fakeLoop("2026-12-14T08:30:00.000Z");
    const open = (opts = {}) => createLoopSource(loop, { conversationsDir: join(dir, "conversations"), visitsFile: file, now: () => clock, ...opts });
    const handle = createOperatorHandler(open());
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const phone = createHttpSource(base);
      const laptop = createHttpSource(base);

      // A first look: nothing is "since" anything.
      expect(await phone.seen!()).toEqual({ lastSeenAt: "2026-12-14T07:00:00.000Z", digestSince: null });
      expect((await laptop.digest!()).since).toBeNull();

      // Two hours away: the laptop's digest starts at the phone's look, before and after its own look is recorded.
      clock = new Date("2026-12-14T09:00:00.000Z");
      const before = await laptop.digest!();
      expect(before.since).toBe("2026-12-14T07:00:00.000Z");
      expect(before.merged.map((r) => r.at)).toEqual(["2026-12-14T08:30:00.000Z"]);
      expect(before.needYou).toHaveLength(fixtureCards().filter(needsYouNow).length);
      expect(await laptop.seen!()).toEqual({ lastSeenAt: "2026-12-14T09:00:00.000Z", digestSince: "2026-12-14T07:00:00.000Z" });
      expect(await phone.digest!()).toEqual(before);

      // Kept on disk: a restarted host gives the same digest.
      clock = new Date("2026-12-14T09:05:00.000Z");
      expect((await open().digest!()).since).toBe("2026-12-14T07:00:00.000Z");
      expect(JSON.parse(readFileSync(file, "utf8")).digestSince).toBe("2026-12-14T07:00:00.000Z");

      // Got it on the phone acknowledges the recap it showed, through its snapshot: folded on every device.
      const shown = await phone.digest!();
      expect(shown.at).toBe("2026-12-14T09:05:00.000Z");
      expect((await phone.seen!({ ack: true, through: shown.at })).ackedThrough).toBe("2026-12-14T09:05:00.000Z");
      expect((await laptop.digest!()).since).toBeNull();
      // A malformed snapshot is refused.
      const bad = await fetch(`${base}${OPERATOR_API_PREFIX}/seen`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ack: true, through: "soon" }) });
      expect(bad.status).toBe(400);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe("Got it and newer arrivals over HTTP (Zen launchpad plan, zen-handoffs)", () => {
  it("a fresh host shows its first recap and brief without seeding a mark; Got it on the phone leaves a newer arrival unread on the desk, and the brief starts at that snapshot", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-visits-"));
    const file = visitsPath(join(dir, "operators"));
    let clock = new Date("2026-12-14T12:40:00.000Z");
    const projects = fixtureProjects();
    // One task merged before the 12:40 snapshot; another merges only after it.
    projects[0].tasks[0] = { ...projects[0].tasks[0], id: "merged-before", status: "done", mergedAt: "2026-12-14T12:30:00.000Z" };
    const cards = fixtureCards().filter(needsYouNow).map((c) => ({ ...c, createdAt: "2026-12-14T12:00:00.000Z" }));
    const loop = loopOver(projects, cards);
    const handle = createOperatorHandler(createLoopSource(loop, { conversationsDir: join(dir, "conversations"), visitsFile: file, now: () => clock }));
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const phone = createHttpSource(base);
      const desk = createHttpSource(base);
      const first = await phone.digest!();
      expect(first.since).not.toBeNull();
      expect(first.needYou).toHaveLength(cards.length);
      // With no marks the brief takes its overnight fallback. Reading the recap and the brief, on either device, wrote nothing.
      for (const device of [phone, desk, phone]) expect((await device.brief!()).since).toBe("2026-12-14T00:40:00.000Z");
      expect(existsSync(file)).toBe(false);

      // A new request arrives at 12:42, after the phone's displayed 12:40 recap.
      clock = new Date("2026-12-14T12:43:00.000Z");
      cards.push({ ...cards[0], id: "card-newer", questionKey: "newer", title: "A newer question", createdAt: "2026-12-14T12:42:00.000Z" });
      projects[0].tasks[1] = { ...projects[0].tasks[1], id: "merged-after", status: "done", mergedAt: "2026-12-14T12:41:00.000Z" };
      await phone.seen!({ ack: true, through: first.at });
      const acked = readFileSync(file, "utf8");
      const deskView = await desk.digest!();
      expect(deskView.needYou.map((r) => r.id)).toEqual(["card-newer"]);
      expect(deskView.merged.map((r) => r.id)).toEqual(["merged-after"]);
      expect((await phone.digest!()).needYou.map((r) => r.id)).toEqual(["card-newer"]);
      // The brief starts at the snapshot on both devices, now and beyond 30 minutes: the later merge is in, the earlier one isn't.
      for (const at of ["2026-12-14T12:43:00.000Z", "2026-12-14T13:30:00.000Z"]) {
        clock = new Date(at);
        for (const device of [desk, phone]) {
          const brief = await device.brief!();
          expect(brief.since, at).toBe("2026-12-14T12:40:00.000Z");
          expect(brief.merged.map((r) => r.id), at).toEqual(["merged-after"]);
          expect(brief.needYou, at).toHaveLength(cards.length);
        }
      }
      // Neither the reads nor Got it answered anything or moved the marks again.
      expect(readFileSync(file, "utf8")).toBe(acked);
      expect(cards.every((c) => !c.answer)).toBe(true);

      // The desk acknowledges its own recap: now folded on both.
      await desk.seen!({ ack: true, through: deskView.at });
      expect((await phone.digest!()).since).toBeNull();
      expect(cards.every((c) => !c.answer)).toBe(true);
    } finally {
      server.close();
    }
  });
});

describe("the morning brief over HTTP", () => {
  it("is ready each morning, composed by the host from the night's work and the cards open now", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-brief-"));
    const file = visitsPath(join(dir, "operators"));
    // Last seen at 10:30 PM; a task merged at 2 AM; the brief is opened at 7:30 AM.
    new VisitStore(file).write({ lastSeenAt: "2026-12-14T06:30:00.000Z", digestSince: null });
    const clock = new Date("2026-12-14T15:30:00.000Z");
    const loop = fakeLoop("2026-12-14T10:00:00.000Z");
    const handle = createOperatorHandler(createLoopSource(loop, { conversationsDir: join(dir, "conversations"), visitsFile: file, now: () => clock }));
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const phone = createHttpSource(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const brief = await phone.brief!();
      const asking = fixtureCards().filter(needsYouNow);
      expect(brief.since).toBe("2026-12-14T06:30:00.000Z");
      expect(brief.at).toBe(clock.toISOString());
      expect(brief.needYou).toHaveLength(asking.length);
      expect(brief.headline).toMatch(new RegExp(`${asking.length} things need you\\.$`));
      expect(brief.merged.map((r) => r.at)).toContain("2026-12-14T10:00:00.000Z");
      expect(brief.lines[0]).toMatch(/^Since .+: \d+ merged, \d+ stuck\.$/);
      expect(brief.spoken).toBe([brief.headline, ...brief.lines].join(" "));
      // Reading it changes nothing: the last look is the host's, moved only by seen.
      expect(new VisitStore(file).read().lastSeenAt).toBe("2026-12-14T06:30:00.000Z");
      // An older stored mark from under 30 minutes ago gives no start, so the brief keeps its overnight fallback; still no write.
      new VisitStore(file).write({ lastSeenAt: "2026-12-14T15:10:00.000Z", digestSince: null });
      const recent = readFileSync(file, "utf8");
      expect((await phone.brief!()).since).toBe("2026-12-14T03:30:00.000Z");
      expect(readFileSync(file, "utf8")).toBe(recent);
    } finally {
      server.close();
    }
  });

  it("greets and tells the time in the operator's zone, sent by their device, not the host's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-brief-"));
    const file = visitsPath(join(dir, "operators"));
    new VisitStore(file).write({ lastSeenAt: "2026-12-14T06:30:00.000Z", digestSince: null });
    // 15:30 UTC is 7:30 AM in Los Angeles and 3:30 PM in London.
    const clock = new Date("2026-12-14T15:30:00.000Z");
    const handle = createOperatorHandler(
      createLoopSource(fakeLoop("2026-12-14T10:00:00.000Z"), { conversationsDir: join(dir, "conversations"), visitsFile: file, now: () => clock })
    );
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const phone = createHttpSource(base);
      const pacific = await phone.brief!({ timeZone: "America/Los_Angeles" });
      expect(pacific.headline).toMatch(/^Good morning\. /);
      expect(pacific.lines[0]).toMatch(/^Since yesterday 10:30 PM: /);
      const london = await phone.brief!({ timeZone: "Europe/London" });
      expect(london.headline).toMatch(/^Good afternoon\. /);
      expect(london.lines[0]).toMatch(/^Since 6:30 AM: /);
      // With no zone given, the client sends this device's own.
      const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
      expect((await phone.brief!()).headline).toBe((await phone.brief!({ timeZone: device })).headline);
      // An unknown zone is refused, not silently read as the host's.
      const bad = await fetch(`${base}${OPERATOR_API_PREFIX}/brief?tz=Mars%2FOlympus`);
      expect(bad.status).toBe(400);
    } finally {
      server.close();
    }
  });
});
