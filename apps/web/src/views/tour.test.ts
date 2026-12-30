import { describe, expect, it } from "vitest";
import type { ReleasesView } from "../contract/operator.ts";
import type { Handled, HandledEntry } from "../design/handled.ts";
import { launchedStops, tourOf } from "./tour.ts";
import { airOf, type Rover, type World } from "./world.ts";

const rover = (slug: string, extra: Partial<Rover> = {}): Rover => ({ place: 1, slug, name: `Project ${slug}`, brand: null, state: "still", you: false, later: false, front: null, more: 0, asks: [], bots: 0, crew: [], built: 0, base: { stage: "camp", parts: [], measured: true }, plans: { running: 0, next: 0, drafts: 0 }, upNext: null, tied: [], pad: { ready: [], landed: [] }, reached: null, released: null, goal: null, done: 0, total: 0, from: 0, justArrived: false, said: "Nothing is running here right now.", lastDoneAt: null, ...extra });
const world = (...rovers: Rover[]): World => ({ rovers, weather: airOf(rovers, false), home: null, asks: [], guests: [], launch: null, pad: { ready: [], landed: [] }, unchecked: false });
const NONE: Handled = { state: "none" };
const now = new Date("2026-12-27T18:00:00Z");
const tour = (of: World, extra: { handled?: Handled; releases?: ReleasesView; drawn?: Rover[] } = {}) => tourOf({ world: of, projects: [], drawn: extra.drawn ?? of.rovers, handled: extra.handled ?? NONE, releases: extra.releases ?? null, now, timeZone: "UTC" });
const finished = (count: number, ...titles: string[]): Handled => ({ state: "read", since: "2026-12-27T07:02:00Z", count, entries: titles.map((title) => ({ key: title, title, projects: [] }) as unknown as HandledEntry) });

