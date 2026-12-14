/**
 * The operator's last visit, kept on the host (docs/design/calm/README.md
 * §3.3): one mark shared by the phone and the laptop, and kept across
 * restarts; the digest reads it through the HTTP routes.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/** The read side of a LoopApi over the fixtures, with one task merged at a known time. */
function fakeLoop(mergedAt: string): LoopApiLike {
  const projects = fixtureProjects();
  projects[0].tasks[0] = { ...projects[0].tasks[0], status: "done", mergedAt };
  const cards = fixtureCards();
  return {
    listProjects: () => projects.map((p) => ({ slug: p.slug, title: p.title, counts: {} as never, openCards: 0, blockedBy: null })),
    getProject: (slug: string) => projects.find((p) => p.slug === slug)!,
    listCards: (q: { open?: boolean } = {}) => cards.filter((c) => !q.open || !c.answer)
  } as unknown as LoopApiLike;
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

      // Got it folds it away on every device.
      expect((await phone.seen!({ ack: true })).digestSince).toBeNull();
      expect((await laptop.digest!()).since).toBeNull();
    } finally {
      await new Promise((r) => server.close(r));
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
