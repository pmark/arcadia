/**
 * What a project's Settings view writes through (docs/design/settings/README.md
 * §4.1): standing instructions and a project's push choice, checked by
 * updateSettings and used by the worker brief and the digest; and moveProject
 * for the repository row; setTheme for the Look row.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { digestRoutes, loopDigestNotifier } from "../src/loop/notify.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import type { PushBackend } from "../src/loop/push.js";
import { INSTRUCTIONS_MAX, pushAllows, type CardBatch, type DecisionCard, type RoomPush } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-settings-")));
  temporary.push(dir);
  return dir;
}

function setup() {
  const root = tempDir();
  const repo = path.join(root, "ppn");
  mkdirSync(repo);
  const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-14T12:00:00Z"));
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: repo });
  return { api, root, repo };
}

describe("updateSettings for the Settings view", () => {
  it("keeps standing instructions, trimmed, and refuses more than the limit", () => {
    const { api } = setup();
    expect(api.updateSettings("ppn", { instructions: "  Kid-friendly words.\r\nNo ads.  " }).instructions).toBe("Kid-friendly words.\nNo ads.");
    expect(() => api.updateSettings("ppn", { instructions: "x".repeat(INSTRUCTIONS_MAX + 1) })).toThrow(/at most 2,000 characters/);
    expect(api.getProject("ppn").settings.instructions).toBe("Kid-friendly words.\nNo ads.");
    expect(api.updateSettings("ppn", { instructions: "" }).instructions).toBe("");
  });

  it("keeps a push choice of follow, quiet or named channels, and refuses anything else", () => {
    const { api } = setup();
    expect(api.updateSettings("ppn", { push: "quiet" }).push).toBe("quiet");
    expect(api.updateSettings("ppn", { push: ["ntfy", "discord"] }).push).toEqual(["ntfy", "discord"]);
    expect(api.updateSettings("ppn", { push: "follow" }).push).toBe("follow");
    expect(() => api.updateSettings("ppn", { push: ["sms"] as unknown as RoomPush })).toThrow(/push must be/);
    expect(() => api.updateSettings("ppn", { push: ["ntfy", "ntfy"] })).toThrow(/push must be/);
    expect(() => api.updateSettings("ppn", { push: "loud" as RoomPush })).toThrow(/push must be/);
  });

  it("checks the day's time zone", () => {
    const { api } = setup();
    expect(api.updateSettings("ppn", { timeZone: " America/Los_Angeles " }).timeZone).toBe("America/Los_Angeles");
    expect(() => api.updateSettings("ppn", { timeZone: "Mars/Olympus" })).toThrow(/IANA time zone/);
  });
});

describe("standing instructions in the worker brief", () => {
  it("quotes them, under their own heading, only when set", () => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "Intake", outcome: "Clients book online." });
    api.addQuickTask("ppn", `Build the form`);
    const project = () => api.getProject("ppn");
    const task = { ...project().tasks[0], planId: plan.id };
    const brief = () => buildPersonaBrief({ project: project(), plan, task, attemptId: "att_1", memoryIndex: null, skills: [] });
    expect(brief()).not.toContain("Standing instructions");
    api.updateSettings("ppn", { instructions: "Kid-friendly words.\nNo ads." });
    expect(brief()).toContain("## Standing instructions for this project, in the operator's words\n> Kid-friendly words.\n> No ads.\n");
  });
});

describe("moveProject for the repository row", () => {
  it("points the project at another folder inside the projects root, and changes its memory index", () => {
    const { api, root, repo } = setup();
    const next = path.join(root, "ppn-2");
    mkdirSync(next);
    expect(api.moveProject("ppn", { repoPath: "ppn-2", memoryIndex: "docs/MEMORY.md" })).toEqual({ repoPath: next, memoryIndex: "docs/MEMORY.md", before: { repoPath: repo, memoryIndex: "docs/INDEX.md" } });
    expect(api.getProject("ppn")).toMatchObject({ repoPath: next, memoryIndex: "docs/MEMORY.md", title: "Private Practice Now" });
  });

  it("refuses a missing folder, one outside the root, another project's folder and a bad index", () => {
    const { api, root } = setup();
    expect(() => api.moveProject("ppn", { repoPath: path.join(root, "nope") })).toThrow(/no folder/);
    expect(() => api.moveProject("ppn", { repoPath: tempDir() })).toThrow(/outside it/);
    const other = path.join(root, "midi");
    mkdirSync(other);
    api.registerProject({ slug: "midi", title: "MIDI", repoPath: other });
    expect(() => api.moveProject("ppn", { repoPath: other })).toThrow(/already the folder of project midi/);
    for (const bad of ["/etc/INDEX.md", "../INDEX.md", "docs/INDEX.txt"]) expect(() => api.moveProject("ppn", { memoryIndex: bad })).toThrow(/\.md file inside the folder/);
    expect(() => api.moveProject("ppn", {})).toThrow(/Nothing to change/);
  });

  it("refuses to move the folder while a worker runs, but the index may change", () => {
    const { api, root } = setup();
    mkdirSync(path.join(root, "ppn-2"));
    api.addQuickTask("ppn", "Build the form");
    api.store.updateProject("ppn", (project) => {
      project.tasks[0].status = "running";
      return null;
    }, new Date());
    expect(() => api.moveProject("ppn", { repoPath: "ppn-2" })).toThrow(/can't move while a worker runs \(Build the form\)/);
    expect(api.moveProject("ppn", { memoryIndex: "docs/MEMORY.md" }).memoryIndex).toBe("docs/MEMORY.md");
  });
});

describe("setTheme for the Look row", () => {
  const themeOf = (repo: string) => JSON.parse(readFileSync(path.join(repo, "docs", "design", "theme.json"), "utf8"));

  it("writes the room's docs/design/theme.json, keeps its tint, and returns the look before", () => {
    const { api, repo } = setup();
    expect(api.setTheme("ppn", { accent: "#2F6F8F", mark: "🌿" })).toEqual({ accent: "#2f6f8f", mark: "🌿", before: null });
    const first = themeOf(repo);
    expect(first.color.brand.accent.$value.hex).toBe("#2f6f8f");
    expect(first.$extensions["com.arcadia.brand"]).toEqual({ scope: "project", mark: "🌿", name: "Private Practice Now" });
    expect(first.color.brand.tint.$value.alpha).toBe(0.06);
    // A tint the theme file already had stays (capped at DESIGN.md §4's 0.08).
    first.color.brand.tint.$value.alpha = 0.5;
    writeFileSync(path.join(repo, "docs", "design", "theme.json"), JSON.stringify(first));
    expect(api.setTheme("ppn", { accent: "#a43fa0", mark: "" })).toEqual({ accent: "#a43fa0", mark: "", before: { accent: "#2f6f8f", mark: "🌿" } });
    const second = themeOf(repo);
    expect(second.color.brand.tint.$value.alpha).toBe(0.08);
    expect(second.$extensions["com.arcadia.brand"].mark).toBeUndefined();
  });

  it("keeps a designed room's sky, description and lack of tint, and its drawn mark to put back", () => {
    const { api, repo } = setup();
    // A designed room (docs/design/themes/README.md): a drawn .svg mark, a sky, no tint.
    mkdirSync(path.join(repo, "docs", "design"), { recursive: true });
    const designed = {
      $description: "PPN's room.",
      $extensions: { "com.arcadia.brand": { scope: "project", mark: "themes/marks/ppn.svg", name: "Private Practice Now", sky: "morning-calm" } },
      color: { $type: "color", brand: { accent: { $value: { colorSpace: "srgb", components: [0, 0, 0], hex: "#102443" } } } }
    };
    writeFileSync(path.join(repo, "docs", "design", "theme.json"), JSON.stringify(designed));
    expect(api.setTheme("ppn", { accent: "#a43fa0", mark: "🚀" })).toEqual({ accent: "#a43fa0", mark: "🚀", before: { accent: "#102443", mark: "drawn" } });
    const changed = themeOf(repo);
    expect(changed.$description).toBe("PPN's room.");
    expect(changed.color.brand.tint).toBeUndefined();
    expect(changed.$extensions["com.arcadia.brand"]).toEqual({ scope: "project", mark: "🚀", drawnMark: "themes/marks/ppn.svg", name: "Private Practice Now", sky: "morning-calm" });
    // Undo: "drawn" puts the .svg mark back.
    expect(api.setTheme("ppn", { accent: "#102443", mark: "drawn" })).toEqual({ accent: "#102443", mark: "drawn", before: { accent: "#a43fa0", mark: "🚀" } });
    expect(themeOf(repo).$extensions["com.arcadia.brand"]).toEqual({ scope: "project", mark: "themes/marks/ppn.svg", name: "Private Practice Now", sky: "morning-calm" });
  });

  it("changes only the accent, tint colour, mark and name, keeping every other token in the file", () => {
    const { api, repo } = setup();
    mkdirSync(path.join(repo, "docs", "design"), { recursive: true });
    const hand = {
      $schema: "https://example.com/tokens.json",
      $extensions: { "com.arcadia.brand": { scope: "project", mark: "🌿", name: "PPN" }, "com.example.other": { keep: true } },
      color: {
        $type: "color",
        brand: { accent: { $value: { colorSpace: "srgb", components: [0, 0, 0], hex: "#102443" } }, tint: { $value: { hex: "#102443", alpha: 0.03 } }, deep: { $value: { hex: "#000000" } } },
        surface: { $value: { hex: "#ffffff" } }
      },
      spacing: { unit: { $value: "4px" } }
    };
    writeFileSync(path.join(repo, "docs", "design", "theme.json"), JSON.stringify(hand));
    api.setTheme("ppn", { accent: "#a43fa0", mark: "🚀" });
    const after = themeOf(repo);
    expect(after.$schema).toBe(hand.$schema);
    expect(after.spacing).toEqual(hand.spacing);
    expect(after.color.surface).toEqual(hand.color.surface);
    expect(after.color.brand.deep).toEqual(hand.color.brand.deep);
    expect(after.$extensions["com.example.other"]).toEqual({ keep: true });
    expect(after.color.brand.accent.$value.hex).toBe("#a43fa0");
    expect(after.color.brand.tint.$value).toMatchObject({ hex: "#a43fa0", alpha: 0.03 });
    expect(after.$extensions["com.arcadia.brand"]).toEqual({ scope: "project", mark: "🚀", name: "Private Practice Now" });
  });

  it("refuses to overwrite a theme.json it can't read, and leaves it as it was", () => {
    const { api, repo } = setup();
    mkdirSync(path.join(repo, "docs", "design"), { recursive: true });
    const file = path.join(repo, "docs", "design", "theme.json");
    for (const broken of ["{ not json", "[1, 2]", "null"]) {
      writeFileSync(file, broken);
      expect(() => api.setTheme("ppn", { accent: "#a43fa0", mark: "" })).toThrow(/isn't a readable theme/);
      expect(readFileSync(file, "utf8")).toBe(broken);
    }
  });

  it("refuses the drawn mark for a room that has none", () => {
    const { api } = setup();
    expect(() => api.setTheme("ppn", { accent: "#2f6f8f", mark: "drawn" })).toThrow(/no drawn mark/);
  });

  it("refuses a colour that isn't #rrggbb, a mark that isn't one emoji, and a docs/ that is a link", () => {
    const { api, root, repo } = setup();
    expect(() => api.setTheme("ppn", { accent: "teal", mark: "" })).toThrow(/#rrggbb/);
    expect(() => api.setTheme("ppn", { accent: "#2f6f8f", mark: "ab" })).toThrow(/one emoji/);
    const elsewhere = path.join(root, "elsewhere");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, path.join(repo, "docs"));
    expect(() => api.setTheme("ppn", { accent: "#2f6f8f", mark: "" })).toThrow(/is a link/);
    expect(() => api.setTheme("nope", { accent: "#2f6f8f", mark: "" })).toThrow();
  });
});

function card(id: string, project: string): DecisionCard {
  return { id, project, taskId: null, kind: "needs-you", questionKey: id, title: `Pick for ${project}`, body: "", links: [], options: [], recommended: null, createdAt: "2026-12-14T00:00:00Z", batchId: "b1", answer: null };
}

describe("a project's push choice in the digest", () => {
  const backend = (name: string): PushBackend => ({ name, send: async () => undefined });

  it("lets follow through everywhere, quiet nowhere, and a pick only on its channels", () => {
    expect(pushAllows(undefined, "ntfy")).toBe(true);
    expect(pushAllows("follow", "discord")).toBe(true);
    expect(pushAllows("quiet", "ntfy")).toBe(false);
    expect(pushAllows(["discord"], "ntfy")).toBe(false);
    expect(pushAllows(["discord"], "discord")).toBe(true);
  });

  it("gives each backend only the cards whose project allows it", () => {
    const choice: Record<string, RoomPush | undefined> = { a: undefined, b: "quiet", c: ["discord"] };
    const cards = [card("1", "a"), card("2", "b"), card("3", "c")];
    const routes = digestRoutes([backend("ntfy"), backend("discord")], cards, (slug) => choice[slug]);
    expect(routes.map((r) => [r.backend.name, r.cards.map((c) => c.id)])).toEqual([
      ["ntfy", ["1"]],
      ["discord", ["1", "3"]]
    ]);
    expect(digestRoutes([backend("ntfy")], [card("2", "b")], (slug) => choice[slug])).toEqual([]);
  });

  it("sends nothing for a quiet project, and names only the allowed cards elsewhere", async () => {
    const api = new LoopApi(tempDir(), {});
    const bodies: string[] = [];
    const impl = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const config = { ...api.store.readConfig(), push: { ntfy: { enabled: true, server: "https://ntfy.sh", topic: "t1", token: null }, pushover: { enabled: false, user: null, token: null } } };
    const batch: CardBatch = { id: "b1", createdAt: "2026-12-14T00:00:00Z", cardIds: ["1", "2"], headline: "Arcadia: 2 need you" };
    const lines: string[] = [];
    const quiet = loopDigestNotifier(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl, log: (l) => lines.push(l), roomPush: () => "quiet" })!;
    await quiet(batch, [card("1", "a")]);
    expect(bodies).toEqual([]);
    expect(lines[0]).toMatch(/nothing sent/);
    const mixed = loopDigestNotifier(config, { stateDir: api.store.stateDir, workspace: null, fetchImpl: impl, roomPush: (slug) => (slug === "b" ? "quiet" : undefined) })!;
    await mixed(batch, [card("1", "a"), card("2", "b")]);
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]).message).toBe("Arcadia needs you in a: Pick for a");
  });
});

describe("the portfolio's shared settings", () => {
  function shared() {
    const root = tempDir();
    const secrets = path.join(root, "secrets.env");
    const api = new LoopApi(tempDir(), { ARCADIA_SECRETS_FILE: secrets }, () => new Date("2026-12-14T12:00:00Z"));
    return { api, secrets };
  }

  it("shows Autopilot, the digest window, the app address and every channel, never a key", () => {
    const { api, secrets } = shared();
    writeFileSync(secrets, "ARCADIA_PUSHOVER_USER=u-secret\nARCADIA_PUSHOVER_TOKEN=t-secret\n", { mode: 0o600 });
    const view = api.portfolioSettings();
    // Whether each coding agent can run depends on this host's PATH, so its problem text is left out of the exact match.
    const { agents, personaNames, ...rest } = view;
    // Every persona, under its fixed id, with the shipped names until the operator renames one.
    expect(personaNames.map((row) => [row.id, row.name, row.defaultName])).toEqual([
      ["rowan", "Rowan", "Rowan"], ["ellis", "Ellis", "Ellis"], ["mira", "Mira", "Mira"], ["nadia", "Nadia", "Nadia"], ["iris", "Iris", "Iris"],
      ["sage", "Sage", "Sage"], ["quinn", "Quinn", "Quinn"], ["clara", "Clara", "Clara"], ["vida", "Vida", "Vida"]
    ]);
    expect({ ...agents, available: agents.available.map(({ problem: _problem, ...agent }) => agent) }).toEqual({
      order: ["claude"],
      split: "in-order",
      available: [
        { id: "claude", label: "Claude Code", limitedUntil: null, models: { offered: ["haiku", "sonnet", "opus", "fable"], efforts: ["low", "medium", "high", "xhigh", "max"], sizes: { light: "haiku", standard: "sonnet", heavy: "opus" } } },
        { id: "codex", label: "Codex", limitedUntil: null, models: expect.objectContaining({ efforts: ["minimal", "low", "medium", "high", "xhigh"] }) },
        { id: "opencode", label: "OpenCode", limitedUntil: null }
      ]
    });
    expect(rest).toEqual({
      autopilot: { enabled: false, killed: false, flag: false },
      digestEveryMinutes: 60,
      quietNights: true,
      triage: true,
      startSteps: true,
      pings: { merge: true, stopped: true, broken: true, setup: true, dates: true, questions: false, permission: false, reminders: false, done: false, agents: false },
      appUrl: null,
      push: {
        ntfy: { enabled: false, server: "https://ntfy.sh", topic: null, keySet: false },
        pushover: { enabled: false, keysSet: true },
        discord: { enabled: false, channel: null }
      },
      secretsFile: secrets,
      keysProblem: null
    });
    expect(JSON.stringify(view)).not.toMatch(/secret"|u-secret|t-secret/);
  });

  it("saves each row into config.json with the CLI's checks, changing only what is given", () => {
    const { api } = shared();
    expect(api.updatePortfolioSettings({ digestEveryMinutes: 240 }).digestEveryMinutes).toBe(240);
    expect(api.updatePortfolioSettings({ appUrl: "http://arcadia.local:5173/" }).appUrl).toBe("http://arcadia.local:5173");
    const ntfy = api.updatePortfolioSettings({ ntfy: { enabled: true } }).push.ntfy;
    expect(ntfy.enabled).toBe(true);
    expect(ntfy.topic).toMatch(/^arcadia-[A-Za-z0-9_-]{22}$/);
    expect(api.updatePortfolioSettings({ discord: { enabled: true, channel: "Ops" } }).push.discord).toEqual({ enabled: true, channel: "ops" });
    const config = api.store.readConfig();
    expect(config).toMatchObject({ digestEveryMinutes: 240, appUrl: "http://arcadia.local:5173", discord: { enabled: true, channel: "ops" } });
    expect(config.push.ntfy).toMatchObject({ enabled: true, topic: ntfy.topic, token: null });
    expect(api.updatePortfolioSettings({ appUrl: null }).appUrl).toBeNull();
    expect(api.store.readConfig().digestEveryMinutes).toBe(240);
  });

  it("refuses what the CLI refuses, writing nothing", () => {
    const { api } = shared();
    const before = JSON.stringify(api.store.readConfig());
    expect(() => api.updatePortfolioSettings({ digestEveryMinutes: -1 })).toThrow(/whole number of minutes/);
    expect(() => api.updatePortfolioSettings({ digestEveryMinutes: 1.5 })).toThrow(/whole number of minutes/);
    expect(() => api.updatePortfolioSettings({ appUrl: "ftp://x" })).toThrow(/plain http\(s\) URL/);
    expect(() => api.updatePortfolioSettings({ ntfy: { topic: "has space" } })).toThrow(/ntfy topic/);
    expect(() => api.updatePortfolioSettings({ discord: { channel: "#bad name" } })).toThrow(/Discord channel/);
    expect(() => api.updatePortfolioSettings({ pushover: { enabled: true } })).toThrow(/Pushover needs ARCADIA_PUSHOVER_USER/);
    expect(JSON.stringify(api.store.readConfig())).toBe(before);
  });

  it("turns Pushover on once its keys are in the secrets file", () => {
    const { api, secrets } = shared();
    writeFileSync(secrets, "ARCADIA_PUSHOVER_USER=u\nARCADIA_PUSHOVER_TOKEN=t\n", { mode: 0o600 });
    expect(api.updatePortfolioSettings({ pushover: { enabled: true } }).push.pushover).toEqual({ enabled: true, keysSet: true });
    expect(api.store.readConfig().push.pushover).toEqual({ enabled: true, user: null, token: null });
  });
});
