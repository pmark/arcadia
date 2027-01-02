import { describe, expect, it } from "vitest";
import { href, parse, type Place } from "../client/router.ts";
import { PORTFOLIO_ROWS, ROOM_ROWS } from "../design/settingsRows.ts";
import { screenAsked, screenNames } from "./screens.ts";

const projects = [
  { slug: "ppn", title: "Private Practice Now" },
  { slug: "arcade", title: "Arcade" },
  { slug: "lab", title: "Lab" }
];
const to = (said: string, here: string | null = null, bare = false) => {
  const hit = screenAsked(said, { projects, here, bare });
  return hit ? href(hit.place) : null;
};

describe("a screen asked for by name", () => {
  it.each([
    ["Take me to ping settings", "#/settings/pings"],
    ["take me to the ping settings please", "#/settings/pings"],
    ["Coe, open my to-do list", "#/todo"],
    ["Rowan, take me to settings.", "#/settings"],
    ["Where do I turn off notifications?", "#/settings/pings"],
    ["Where's the brief?", "#/brief"],
    ["I want to change my model settings", "#/settings/models"],
    ["go home", "#/"],
    ["show me the sessions screen", "#/sessions"],
    ["show me the calm view", "#/zen"],
    ["open Private Practice Now", "#/p/ppn"],
    ["open PPN's docs", "#/p/ppn/docs"],
    ["show me the docs for private practice now", "#/p/ppn/docs"],
    ["take me to arcade settings", "#/p/arcade/settings"],
    ["open the app icon settings in Arcade", "#/p/arcade/settings/icon"],
    ["open the lab", "#/lab"],
    ["open the lab project", "#/p/lab"]
  ])("%s", (said, hash) => expect(to(said)).toBe(hash));

  it("means the project on screen first, and the shared one when said", () => {
    expect(to("open the settings", "ppn")).toBe("#/p/ppn/settings");
    expect(to("open the docs", "ppn")).toBe("#/p/ppn/docs");
    expect(to("open the shared settings", "ppn")).toBe("#/settings");
    expect(to("open the docs")).toBeNull();
    expect(to("take me to the arcade docs", "ppn")).toBe("#/p/arcade/docs");
  });

  it("gives what pings the operator one home, in a project or out of it", () => {
    expect(to("Take me to ping settings", "ppn")).toBe("#/settings/pings");
    expect(to("show me the shared velocity page", "ppn")).toBe("#/velocity");
    expect(to("operator settings", null, true)).toBe("#/settings");
  });

  it("in a project's own box, takes a look at the thing itself as a question", () => {
    for (const said of ["show me the icon", "show me the history", "where is the website", "show me the instructions"]) expect(to(said, "ppn"), said).toBeNull();
    expect(to("show me the icon settings", "ppn")).toBe("#/p/ppn/settings/icon");
    expect(to("go to the history", "ppn")).toBe("#/p/ppn/history");
    expect(to("docs for Arcade", null, true)).toBeNull();
    expect(to("show me the PPN icon", "ppn")).toBeNull();
    expect(to("show me the docs for ppn", "ppn")).toBeNull();
  });

  it("knows the project on screen before any names are in", () => {
    const early = (said: string) => screenAsked(said, { projects: [], here: "ppn" })?.place;
    expect(early("open the settings")).toMatchObject({ name: "project", slug: "ppn", tab: "settings" });
    expect(early("show me the lessons")).toBeUndefined();
  });

  it("reads back every name it offers the coordinator", () => {
    for (const name of screenNames()) expect(screenAsked(name, { projects, here: "ppn", bare: true }), name).not.toBeNull();
  });

  it.each([
    "Open a pull request for the docs",
    "Show me why the brief is late",
    "Change the look",
    "Change the name to Arcade Two",
    "Show me the name",
    "Turn off notifications",
    "Fix the settings page",
    "Add a to-do list to Arcade",
    "Is the site live?",
    "settings",
    "Where is the bug in the release script?",
    ""
  ])("leaves %j for the coordinator", (said) => {
    expect(to(said)).toBeNull();
    expect(to(said, "ppn")).toBeNull();
  });

  it("takes a screen's bare name only where it is allowed", () => {
    expect(to("ping settings", null, true)).toBe("#/settings/pings");
    expect(to("To-do list", null, true)).toBe("#/todo");
    expect(to("the brief is late", null, true)).toBeNull();
    expect(to("ping settings")).toBeNull();
  });

  it("knows every kind of screen the app has", () => {
    // A new kind of place doesn't compile here until it has words that open it. One request is opened from a list, never by name.
    const words: Record<Exclude<Place["name"], "ask">, string> = {
      board: "focus", portfolio: "projects", display: "room display", new: "new project", remote: "remote", pair: "pair a phone", learned: "learned", plugins: "plugins",
      lab: "lab", health: "health", velocity: "velocity", releases: "releases", scheduled: "scheduled work", "voice-menu": "voice menu", everything: "everything", activity: "activity", sessions: "sessions",
      brief: "brief", diary: "diary", "zen-talk": "talk with arcadia", next: "next step", todo: "to-do list", settings: "settings", vision: "vision", project: "arcade"
    };
    for (const [name, said] of Object.entries(words)) expect(screenAsked(`open ${said}`, { projects })?.place.name, said).toBe(name);
  });

  it("opens every Settings row by the name shown on it, at an address the app reads back", () => {
    for (const row of PORTFOLIO_ROWS) expect(screenNames().map((n) => screenAsked(`open ${n}`, { projects })?.place).filter((p) => p?.name === "settings" && p.row === row).length, row).toBeGreaterThan(0);
    const rows = screenNames().filter((n) => n.startsWith("a project's ")).map((n) => screenAsked(`open ${n.slice(12)} in arcade`, { projects })?.place);
    for (const row of ROOM_ROWS) expect(rows.some((p) => p?.name === "project" && p.row === row), row).toBe(true);
    for (const place of rows) expect(place && href(parse(href(place)))).toBe(place && href(place));
  });
});
