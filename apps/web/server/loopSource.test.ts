import { describe, expect, it, beforeEach, vi } from "vitest";
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createOperatorHandler } from "./handler.ts";
import { createHttpSource } from "../src/client/http.ts";
import { ThreadStore, threadsFile } from "./threads.ts";
import { createDevServices } from "./devServices.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore, createLoopSource, parseIndex, safePath, withCards, type LoopApiLike } from "./loopSource.ts";
import { fixtureCards, fixtureProjects } from "../src/fixtures/data.ts";
import { DRAWN_MARK as HOST_DRAWN_MARK, writeProjectLook } from "../../../src/loop/newProject.ts";
import { DRAWN_MARK, type DecisionCard, type LoopProject } from "../src/contract/operator.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { toolLogOf } from "../../../src/loop/notes.ts";
import { recordedWorkerSteps } from "../../../src/loop/session.ts";
import { BEACON_SRC, tagFor } from "../../../src/loop/siteCounting.ts";

/** A LoopApi stand-in with the loop's error style (plain Error messages). */
function fakeLoop(repo: string): LoopApiLike & { projects: LoopProject[]; cards: DecisionCard[] } {
  const projects = fixtureProjects().map((p) => ({ ...p, repoPath: repo }));
  const cards = fixtureCards();
  const get = (slug: string) => {
    const p = projects.find((x) => x.slug === slug);
    if (!p) throw new Error(`No registered loop project "${slug}".`);
    return p;
  };
  return {
    projects,
    cards,
    status: () => ({ gate: { state: "disabled", reason: "ARCADIA_LOOP is not set to 1." }, openCards: cards.filter((c) => !c.answer).length }),
    listProjects: () =>
      projects.map((p) => {
        const counts = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 };
        for (const t of p.tasks) counts[t.status] += 1;
        return { slug: p.slug, title: p.title, counts, openCards: cards.filter((c) => c.project === p.slug && !c.answer).length, blockedBy: null };
      }),
    getProject: get,
    personas: () => [{ id: "rowan", name: "Rowan", role: "Coordinator", stance: "Establish what matters. Then more." }],
    listCards: (q = {}) => cards.filter((c) => (!q.project || c.project === q.project) && (!q.open || !c.answer)),
    answerCard: (id, input) => {
      const c = cards.find((x) => x.id === id)!;
      c.answer = { optionId: input.optionId ?? null, note: input.note ?? null, answeredAt: "2026-12-10T07:00:00Z", by: "operator" };
      return c;
    },
    addQuickTask: (slug, line) => {
      const task = { ...get(slug).tasks[0], id: "new", title: line, status: "ready" as const, attempts: [] };
      get(slug).tasks.push(task);
      return { task };
    },
    addProposal: (slug, input) => {
      const proposal = { id: "p-new", moduleId: input.module ?? null, title: input.title, body: input.body ?? "", status: "exploring" as const, planId: null };
      get(slug).proposals.push(proposal);
      return proposal;
    },
    promoteProposal: (slug, id) => {
      const pr = get(slug).proposals.find((p) => p.id === id);
      if (!pr) throw new Error(`No proposal ${id}.`);
      if (pr.status !== "exploring") throw new Error(`Proposal ${id} is already ${pr.status}.`);
      return { id: "plan-new", moduleId: pr.moduleId, title: pr.title, outcome: pr.body, status: "draft", proposalId: id, priority: 9, approvedAt: null };
    },
    setPlanStatus: (slug, id, status) => ({ ...get(slug).plans.find((p) => p.id === id)!, status }),
    movePlan: (slug) => get(slug).plans,
    pausePlan: (slug, id) => ({ ...get(slug).plans.find((p) => p.id === id)!, status: "paused" as const }),
    updateSettings: (slug, s) => Object.assign(get(slug).settings, s),
    renameProject: (slug, title) => {
      if (!title.trim()) throw new Error("A project's name needs at least one letter or digit.");
      get(slug).title = title.trim();
      return { slug, title: title.trim() };
    },
    moveProject: (slug, input) => {
      const p = get(slug);
      if (input.repoPath && p.tasks.some((t) => t.status === "running")) throw new Error("The folder can't move while a worker runs.");
      if (input.repoPath) p.repoPath = input.repoPath;
      if (input.memoryIndex) p.memoryIndex = input.memoryIndex;
      return { repoPath: p.repoPath, memoryIndex: p.memoryIndex };
    },
    // The loop's own writer (src/loop/api.ts setTheme), so the test proves the file the rooms read.
    setTheme: (slug, input) => writeProjectLook(get(slug).repoPath, input, get(slug).title).after
  };
}

