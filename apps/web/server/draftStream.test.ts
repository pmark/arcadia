/**
 * The live draft for the Operator app (draftStream.ts) and the coordinator's
 * draft verbs, over a real host in process and a throwaway loop state: the
 * stream pushes every durable write by anyone, a dropped stream comes back
 * with what it missed, "Why" reads only the item's own exchange, and the
 * coordinator collects, corrects and resumes with no coding agent. Fixtures
 * only (Number Trek is replayed in a temp folder); no live state.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import { ProjectDrafts, type DraftView } from "../../../src/loop/drafts.ts";
import { LoopStore } from "../../../src/loop/store.ts";
import type { ConversationMessage, OperatorSource } from "../src/contract/operator.ts";
import type { DraftWhy } from "../src/contract/drafts.ts";
import { operatorAppHandler } from "./host.ts";
import { createCoordinatorActions } from "./coordinatorActions.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-draft-live-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = path.join(root, "state");
  for (const slug of ["number-trek", "other"]) mkdirSync(path.join(root, slug, ".git"), { recursive: true });
  const api = new LoopApi(stateDir);
  api.registerProject({ slug: "number-trek", title: "Number Trek", repoPath: path.join(root, "number-trek") });
  api.registerProject({ slug: "other", title: "Other", repoPath: path.join(root, "other") });
  // The conversation is private to the app: the draft only points into it.
  const messages: ConversationMessage[] = [
    { id: "m1", project: "number-trek", at: "2026-12-15T10:00:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Make it one continuous journey, no levels." }] },
    { id: "m2", project: "number-trek", at: "2026-12-15T10:00:05Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Kept: one continuous journey." }] },
    { id: "m3", project: "number-trek", at: "2026-12-15T10:01:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Something unrelated about lunch." }] },
    { id: "x1", project: "other", at: "2026-12-15T10:02:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Another Project's secret plan." }] }
  ];
  const source = { conversation: async (slug: string) => messages.filter((m) => m.project === slug) } as unknown as OperatorSource;
  // The app's service and, apart, a coding agent's (its own process in real use): one draft file between them.
  const appDrafts = new ProjectDrafts(new LoopStore(stateDir));
  const agentDrafts = new ProjectDrafts(new LoopStore(stateDir));
  return { root, stateDir, api, source, messages, appDrafts, agentDrafts };
}

async function host(f: ReturnType<typeof fixture>): Promise<{ port: number; server: Server }> {
  const server = createServer(operatorAppHandler({ source: f.source, distDir: "/nonexistent-dist", drafts: f.appDrafts, draftStreamIntervalMs: 25, authenticateActivation: () => true }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, server };
}

function call(port: number, method: string, p: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path: `/api/v1${p}`, headers: body ? { "content-type": "application/json", origin: `http://127.0.0.1:${port}` } : {} }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) as Record<string, unknown> }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/** A stream reader: each `draft` event, with the time it arrived. */
function stream(port: number, project: string, lastEventId?: number) {
  const events: { view: DraftView; id: string; got: number }[] = [];
  const waiters: (() => void)[] = [];
  let res: IncomingMessage | null = null;
  let status = 0;
  const opened = new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: `/api/v1/drafts/stream?project=${project}`, headers: lastEventId === undefined ? {} : { "last-event-id": String(lastEventId) } }, (r) => {
      res = r;
      status = r.statusCode ?? 0;
      resolve(status);
      let buf = "";
      r.on("data", (c: Buffer) => {
        buf += c.toString();
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const lines = block.split("\n");
          const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
          const id = lines.find((l) => l.startsWith("id: "))?.slice(4) ?? "";
          if (lines.includes("event: draft") && data) {
            events.push({ view: JSON.parse(data) as DraftView, id, got: performance.now() });
            for (const w of waiters.splice(0)) w();
          }
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
  const until = async (pred: (v: DraftView) => boolean, ms = 3000): Promise<{ view: DraftView; got: number }> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = events.find((e) => pred(e.view));
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error(`No matching draft event in ${ms} ms (got revisions ${events.map((e) => e.view.revision).join(", ")})`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  const close = () => res?.destroy();
  cleanup.push(close);
  return { events, opened, until, close, status: () => status };
}

const agent = { surface: "claude" as const, name: "Ellis" };
let seq = 0;
const rid = () => `req-test-${(seq += 1).toString().padStart(6, "0")}`;

describe("the live draft stream", () => {
  it("pushes the whole view on every durable write by anyone, inside one second at p95", async () => {
    const f = fixture();
    f.appDrafts.setConsent("number-trek", "agents", "on", "cli");
    f.appDrafts.setConsent("number-trek", "operator", "on", "operator-app");
    const { port } = await host(f);
    const s = stream(port, "number-trek");
    expect(await s.opened).toBe(200);
    await s.until((v) => v.revision === 0);
    const latencies: number[] = [];
    for (let i = 0; i < 30; i++) {
      // Alternate the writers: a coding agent's own service, then the app's.
      const svc = i % 2 === 0 ? f.agentDrafts : f.appDrafts;
      const by = i % 2 === 0 ? agent : { surface: "operator" as const };
      const before = performance.now();
      const receipt = svc.submit("number-trek", { requestId: rid(), baseRevision: i, by, ops: [{ op: "add", kind: i % 3 === 0 ? "step" : "choice", text: `Item ${i}` }] });
      // The receipt is the durable write: measure from it to the event's arrival.
      const durable = performance.now();
      const hit = await s.until((v) => v.revision === receipt.revision);
      latencies.push(hit.got - durable);
      expect(durable - before).toBeLessThan(1000);
      expect(hit.view.at).not.toBeNull();
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1];
    // The measured number is printed for the PR's report; the target is under a second.
    console.info(`[draft-stream] visible-update latency from durable receipt: p50 ${latencies[14].toFixed(0)} ms, p95 ${p95.toFixed(0)} ms over ${latencies.length} writes`);
    expect(p95).toBeLessThan(1000);
    const last = s.events.at(-1)!.view;
    expect(last.plan?.status).toBe("draft");
    expect(last.plan?.steps.length).toBe(10);
    expect(last.authority).toEqual({ approves: false, starts: false, writesPlans: false, writesGovernedDocuments: false });
  });

  it("brings a dropped stream back to the current draft with every change it missed", async () => {
    const f = fixture();
    f.appDrafts.setConsent("number-trek", "agents", "on", "cli");
    const { port } = await host(f);
    const first = stream(port, "number-trek");
    await first.until((v) => v.revision === 0);
    f.agentDrafts.submit("number-trek", { requestId: rid(), baseRevision: 0, by: agent, ops: [{ op: "add", kind: "choice", text: "Seen live" }] });
    const seen = await first.until((v) => v.revision === 1);
    first.close();
    // While the app is away: two more changes.
    f.agentDrafts.submit("number-trek", { requestId: rid(), baseRevision: 1, by: agent, ops: [{ op: "add", kind: "step", text: "Missed one" }] });
    f.agentDrafts.submit("number-trek", { requestId: rid(), baseRevision: 2, by: agent, ops: [{ op: "title", text: "Number Trek journey" }] });
    // EventSource sends the last id it saw; the host answers with the current view and what was missed.
    const back = stream(port, "number-trek", Number(first.events.at(-1)!.id));
    const caught = await back.until(() => true);
    expect(seen.view.revision).toBe(1);
    expect(caught.view.revision).toBe(3);
    expect(caught.view.design.title).toBe("Number Trek journey");
    expect(caught.view.changes?.map((c) => c.revision)).toEqual([2, 3]);
    expect(caught.view.design.items.map((i) => i.text)).toEqual(["Seen live", "Missed one"]);
  });

  it("pushes consent and the one-time ask too, and refuses unknown Projects before streaming", async () => {
    const f = fixture();
    const { port } = await host(f);
    const s = stream(port, "number-trek");
    await s.until((v) => v.revision === 0 && !v.asked);
    // A save on the operator's surface before consent keeps nothing, and the app is asked once.
    const refused = await call(port, "POST", "/drafts/submit", { project: "number-trek", requestId: rid(), baseRevision: 0, ops: [{ op: "add", kind: "choice", text: "Not yet" }] });
    expect(refused).toMatchObject({ status: 409, json: { refusal: "no-consent" } });
    const asked = await s.until((v) => v.asked);
    expect(asked.view.revision).toBe(0);
    expect(asked.view.design.items).toEqual([]);
    expect(readFileSync(path.join(f.stateDir, "drafts", "number-trek.json"), "utf8")).not.toContain("Not yet");
    await call(port, "POST", "/drafts/consent", { project: "number-trek", scope: "operator", state: "on" });
    await s.until((v) => v.consent.operator === "on");
    expect((await call(port, "GET", "/drafts/stream?project=ghost")).status).toBe(404);
  });
});

describe("Why an item is in the draft", () => {
  async function kept(f: ReturnType<typeof fixture>, source?: string, ref?: string) {
    f.appDrafts.setConsent("number-trek", "operator", "on", "operator-app");
    const r = f.appDrafts.submit("number-trek", { requestId: rid(), baseRevision: f.appDrafts.context("number-trek").revision, by: { surface: "operator", name: "Rowan" }, ops: [{ op: "add", kind: ref ? "artifact" : "choice", text: "One continuous journey", ...(source ? { source } : {}), ...(ref ? { ref, refRevision: "abc1234" } : {}) }] });
    return r.itemIds[0]!;
  }

  it("shows the operator's words as intent, the reply as context, and the ref as evidence", async () => {
    const f = fixture();
    const { port } = await host(f);
    const id = await kept(f, "msg:m1");
    const why = (await call(port, "GET", `/drafts/why?project=number-trek&item=${id}`)).json as unknown as DraftWhy;
    expect(why.source).toEqual({ state: "available", messageId: "m1" });
    expect(why.intent?.text).toBe("Make it one continuous journey, no levels.");
    expect(why.context.map((c) => [c.from, c.text])).toEqual([["rowan", "Kept: one continuous journey."]]);
    // Only that exchange: nothing else said in the conversation comes back.
    expect(JSON.stringify(why)).not.toContain("lunch");
    const artifact = await kept(f, undefined, "docs/journey.md");
    const ev = (await call(port, "GET", `/drafts/why?project=number-trek&item=${artifact}`)).json as unknown as DraftWhy;
    expect(ev.evidence).toEqual({ ref: "docs/journey.md", refRevision: "abc1234" });
    expect(ev.intent).toBeNull();
    expect(ev.source).toMatchObject({ state: "none" });
  });

  it("keeps Why context within the operator's own exchange", async () => {
    const f = fixture();
    f.messages.push(
      { id: "m4", project: "number-trek", at: "2026-12-15T10:03:00Z", from: { kind: "operator" }, parts: [{ kind: "text", text: "Add a map." }] },
      { id: "m5", project: "number-trek", at: "2026-12-15T10:03:05Z", from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Kept: add a map." }] }
    );
    const { port } = await host(f);
    const unanswered = await kept(f, "msg:m3");
    const why = await call(port, "GET", `/drafts/why?project=number-trek&item=${unanswered}`);
    expect(why.status).toBe(200);
    expect(why.json).toMatchObject({
      source: { state: "available", messageId: "m3" },
      intent: { messageId: "m3", text: "Something unrelated about lunch." },
      context: []
    });
    f.messages.splice(-1, 0, { id: "notice", project: "number-trek", at: "2026-12-15T10:03:01Z", from: { kind: "system" }, parts: [{ kind: "text", text: "Draft updated." }] });
    const answered = await kept(f, "msg:m4");
    expect((await call(port, "GET", `/drafts/why?project=number-trek&item=${answered}`)).json).toMatchObject({
      intent: { messageId: "m4" },
      context: [{ messageId: "m5", from: "rowan", text: "Kept: add a map." }]
    });
  });

  it("says plainly when the source can't be reached, and never reads another Project's conversation", async () => {
    const f = fixture();
    const { port } = await host(f);
    const gone = await kept(f, "msg:deleted-message");
    expect((await call(port, "GET", `/drafts/why?project=number-trek&item=${gone}`)).json).toMatchObject({ intent: null, context: [], source: { state: "inaccessible" } });
    const foreign = await kept(f, "msg:x1");
    const why = (await call(port, "GET", `/drafts/why?project=number-trek&item=${foreign}`)).json;
    expect(why).toMatchObject({ source: { state: "inaccessible" } });
    expect(JSON.stringify(why)).not.toContain("secret");
    expect((await call(port, "GET", "/drafts/why?project=number-trek&item=itm_000000000000")).status).toBe(400);
    expect((await call(port, "GET", `/drafts/why?project=other&item=${foreign}`)).status).toBe(400);
  });
});

describe("the coordinator's draft verbs (Operator only, no coding agent)", () => {
  function verbs(f: ReturnType<typeof fixture>, words: string, messageId?: string) {
    const logFile = path.join(f.root, "acts.jsonl");
    const factory = createCoordinatorActions({
      source: f.source,
      log: { append: () => {} },
      pulls: { read: async () => { throw new Error("no"); }, markReady: async () => {}, merge: async () => {} },
      reviews: {} as never,
      allowedRepos: async () => [],
      logFile,
      drafts: f.appDrafts
    });
    const list = factory({ slug: "number-trek", operatorWords: words, messageId });
    return (name: string) => list.find((v) => v.name === name)!;
  }

  it("keeps nothing before the operator's Keep, and doesn't take any other answer as one", async () => {
    const f = fixture();
    const verb = verbs(f, "Yes", "m1");
    expect(await verb("keep_in_draft").run({ kind: "choice", text: "One continuous journey" })).toMatch(/^Not kept\. .*asks them once/);
    const view = f.appDrafts.context("number-trek");
    expect(view.asked).toBe(true);
    expect(view.consent.operator).toBeNull();
    expect(view.revision).toBe(0);
    f.appDrafts.setConsent("number-trek", "operator", "off", "operator-app");
    expect(await verb("keep_in_draft").run({ kind: "choice", text: "One continuous journey" })).toMatch(/turned the shared draft off/);
  });

  it("uses the coordinator's observed revision for corrections, removals and title replacements", async () => {
    const f = fixture();
    const project = "number-trek";
    f.appDrafts.setConsent(project, "operator", "on", "operator-app");
    f.agentDrafts.setConsent(project, "agents", "on", "cli");
    const verb = verbs(f, "Correct the draft.", "m1");
    const kept = await verb("keep_in_draft").run({ kind: "step", text: "Map the route", title: "First title", base_revision: "0" });
    const id = /itm_[0-9a-f]{12}/.exec(kept)![0];
    expect(await verb("read_draft").run({})).toContain("revision 1");
    const agent = { surface: "claude" as const, name: "Ellis" };
    f.agentDrafts.submit(project, { requestId: rid(), baseRevision: 1, by: agent, ops: [
      { op: "edit", id, text: "Map the new route" }, { op: "title", text: "Agent title" }
    ] });
    for (const base_revision of [undefined, "", "bad", "-1", "1.5", "99"]) {
      expect(await verb("correct_draft").run({ id, text: "Coordinator route", base_revision })).toMatch(/^Not changed:/);
      expect(await verb("correct_draft").run({ id, remove: true, base_revision })).toMatch(/^Not changed:/);
      expect(await verb("keep_in_draft").run({ kind: "choice", text: "Keep this", title: "Coordinator title", base_revision })).toMatch(/^Not changed:/);
    }
    expect(f.appDrafts.context(project)).toMatchObject({ revision: 2, design: { title: "Agent title", items: [{ id, text: "Map the new route" }] } });
    expect(await verb("correct_draft").run({ id, remove: true, base_revision: "1" })).toMatch(/^Not changed:/);
    expect(await verb("correct_draft").run({ id, text: "Coordinator route", base_revision: "1" })).toMatch(/both versions are kept/);
    expect(await verb("keep_in_draft").run({ kind: "choice", text: "Keep this", title: "Coordinator title", base_revision: "1" })).toMatch(/title conflict/i);
    expect(f.appDrafts.context(project)).toMatchObject({
      design: { title: "Agent title", items: [{
        id, text: "Map the new route", source: "msg:m1",
        by: { surface: "operator", name: "Rowan" }, lastBy: { surface: "operator", name: "Rowan" },
        conflicts: [{ value: "Coordinator route", by: { surface: "operator", name: "Rowan" } }]
      }, { text: "Keep this", source: "msg:m1" }] },
      plan: { status: "draft" },
      authority: { approves: false, starts: false, writesPlans: false, writesGovernedDocuments: false }
    });
    const before = f.appDrafts.context(project);
    expect(await verb("keep_in_draft").run({ kind: "choice", text: "Another choice", title: "Unseen title conflict", base_revision: "2" })).toMatch(/^Not changed:/);
    expect(f.appDrafts.context(project)).toEqual(before);
    expect(await verb("keep_in_draft").run({ kind: "choice", text: "Plain addition" })).toMatch(/^Kept as choice/);
    const current = String(f.appDrafts.context(project).revision);
    expect(await verb("correct_draft").run({ id, text: "Final route", base_revision: current })).toMatch(/^Corrected/);
    expect(f.appDrafts.context(project).design.items[0]?.text).toBe("Final route");
  });

  it("collects choices, proposes steps, corrects and resumes from the draft alone", async () => {
    const f = fixture();
    f.appDrafts.setConsent("number-trek", "operator", "on", "operator-app");
    const turn1 = verbs(f, "Make it one continuous journey, no levels.", "m1");
    const kept = await turn1("keep_in_draft").run({ kind: "choice", text: "One continuous journey, no levels", title: "Number Trek journey" });
    expect(kept).toMatch(/^Kept as choice itm_[0-9a-f]{12} \(draft revision 1\)/);
    await turn1("keep_in_draft").run({ kind: "step", text: "Sketch the journey map" });
    const id = /itm_[0-9a-f]{12}/.exec(kept)![0];
    expect(f.appDrafts.context("number-trek").design.items[0]).toMatchObject({ source: "msg:m1", by: { surface: "operator", name: "Rowan" } });
    // A later turn (a restart in between changes nothing: the draft is on disk) reads it back and corrects it.
    const turn2 = verbs(f, "Actually, two chapters.", "m3");
    const read = await turn2("read_draft").run({});
    expect(read).toContain("Number Trek journey");
    expect(read).toContain(`${id} choice: One continuous journey, no levels`);
    expect(read).toContain("draft Plan has 1 step");
    expect(await turn2("correct_draft").run({ id, text: "Two chapters, one journey", base_revision: "2" })).toMatch(/^Corrected/);
    expect(await turn2("correct_draft").run({ id: "itm_000000000000", remove: true, base_revision: "2" })).toMatch(/^Not kept: No item/);
    const after = f.appDrafts.context("number-trek");
    expect(after.design.items.find((i) => i.id === id)?.text).toBe("Two chapters, one journey");
    expect(after.plan?.status).toBe("draft");
    // Nothing governed was touched: no Plan, task or card in the loop.
    const project = f.api.store.readProject("number-trek")!;
    expect(project.plans).toEqual([]);
    expect(project.tasks).toEqual([]);
    expect(f.api.listCards({ project: "number-trek" })).toEqual([]);
  });
});