describe("the tour's reports", () => {
  it("starts with the whole plain and its weather, then goes in the portfolio's own order whatever needs the operator", () => {
    const stops = tour(world(rover("a"), rover("b", { state: "broken", said: "It broke down." }), rover("c", { state: "crevasse", you: true, front: "card:1", said: "Which photo?" })));
    expect(stops.map(({ look }) => look)).toEqual([null, "a", "a", "b", "b", "c", "c"]);
    expect(stops.slice(1, 3).map(({ part }) => part)).toEqual(["base", "rover"]);
    expect(stops[0]).toMatchObject({ title: "Project c needs you.", said: "", note: "Project b broke down or is stuck. Arcadia has it in hand." });
    expect(stops[6]).toMatchObject({ title: "Project c", said: "Which photo?" });
  });

  it("says why a request matters and how long it takes, and nothing more when no record says", () => {
    const why = "“Ship the garden” waits on it. It takes about 5 minutes.";
    expect(tour(world(rover("a", { state: "crevasse", you: true, front: "card:1", said: "Which photo?", why })))[2]).toMatchObject({ part: "rover", said: `Which photo? ${why}` });
    expect(tour(world(rover("a", { state: "crevasse", you: true, front: "card:1", said: "Which photo?" })))[2].said).toBe("Which photo?");
    expect(tour(world(rover("a", { state: "crevasse", you: true, front: "card:1", said: "Check playback on the phone", why })))[2].said).toBe(`Check playback on the phone. ${why}`);
  });

  it("says how far along a project is, who works on it and where it is going", () => {
    const [, , stop] = tour(world(rover("a", { state: "drive", said: "Moving.", bots: 2, goal: "Open the garden", done: 2, total: 5, lastDoneAt: "2026-12-27T16:30:00Z" })));
    expect(stop).toMatchObject({ said: "Moving. On the way to: Open the garden", note: "2 of 5 steps · 2 agents working · last finished something 4:30 PM" });
  });

  it("gives a goal reached or a release this week its own report, and leaves older ones to the site", () => {
    const goal = (at: string) => ({ reached: { count: 3, title: "Open the garden", at } });
    const of = world(rover("a", goal("2026-12-26T18:00:00Z")), rover("b", goal("2026-12-01T18:00:00Z")), rover("c", { released: { count: 1, version: "1.2", at: "2026-12-25T18:00:00Z" } }));
    const honors = tour(of).filter(({ key }) => key.startsWith("honor"));
    expect(honors.map(({ look, title }) => [look, title])).toEqual([["a", "Project a reached a goal"], ["c", "Project c reached its customers"]]);
    expect(honors[0]).toMatchObject({ said: "It finished Open the garden (yesterday 6:00 PM).", note: "3 goals reached so far." });
  });

  it("reports what was just merged at its own project, and nothing that landed before", () => {
    const of = world(rover("a", { pad: { ready: [], landed: [{ key: "x#1", title: "Old" }, { key: "x#2", title: "New page" }] } }), rover("b"));
    expect(launchedStops(of, new Set(["x#1"]))).toEqual([{ key: "launched:x#2", look: "a", title: "Liftoff at Project a", said: "Merged: “New page”." }]);
  });

  it("counts the projects it doesn't visit", () => {
    const all = world(rover("a"), rover("b"), rover("c"));
    expect(tour(all, { drawn: [all.rovers[0]] }).map(({ note }) => note)).toEqual(["Every project was read, and nothing has broken down. 2 more projects are in the list.", undefined, undefined]);
  });

  it("names a few things Arcadia finished in a report of their own", () => {
    const at = (handled: Handled) => tour(world(rover("a")), { handled }).find(({ key }) => key === "handled");
    expect(at(finished(4, "Fixed the footer.", "Wrote the guide"))).toMatchObject({ look: "", title: "What Arcadia finished without you", said: "Fixed the footer · Wrote the guide" });
    expect(at(finished(0))).toBeUndefined();
    expect(at(NONE)).toBeUndefined();
    expect(at({ state: "unread" })).toBeUndefined();
  });

  it("opens with what finished since the last visit, then what needs the operator, each by project", () => {
    const entry = (title: string, ...projects: string[]) => ({ key: title, title, projects }) as unknown as HandledEntry;
    const handled: Handled = { state: "read", since: "2026-12-27T07:02:00Z", count: 5, entries: [entry("Fixed the footer", "b"), entry("Wrote the guide", "a"), entry("Tidied", "b", "a"), entry("Elsewhere", "gone")] };
    const of = world(
      rover("a", { justArrived: true, pad: { ready: [], landed: [{ key: "x#1", title: "New page" }] } }),
      rover("b", { pad: { ready: [], landed: [{ key: "x#2", title: "A" }, { key: "x#3", title: "B" }] } }),
      rover("c", { state: "crevasse", you: true, front: "card:1", said: "Which photo?" })
    );
    const [first] = tour(of, { handled });
    expect(first).toMatchObject({
      look: null,
      title: "Since 7:02 AM, Arcadia finished 5 things without you: 1 at Project a, 2 at Project b and 2 more.",
      said: "Project a reached its goal. 3 changes merged: 1 at Project a and 2 at Project b. Project c needs you."
    });
    // After Not now it names what is there, without asking.
    expect(tourOf({ world: of, projects: [], drawn: of.rovers, handled: NONE, releases: null, now, timeZone: "UTC", waiting: true })[0]).toMatchObject({ title: "Project a reached its goal.", said: "3 changes merged: 1 at Project a and 2 at Project b. Project c has something for you when you're ready." });
  });

  it("never says nothing finished over a record it couldn't read", () => {
    const opening = (handled: Handled) => tour(world(rover("a", { state: "crevasse", you: true, front: "card:1" })), { handled })[0];
    expect(opening(finished(0))).toMatchObject({ title: "Since 7:02 AM, Arcadia finished nothing without you.", said: "Project a needs you." });
    expect(opening({ state: "unread" }).title).toContain("couldn't read its record");
    expect(opening(NONE)).toMatchObject({ title: "Project a needs you.", said: "" });
  });

  it("reports this week's releases, and says when some places couldn't be read", () => {
    const line = {} as ReleasesView["weeks"][number]["products"][number]["releases"][number];
    const releases: ReleasesView = { timeZone: "UTC", weeks: [{ from: "2026-12-21", to: "2026-12-27", count: 3, products: [{ slug: "a", title: "Garden", releases: [line, line] }, { slug: "b", title: "Kitchen", releases: [line] }, { slug: "c", title: "Shed", releases: [] }] }], notTracked: [], unread: [{ slug: "c", title: "Shed", channels: [] }], waiting: [] };
    expect(tour(world(rover("a")), { releases }).at(-1)).toMatchObject({ title: "3 releases reached customers this week.", said: "Garden (2) and Kitchen.", note: "Some places couldn't be read, so there may be more." });
  });
});