describe("loop source", () => {
  let repo: string;
  let convDir: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "arcadia-web-repo-"));
    convDir = mkdtempSync(join(tmpdir(), "arcadia-web-conv-"));
    mkdirSync(join(repo, "docs", "modules"), { recursive: true });
    writeFileSync(
      join(repo, "docs", "INDEX.md"),
      "# Index\n\n## Start\n- [Decisions](decisions.md): Choices made.\n\n## Modules\n- [Billing](modules/billing.md) — Stripe and invoices.\n- [Site](https://example.com): external, skipped\n"
    );
    writeFileSync(join(repo, "docs", "decisions.md"), "# Decisions\n\nNone yet.\n");
  });

  it("warns in the counted-sites route only for pages whose live content shows two loads", async () => {
    const loop = fakeLoop(repo);
    const tag = tagFor("d".repeat(32));
    const loader = '<script src="/analytics.js?v=1"></script>';
    const counting = { choice: "counted", label: "Counted, checked", words: "The daily report shows visits.", check: "confirmed", source: null, asOf: null } as const;
    const pages = new Map([
      ["/two/", tag + tag], ["/mixed/", tag + loader], ["/one/", tag],
      ["/script-only/", loader], ["/unreadable/", null],
      ["/analytics.js", `const s = document.createElement("script"); s.src = "${BEACON_SRC}"; document.body.append(s);`]
    ]);
    loop.siteCounting = () => ({ products: [{ slug: "meadow", title: "Meadow", counting,
      pages: [...pages.keys()].filter((path) => path.endsWith("/")).map((path) => `https://meadow.example.com${path}`) }] });
    const get = vi.fn(async (url: URL) => {
      const body = pages.get(url.pathname);
      return { status: body ? 200 : 404, location: null, type: url.pathname.endsWith(".js") ? "text/javascript" : "text/html",
        close: () => {}, body: (async function* () { if (body) yield Buffer.from(body); })() };
    });
    const source = createLoopSource(loop, { conversationsDir: convDir, countingNetwork: { resolve: async () => ["93.184.216.34"], get } });
    const warning = (page: string) => `meadow.example.com${page} loads Cloudflare's counting tag more than once. Visits to this live page may be counted twice.`;
    expect(await ROUTES.siteCounting.call(source)).toEqual({
      products: [{ slug: "meadow", title: "Meadow", counting, warnings: [warning("/two/"), warning("/mixed/")] }]
    });
    expect(get.mock.calls.map(([url]) => url.hostname)).not.toContain("static.cloudflareinsights.com");
    expect(get.mock.calls.filter(([url]) => url.pathname === "/analytics.js")).toHaveLength(1);
  });

  it("builds the portfolio from LoopApi with needs-you first-class", async () => {
    const loop = fakeLoop(repo);
    const source = createLoopSource(loop, { conversationsDir: convDir });
    const p = await source.portfolio();
    expect(p.projects.find((x) => x.slug === "ppn")?.health).toBe("attention");
    expect(p.projects.find((x) => x.slug === "rebuster")).toMatchObject({ paused: true, summary: "Paused." });
    const w = await source.weather();
    // How Arcadia is doing, never a second count of what needs the operator; a failure whose card asks them is no alarm as well.
    // Requests are open about other things, and hide nothing: one failed task has no card.
    expect(w.reasons).toContain("1 failed tasks");
    expect(w.health).toBe("failed");
    expect(w.line).not.toMatch(/for you|needs? you/);
    for (const { tasks } of loop.projects) for (const t of tasks) if (t.status === "failed" && !loop.cards.some((c) => c.taskId === t.id)) t.status = "done";
    expect((await source.weather()).health).toBe("idle");
  });

  it("reads cards once for all projects and respects open and answered failure cards", async () => {
    const loop = fakeLoop(repo);
    const projects = loop.projects.slice(0, 2);
    for (const [index, project] of projects.entries()) {
      const id = `portfolio-failure-${index}`;
      project.tasks.push({ ...project.tasks[0], id, title: id, status: "failed", attempts: [] });
      loop.cards.push({
        ...loop.cards[0], id, project: project.slug, taskId: id, kind: "failed", questionKey: `task:${id}:failed:none`,
        answer: index === 0 ? null : { optionId: null, note: "Closed", by: "arcadia", answeredAt: "2026-12-27T00:00:00Z" }
      });
    }
    const listCards = vi.spyOn(loop, "listCards");
    const portfolio = await createLoopSource(loop, { conversationsDir: convDir }).portfolio();
    expect(listCards).toHaveBeenCalledTimes(1);
    expect(portfolio.projects[0].troubles?.some((item) => item.taskId === "portfolio-failure-0")).toBe(false);
    expect(portfolio.projects[1].troubles).toContainEqual({ taskId: "portfolio-failure-1", title: "portfolio-failure-1", who: "nobody", canRetry: false });
  });

  it("replays missed attempts, decisions and worker steps on a fresh Activity read", async () => {
    const loop = fakeLoop(repo);
    const task = loop.projects.find((p) => p.slug === "ppn")!.tasks.find((t) => t.id === "talk-email")!;
    const card = loop.cards.find((c) => c.project === "ppn" && c.options.length > 0)!;
    const at = (time: string) => `2026-12-10T${time}:00.000Z`;
    task.attempts = [
      { id: "first", persona: "ellis", startedAt: at("08:00"), endedAt: at("08:30"), outcome: "failed", links: [], summary: "private failure", workerId: "codex" },
      { id: "retry", persona: "ellis", startedAt: at("08:40"), endedAt: at("09:10"), outcome: "done", links: [], summary: "private result", workerId: "claude", launchedBy: "operator" }
    ];
    task.status = "done";
    Object.assign(card, { taskId: task.id, createdAt: at("08:11"), answer: { optionId: card.options[0].id, note: "private answer", answeredAt: at("08:21"), by: "operator" } });
    const log = toolLogOf(repo);
    const line = JSON.stringify({ at: at("08:20"), tool: "Bash", what: "private tool input" });
    writeFileSync(log, `${line}\n${line}\n{"at":`);
    const options = { conversationsDir: convDir, sessions: true, now: () => new Date(at("10:00")) };
    let progressReads = 0;
    const api = {
      ...loop,
      taskAgent: (_task: unknown, attempt?: { workerId?: string | null }) => attempt?.workerId === "codex" ? "Codex" : attempt?.workerId === "claude" ? "Claude Code" : null,
      taskProgressHistory: ({ workerId }: { workerId?: string | null }) => {
        progressReads++;
        return workerId === "codex" ? recordedWorkerSteps(repo) : { stamps: [], truncated: false };
      }
    };
    const get = (project = "ppn", agent = "Codex", hours = "24", sessions = true) => ROUTES.activity.call(
      createLoopSource(api, { ...options, sessions }), {}, new URLSearchParams({ project, agent, hours })
    );

    const result = await get();
    expect(result.events.map((event) => [event.kind, event.at])).toEqual([
      ["failed", at("08:30")], ["answered", at("08:21")], ["progress", at("08:20")], ["asked", at("08:11")], ["started", at("08:00")]
    ]);
    expect(await get()).toEqual(result);
    expect(JSON.stringify(result)).not.toContain("private");
    expect((await get("ppn", "Claude Code", "1")).events.map((event) => event.kind)).toEqual(["finished"]);
    expect((await get("ppn", "Claude Code")).events.map((event) => event.kind)).toEqual(["finished", "started"]);
    expect((await get("rebuster", "Codex")).events).toEqual([]);
    const previousReads = progressReads;
    expect((await get("ppn", "Codex", "24", false)).events.map((event) => event.kind)).not.toContain("progress");
    expect(progressReads).toBe(previousReads);
    expect(() => get("ppn", "Codex", "999")).toThrow(/Choose 1, 24 or 168/);
  });

  it("keeps the conversation on disk and shows cards where they were raised", async () => {
    const source = createLoopSource(fakeLoop(repo), { conversationsDir: convDir });
    await source.say("midi", "Retry with the right size.");
    const again = createLoopSource(fakeLoop(repo), { conversationsDir: convDir });
    const convo = await again.conversation("midi");
    expect(convo.map((m) => m.parts[0].kind)).toEqual(["card", "text"]);
    expect(convo[1].from).toEqual({ kind: "operator" });
  });

  it("answers through the loop and refuses what the loop refuses", async () => {
    const loop = fakeLoop(repo);
    const source = createLoopSource(loop, { conversationsDir: convDir });
    await expect(source.answerCard("card-ppn-email", { optionId: "nope" })).rejects.toMatchObject({ code: "invalid" });
    const card = await source.answerCard("card-ppn-email", { optionId: "short" });
    expect(card.answer?.optionId).toBe("short");
    await expect(source.answerCard("card-ppn-email", { optionId: "short" })).rejects.toMatchObject({ code: "conflict" });
    await expect(source.project("ghost")).rejects.toMatchObject({ code: "not_found" });
    await expect(source.promoteProposal("ppn", "p-intake-v2")).rejects.toMatchObject({ code: "conflict" });
  });

  it("takes a fix-it card's two answers, and checks again at once on \"It's fixed\"", async () => {
    const loop = fakeLoop(repo);
    const fix = { ...loop.cards[0], id: "card-fixit", kind: "fix-it" as const, questionKey: "fixit:tailnet", options: [], recommended: null, answer: null };
    loop.cards.push(fix);
    let rechecks = 0;
    loop.recheckSetup = async () => {
      rechecks += 1;
    };
    const source = createLoopSource(loop, { conversationsDir: convDir });
    await expect(source.answerCard("card-fixit", { optionId: "retry" })).rejects.toMatchObject({ code: "invalid" });
    const card = await source.answerCard("card-fixit", { optionId: "fixed" });
    expect(card.answer?.optionId).toBe("fixed");
    expect(rechecks).toBe(1);
  });

  it("brings every draft back as one Start it? ask (Zen §3.1), and a draft stands when the ask can't be raised", async () => {
    const loop = fakeLoop(repo);
    const asked: string[] = [];
    const plan = { ...loop.projects[0].plans[0], id: "plan-new", title: "Save your progress", status: "draft" as const };
    loop.draftPlan = () => plan;
    loop.askToStartPlan = (_slug, planId) => void asked.push(planId);
    const source = createLoopSource(loop, { conversationsDir: convDir });
    const draft = { title: "Save your progress", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: ["w"] }] };
    expect((await source.draftPlan!("ppn", draft)).id).toBe("plan-new");
    expect(asked).toEqual(["plan-new"]);
    loop.askToStartPlan = () => {
      throw new Error("cards file locked");
    };
    expect((await source.draftPlan!("ppn", draft)).id).toBe("plan-new");
  });

  it("reads each project's last finished step for Zen's what-finished line", async () => {
    const loop = fakeLoop(repo);
    const ppn = loop.projects.find((p) => p.slug === "ppn")!;
    ppn.tasks.push({ ...ppn.tasks[0], id: "t-done-late", title: "Ship the intake form", status: "done", mergedAt: "2026-12-13T20:00:00Z", attempts: [] });
    const p = await createLoopSource(loop, { conversationsDir: convDir }).portfolio();
    expect(p.projects.find((x) => x.slug === "ppn")?.lastDone).toEqual({ title: "Ship the intake form", at: "2026-12-13T20:00:00Z" });
  });

  it("renames a project and refuses an empty name as invalid", async () => {
    const source = createLoopSource(fakeLoop(repo), { conversationsDir: convDir });
    expect(await source.renameProject("ppn", "PPN Platform")).toEqual({ slug: "ppn", title: "PPN Platform" });
    expect((await source.project("ppn")).title).toBe("PPN Platform");
    await expect(source.renameProject("ppn", " ")).rejects.toMatchObject({ code: "invalid" });
  });

  it("writes each Settings row through the loop's verbs, over the HTTP routes, refusing what isn't a setting", async () => {
    const loop = fakeLoop(repo);
    const source = createLoopSource(loop, { conversationsDir: convDir });
    const server = createServer((req, res) => void createOperatorHandler(source)(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const app = createHttpSource(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      expect(await app.renameProject("ppn", "PPN Platform")).toEqual({ slug: "ppn", title: "PPN Platform" });
      const saved = await app.updateSettings!("ppn", { instructions: "No ads.", push: ["ntfy"], reviewSkill: "code-review", maxStartsPerDay: 20, timeZone: "America/Los_Angeles" });
      expect(saved).toMatchObject({ instructions: "No ads.", push: ["ntfy"], reviewSkill: "code-review", maxStartsPerDay: 20, timeZone: "America/Los_Angeles" });
      expect((await app.project("ppn")).settings).toMatchObject({ instructions: "No ads.", push: ["ntfy"] });
      expect(await app.moveProject!("ppn", { memoryIndex: "docs/MEMORY.md" })).toEqual({ repoPath: repo, memoryIndex: "docs/MEMORY.md" });
      // Only known settings, each of its own type, reach the loop.
      for (const bad of [{ repoPath: "/etc" }, { maxStartsPerDay: 0 }, { maxStartsPerDay: "20" }, { push: ["sms"] }, { timeZone: "Mars/Olympus" }, { paused: "yes" }, {}]) {
        await expect(app.updateSettings!("ppn", bad as never)).rejects.toMatchObject({ code: "invalid" });
      }
      const running = loop.projects.find((p) => p.tasks.some((t) => t.status === "running"));
      if (running) await expect(app.moveProject!(running.slug, { repoPath: "/elsewhere" })).rejects.toMatchObject({ code: "conflict" });
      // Look writes the room's theme.json; the room (project and portfolio reads) wears it at once.
      const brand = await app.setTheme!("ppn", { accent: "#a43fa0", mark: "🚀" });
      expect(brand).toMatchObject({ accent: "#a43fa0", mark: { kind: "emoji", value: "🚀" } });
      expect((await app.project("ppn")).brand).toMatchObject({ accent: "#a43fa0", mark: { kind: "emoji", value: "🚀" } });
      expect((await app.portfolio()).projects.find((p) => p.slug === "ppn")?.brand?.accent).toBe("#a43fa0");
      for (const bad of [{ accent: "purple", mark: "" }, { accent: "#a43fa0" }, { accent: "#a43fa0", mark: "ab" }]) {
        await expect(app.setTheme!("ppn", bad as never)).rejects.toMatchObject({ code: "invalid" });
      }
      // The app and the loop spell "the room's drawn mark" the same way.
      expect(DRAWN_MARK).toBe(HOST_DRAWN_MARK);
    } finally {
      server.close();
    }
  });

  it("shows and saves the shared settings over the HTTP routes, leaving Autopilot to its switch and refusing what isn't a setting", async () => {
    const view = {
      autopilot: { enabled: true, killed: false, flag: true },
      digestEveryMinutes: 60,
      appUrl: null as string | null,
      push: { ntfy: { enabled: false, server: "https://ntfy.sh", topic: null, keySet: false }, pushover: { enabled: false, keysSet: false }, discord: { enabled: true, channel: null } },
      secretsFile: "/home/op/.config/arcadia/secrets.env",
      keysProblem: null
    };
    const patches: unknown[] = [];
    const loop: LoopApiLike = {
      ...fakeLoop(repo),
      portfolioSettings: () => view,
      updatePortfolioSettings: (patch) => {
        patches.push(patch);
        if (patch.appUrl !== undefined) view.appUrl = patch.appUrl;
        if (patch.digestEveryMinutes !== undefined) view.digestEveryMinutes = patch.digestEveryMinutes;
        if (patch.pushover?.enabled) throw new Error("Pushover needs ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN.");
        return view;
      }
    };
    const server = createServer((req, res) => void createOperatorHandler(createLoopSource(loop, { conversationsDir: convDir }))(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const app = createHttpSource(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const shown = await app.portfolioSettings!();
      expect(shown).not.toHaveProperty("autopilot");
      expect(shown).toMatchObject({ digestEveryMinutes: 60, push: { discord: { enabled: true } } });
      expect(await app.updatePortfolioSettings!({ digestEveryMinutes: 240, appUrl: "http://arcadia.local:5173" })).toMatchObject({ digestEveryMinutes: 240, appUrl: "http://arcadia.local:5173" });
      expect(patches).toEqual([{ digestEveryMinutes: 240, appUrl: "http://arcadia.local:5173" }]);
      await expect(app.updatePortfolioSettings!({ pushover: { enabled: true } })).rejects.toMatchObject({ code: "invalid", message: expect.stringMatching(/Pushover needs/) });
      for (const bad of [{}, { enabled: true }, { digestEveryMinutes: -5 }, { digestEveryMinutes: "60" }, { ntfy: { token: "x" } }, { ntfy: { enabled: "yes" } }, { pushover: { user: "u" } }, { discord: [] }]) {
        await expect(app.updatePortfolioSettings!(bad as never)).rejects.toMatchObject({ code: "invalid" });
      }
      expect(patches).toHaveLength(2);
    } finally {
      server.close();
    }
  });

  it("maps personas to registered roles and one-sentence purposes", async () => {
    const [rowan] = await createLoopSource(fakeLoop(repo), { conversationsDir: convDir }).personas();
    expect(rowan).toEqual({ id: "rowan", name: "Rowan", role: "lead", title: "Coordinator", purpose: "Establish what matters." });
  });

  it("reads the docs index and docs, and only inside the repo", async () => {
    const source = createLoopSource(fakeLoop(repo), { conversationsDir: convDir });
    const docs = await source.docs("ppn");
    expect(docs.entries.map((e) => [e.section, e.path])).toEqual([
      ["Start", "docs/decisions.md"],
      ["Modules", "docs/modules/billing.md"]
    ]);
    expect((await source.doc("ppn", "docs/decisions.md")).title).toBe("Decisions");
    await expect(source.doc("ppn", "../../etc/passwd.md")).rejects.toMatchObject({ code: "not_found" });
    await expect(source.doc("ppn", "package.json")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("helpers", () => {
  it("refuses paths and links that leave the repo", () => {
    const repo = mkdtempSync(join(tmpdir(), "arcadia-web-safe-"));
    const outside = mkdtempSync(join(tmpdir(), "arcadia-web-out-"));
    writeFileSync(join(outside, "secret.md"), "x");
    symlinkSync(join(outside, "secret.md"), join(repo, "link.md"));
    expect(safePath(repo, "link.md")).toBeNull();
    expect(safePath(repo, "/etc/x.md")).toBeNull();
    expect(safePath(repo, "a/../../x.md")).toBeNull();
    expect(safePath(repo, "docs/ok.md")).toBe(join(repo, "docs/ok.md"));
  });

  it("parses index lines with either separator and skips external links", () => {
    expect(parseIndex("- [A](a.md): one\n- [B](../b.md) — two\n- [C](http://x)", "docs/INDEX.md").map((e) => e.path)).toEqual(["docs/a.md", "b.md"]);
  });

  it("drops a section anchor so the link opens its document", () => {
    expect(parseIndex("- [R](modules/billing.md#retry): r\n- [S](#top)", "docs/INDEX.md").map((e) => e.path)).toEqual(["docs/modules/billing.md"]);
  });

  it("keeps later messages readable after a torn last line", () => {
    const dir = mkdtempSync(join(tmpdir(), "convo-"));
    const store = new ConversationStore(dir);
    const msg = (id: string) => ({ id, project: "ppn", at: "2026-12-10T00:00:00Z", from: { kind: "operator" as const }, parts: [{ kind: "text" as const, text: id }] });
    store.append(msg("a"));
    appendFileSync(join(dir, "ppn.jsonl"), '{"id":"torn","proj');
    store.append(msg("b"));
    expect(store.read("ppn").map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("does not show a card twice when a message already carries it", () => {
    const card = fixtureCards()[0];
    const msg = { id: "m", project: "ppn", at: card.createdAt, from: { kind: "operator" as const }, parts: [{ kind: "card" as const, cardId: card.id }] };
    expect(withCards([msg], [card], "ppn")).toHaveLength(1);
  });
});

describe("task sessions", () => {
  const session = { project: "ppn", taskId: "t", persona: "ellis" as const, attemptId: "a", sessionId: "s", running: false, found: true, entries: [], truncated: false, resumeRefusal: null };

  it("refuses sessions while the host has them off, and says why", async () => {
    const loop = { ...fakeLoop(mkdtempSync(join(tmpdir(), "repo-"))), taskSession: () => session };
    const source = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    await expect(source.taskSession("ppn", "t")).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/ARCADIA_TASK_SESSIONS=1/) });
    await expect(source.resumeTask("ppn", "t", "go")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("shows the agent, model and effort in Activity while keeping unchanged scheduled runs quiet", async () => {
    const loop = {
      ...fakeLoop(mkdtempSync(join(tmpdir(), "repo-"))),
      taskAgent: (task: { id: string }) => (task.id === "talk-email" ? "Codex" : null),
      taskRanOn: (task: { id: string }) => task.id === "talk-email" ? "gpt-6, high effort" : "sonnet, low effort",
      taskLastOutput: () => "Running the email tests.",
      taskActiveAt: () => new Date().toISOString()
    };
    // A task that finished an hour ago, so the last day has something in it.
    const done = loop.projects[0].tasks.find((t) => t.id === "talk-typo")!;
    Object.assign(done.attempts[0], { endedAt: new Date(Date.now() - 3_600_000).toISOString(), outcome: "done" });
    loop.projects[0].tasks.push({ ...done, id: "quiet", attempts: [{ ...done.attempts[0], quietSchedule: true }] });
    const source = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")), sessions: true });
    const ppn = (await source.portfolio()).projects.find((p) => p.slug === "ppn")!;
    const row = ppn.activeTasks?.find((t) => t.id === "talk-email");
    expect(row).toMatchObject({ agent: "Codex", ranOn: "gpt-6, high effort", lastOutput: "Running the email tests.", session: true, state: "working" });
    expect(ppn.activeTasks?.find((t) => t.id !== "talk-email")?.agent).toBeNull();
    expect(ppn.recentTasks?.find((t) => t.id === "talk-typo")).toMatchObject({ ranOn: "sonnet, low effort" });
    expect(ppn.recentTasks?.map((t) => t.id)).not.toContain("quiet");
    // Without sessions on, no transcript is read: the host's reader is never asked.
    let asked = 0;
    const off = createLoopSource({ ...loop, taskLastOutput: () => (asked++, "read") }, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    const offRow = (await off.portfolio()).projects.find((p) => p.slug === "ppn")!.activeTasks?.find((t) => t.id === "talk-email");
    expect(asked).toBe(0);
    expect(offRow?.lastOutput).not.toBe("read");
  });

  it("reads with sessions on, and keeps Resume off without launching", async () => {
    const loop = { ...fakeLoop(mkdtempSync(join(tmpdir(), "repo-"))), taskSession: () => session };
    const source = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")), sessions: true });
    expect((await source.taskSession("ppn", "t")).resumeRefusal).toMatch(/ARCADIA_BOARD_LAUNCH=1/);
    await expect(source.resumeTask("ppn", "t", "go")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("resumes through the host's resumer and passes the loop's refusals through word for word", async () => {
    const loop = { ...fakeLoop(mkdtempSync(join(tmpdir(), "repo-"))), taskSession: () => session };
    const taskId = loop.projects[0].tasks[0].id;
    const calls: string[] = [];
    let refuse: string | null = null;
    const source = createLoopSource(loop, {
      conversationsDir: mkdtempSync(join(tmpdir(), "conv-")),
      sessions: true,
      resume: async (slug, id, message) => {
        if (refuse) throw new Error(refuse);
        calls.push(`${slug}/${id}: ${message}`);
      }
    });
    expect((await source.taskSession("ppn", taskId)).resumeRefusal).toBeNull();
    expect((await source.resumeTask("ppn", taskId, "Save on every step")).id).toBe(taskId);
    expect(calls).toEqual([`ppn/${taskId}: Save on every step`]);
    refuse = "Private Practice Now can't start another worker: 2 already running.";
    await expect(source.resumeTask("ppn", taskId, "again")).rejects.toMatchObject({ code: "conflict", message: refuse });
    await expect(source.resumeTask("ppn", "nope", "again")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("work from the conversation", () => {
  const input = { title: "Fix the email", acceptance: ["It names the practice"], persona: null, ask: "Can you fix the email?" };

  it("refuses to start or stop while the host has launching off, and says why", async () => {
    const source = createLoopSource(fakeLoop(mkdtempSync(join(tmpdir(), "repo-"))), { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    await expect(source.startTask("ppn", input)).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/ARCADIA_BOARD_LAUNCH=1/) });
    await expect(source.stopTask("ppn", "t")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("starts and stops through the host and passes the loop's refusals through word for word", async () => {
    const loop = fakeLoop(mkdtempSync(join(tmpdir(), "repo-")));
    const taskId = loop.projects[0].tasks[0].id;
    let refuse: string | null = null;
    const calls: string[] = [];
    const source = createLoopSource(loop, {
      conversationsDir: mkdtempSync(join(tmpdir(), "conv-")),
      start: async (slug, given) => {
        if (refuse) throw new Error(refuse);
        calls.push(`start ${slug}: ${given.title}`);
        return { task: { id: taskId } };
      },
      stop: async (slug, id) => {
        calls.push(`stop ${slug}/${id}`);
      }
    });
    expect((await source.startTask("ppn", input)).id).toBe(taskId);
    refuse = "Private Practice Now can't start another worker: 1 of 1 workers running.";
    await expect(source.startTask("ppn", input)).rejects.toMatchObject({ code: "conflict", message: refuse });
    const live = loop.projects[0].tasks.find((t) => t.status === "running" || t.status === "ready" || t.status === "needs-you" || t.status === "failed")!;
    await source.stopTask("ppn", live.id);
    expect(calls).toEqual(["start ppn: Fix the email", `stop ppn/${live.id}`]);
    await expect(source.stopTask("ppn", "nope")).rejects.toMatchObject({ code: "not_found" });
  });

  it("raises the coordinator's question through the loop, or says the loop is too old", async () => {
    const loop = fakeLoop(mkdtempSync(join(tmpdir(), "repo-")));
    const input = { question: "Which first?", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] };
    const old = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    await expect(old.raiseCard("ppn", input)).rejects.toMatchObject({ code: "unavailable" });
    const given: unknown[] = [];
    const card = { id: "card_1", project: "ppn", taskId: null, kind: "needs-you", title: "Which first?" };
    const source = createLoopSource(Object.assign(loop, { raiseCoordinatorCard: (slug: string, i: unknown) => (given.push([slug, i]), { kind: "raised" as const, card: card as never }) }), { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    expect(await source.raiseCard("ppn", input)).toEqual({ status: "raised", card });
    expect(given).toEqual([["ppn", input]]);
    await expect(source.raiseCard("nope", input)).rejects.toMatchObject({ code: "not_found" });
  });

  it("restarts through the host, and only when launching is on", async () => {
    const loop = fakeLoop(mkdtempSync(join(tmpdir(), "repo-")));
    const taskId = loop.projects[0].tasks[0].id;
    const off = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    await expect(off.restartTask("ppn", taskId)).rejects.toMatchObject({ code: "unavailable" });
    let refuse: string | null = "It is waiting on a card; answer the card first.";
    const source = createLoopSource(loop, {
      conversationsDir: mkdtempSync(join(tmpdir(), "conv-")),
      restart: async () => {
        if (refuse) throw new Error(refuse);
        return { task: { id: taskId } };
      }
    });
    await expect(source.restartTask("ppn", taskId)).rejects.toMatchObject({ code: "conflict", message: refuse });
    refuse = null;
    expect((await source.restartTask("ppn", taskId)).id).toBe(taskId);
    await expect(source.restartTask("ppn", "nope")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Detect services on the loop host", () => {
  it("starts the project's detect worker over HTTP, passes the loop's refusals through, and says when the host can't", async () => {
    const loop = fakeLoop(mkdtempSync(join(tmpdir(), "repo-")));
    const taskId = loop.projects[0].tasks[0].id;
    const off = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    await expect(off.detectServices!("ppn")).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/ARCADIA_BOARD_LAUNCH=1/) });
    let refuse: string | null = null;
    const pressed: string[] = [];
    const source = createLoopSource(loop, {
      conversationsDir: mkdtempSync(join(tmpdir(), "conv-")),
      detect: async (slug) => {
        if (refuse) throw new Error(refuse);
        pressed.push(slug);
        return { task: { id: taskId } };
      }
    });
    const server = createServer((req, res) => void createOperatorHandler(source)(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const phone = createHttpSource(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      expect((await phone.detectServices!("ppn")).id).toBe(taskId);
      expect(pressed).toEqual(["ppn"]);
      refuse = "Detect services is already running in this project.";
      await expect(phone.detectServices!("ppn")).rejects.toMatchObject({ message: refuse });
      await expect(phone.detectServices!("nope")).rejects.toMatchObject({ code: "not_found" });
    } finally {
      server.close();
    }
  });

  it("offers Start only for services the host file configures, and taps reach them over HTTP", async () => {
    const repo = mkdtempSync(join(tmpdir(), "repo-"));
    const loop = fakeLoop(repo);
    const dir = mkdtempSync(join(tmpdir(), "dev-"));
    const file = join(dir, "dev-services.json");
    writeFileSync(file, JSON.stringify({ projects: { ppn: { "design-system": { start: ["true"], port: 4324, url: "https://mac.example-tailnet.ts.net:4324/" } } } }), { mode: 0o600 });
    let spawned = 0;
    const devServices = createDevServices({
      file,
      repoOf: (slug) => (slug === "ppn" ? repo : null),
      logDir: join(dir, "logs"),
      probe: async () => 200,
      spawn: () => {
        spawned += 1;
        throw new Error("a running service is never started again");
      }
    });
    const off = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")) });
    expect("openDevService" in off).toBe(false);
    expect((await off.project("ppn")).launchers).toBeUndefined();
    const source = createLoopSource(loop, { conversationsDir: mkdtempSync(join(tmpdir(), "conv-")), devServices });
    expect((await source.project("ppn")).launchers).toEqual([{ service: "design-system", url: "https://mac.example-tailnet.ts.net:4324/", port: 4324 }]);
    const server = createServer((req, res) => void createOperatorHandler(source)(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const phone = createHttpSource(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      expect(await phone.openDevService!("ppn", "design-system")).toMatchObject({ state: "ready", relaunched: false, url: "https://mac.example-tailnet.ts.net:4324/" });
      expect(await phone.devServiceStatus!("ppn", "design-system")).toMatchObject({ state: "ready" });
      await expect(phone.openDevService!("ppn", "intake")).rejects.toMatchObject({ code: "not_found", message: expect.stringMatching(/isn't set up/) });
      await expect(phone.openDevService!("nope", "design-system")).rejects.toMatchObject({ code: "not_found" });
      expect(spawned).toBe(0);
    } finally {
      server.close();
    }
  });
});

describe("threads on the loop host", () => {
  let repo: string;
  let dir: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "arcadia-web-repo-"));
    dir = mkdtempSync(join(tmpdir(), "arcadia-web-threads-"));
  });

  it("shares one seen mark across clients and restarts, through the HTTP routes", async () => {
    const file = threadsFile(join(dir, "operators"));
    const loop = fakeLoop(repo);
    const source = createLoopSource(loop, { conversationsDir: join(dir, "conversations"), threadsFile: file });
    const store = new ConversationStore(join(dir, "conversations"));
    const taskId = loop.projects.find((p) => p.slug === "ppn")!.tasks.find((t) => t.openCardId === "card-ppn-email")!.id;
    store.append({ id: "ask", project: "ppn", at: "2026-12-12T09:00:00.000Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Where is the email task?" }], about: { kind: "task", id: taskId } });
    store.append({ id: "reply", project: "ppn", at: "2026-12-12T09:00:30.000Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Waiting on your card." }], about: { kind: "task", id: taskId } });
    const handle = createOperatorHandler(source);
    const server = createServer((req, res) => void handle(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const phone = createHttpSource(base);
      const desk = createHttpSource(base);
      const key = `task:${taskId}`;
      const before = await desk.threads!("ppn", { limit: 100 });
      expect(before.threads.find((t) => t.key === key)).toMatchObject({ needsYou: true, unseen: 1 });
      // Needs-you first: nothing that needs the operator comes after something that doesn't.
      const flags = before.threads.map((t) => t.needsYou);
      expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));

      await phone.markThreadSeen!("ppn", key);
      expect((await desk.threads!("ppn", { limit: 100 })).threads.find((t) => t.key === key)).toMatchObject({ unseen: 0 });
      // The task still waits on a card, so it still needs the operator; seen only cleared the unread reply.
      expect((await desk.threads!("ppn", { limit: 100 })).threads.find((t) => t.key === key)).toMatchObject({ needsYou: true, openCardId: "card-ppn-email" });

      const restarted = createLoopSource(fakeLoop(repo), { conversationsDir: join(dir, "conversations"), threadsFile: file });
      expect((await restarted.threads!("ppn", { limit: 100 })).threads.find((t) => t.key === key)).toMatchObject({ unseen: 0 });

      await desk.unmarkThreadSeen!("ppn", key);
      expect((await phone.threads!("ppn", { limit: 100 })).threads.find((t) => t.key === key)).toMatchObject({ unseen: 1 });

      const page = await phone.threads!("ppn", { limit: 1 });
      expect(page.threads).toHaveLength(1);
      expect(page.next).toBe("1");
      expect((await phone.conversation("ppn", { about: key })).map((m) => m.id)).toEqual(["ask", "reply"]);

      // Every message GET conversation returns carries its thread's key and title, an older one (no about) too.
      store.append({ id: "old", project: "ppn", at: "2026-12-12T08:00:00.000Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Morning." }] });
      const taskTitle = loop.projects.find((p) => p.slug === "ppn")!.tasks.find((t) => t.id === taskId)!.title;
      const everything = await phone.conversation("ppn");
      expect(everything.length).toBeGreaterThan(2);
      for (const m of everything) expect(m.thread, m.id).toMatchObject({ key: expect.stringMatching(/^(card|task|step|topic):/), title: expect.any(String) });
      expect(everything.find((m) => m.id === "ask")!.thread).toEqual({ key, title: taskTitle });
      expect(everything.find((m) => m.id === "old")!.thread).toEqual({ key: "topic:general", title: "General" });

      const topic = await desk.addThread!("ppn", { title: "Launch party" });
      expect(topic.key).toBe("topic:launch-party");
      await phone.addThread!("ppn", { messageId: "reply", to: topic.key });
      expect((await desk.conversation("ppn", { about: topic.key })).map((m) => m.id)).toEqual(["reply"]);
      // A moved message carries the thread it was put in.
      expect((await desk.conversation("ppn")).find((m) => m.id === "reply")!.thread).toEqual({ key: topic.key, title: "Launch party" });

      const lines = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l).kind);
      expect(lines).toEqual(["seen", "unseen", "topic", "move"]);
    } finally {
      server.close();
    }
  });

  it("has no thread routes without a threads file, and skips torn ledger lines", async () => {
    const source = createLoopSource(fakeLoop(repo), { conversationsDir: join(dir, "conversations") });
    expect("threads" in source).toBe(false);
    const file = threadsFile(join(dir, "operators"));
    const store = new ThreadStore(file);
    store.append({ kind: "topic", at: "2026-12-12T09:00:00.000Z", project: "ppn", key: "topic:a", title: "A" });
    appendFileSync(file, '{"kind":"seen","at":');
    store.append({ kind: "topic", at: "2026-12-12T09:01:00.000Z", project: "ppn", key: "topic:b", title: "B" });
    expect(store.read().map((e) => (e.kind === "topic" ? e.title : e.kind))).toEqual(["A", "B"]);
  });
});
