/**
 * One conversation across every Project (docs/design/one-conversation):
 * a message naming no Project is worked out from its words and the latest
 * topic, an unsure one starts nothing, Move goes between Projects with no
 * copy left behind, and a Project's words reach another only when the
 * operator's own Move takes them there.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import type { About, ConversationMessage } from "../src/contract/operator.ts";
import { parseThreadKey } from "../src/contract/threads.ts";
import { coordinatorStreamPath, readCoordinatorEvents } from "../src/contract/coordinator.ts";
import { createAskRouter, latestExchange } from "./askRoute.ts";
import { createCoordinatorChat, type CoordinatorTurnInput } from "./coordinator.ts";
import { operatorAppHandler } from "./host.ts";
import { ConversationStore, createLoopSource } from "./loopSource.ts";
import { threadsFile } from "./threads.ts";

const SECRET = "Orchard's private price is 4,180 a seat";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function host(clock = { at: Date.parse("2027-01-01T18:00:00Z") }) {
  const dir = mkdtempSync(join(tmpdir(), "one-conversation-"));
  dirs.push(dir);
  const api = new LoopApi(dir);
  api.registerProject({ slug: "orchard", title: "Orchard", repoPath: dir });
  api.registerProject({ slug: "meadow", title: "Meadow", repoPath: dir });
  const conversationsDir = join(dir, "conversations");
  const log = new ConversationStore(conversationsDir);
  const now = () => new Date(clock.at);
  const source = createLoopSource(api, { conversationsDir, threadsFile: threadsFile(dir), now });
  let seq = 0;
  const put = (project: string, from: ConversationMessage["from"], text: string, at = now()) => {
    const m: ConversationMessage = { id: `m${(seq += 1)}`, project, at: at.toISOString(), from, parts: [{ kind: "text", text }] };
    log.append(m);
    return m;
  };
  const file = (slug: string) => {
    try {
      return readFileSync(join(conversationsDir, `${slug}.jsonl`), "utf8");
    } catch {
      return "";
    }
  };
  return { dir, api, log, source, now, clock, put, file };
}

describe("working out the Project from the words and the latest topic", () => {
  it("offers the latest Project first in ask mode and files a plain follow-up only in auto mode", async () => {
    const h = host();
    h.put("meadow", { kind: "operator" }, "Draft the spring newsletter", new Date(h.clock.at - 10 * 60_000));
    h.put("orchard", { kind: "operator" }, "Sketch the pricing page", new Date(h.clock.at - 3 * 60_000));
    h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a first sketch.", new Date(h.clock.at - 2 * 60_000));
    const opts = { source: h.source, held: () => null, now: h.now };
    const router = createAskRouter({ ...opts, mode: "ask" });
    const auto = createAskRouter({ ...opts, mode: "auto" });
    const followUp = { text: "make it bigger", pictures: [] };

    const asked = await router.route(followUp);
    expect(asked.kind === "ask" && asked.choices[0]).toEqual({ slug: "orchard", label: "Orchard" });
    expect(await auto.route(followUp)).toMatchObject({ kind: "sure", slug: "orchard", why: "It follows your last message in Orchard." });
    // Acting on "that" is never guessed: it asks, the latest topic first.
    const publish = await auto.route({ text: "publish that", pictures: [] });
    expect(publish.kind === "ask" && publish.choices[0]).toMatchObject({ slug: "orchard" });
    // Words that stand on their own and name nothing are asked about.
    expect(await router.route({ text: "Change the headline", pictures: [] })).toMatchObject({ kind: "ask" });
  });

  it("asks before following the latest exchange even when there is just one Project", async () => {
    const h = host();
    h.put("orchard", { kind: "operator" }, "Sketch the pricing page");
    const portfolio = await h.source.portfolio();
    const source = { ...h.source, portfolio: async () => ({ ...portfolio, projects: portfolio.projects.filter((p) => p.slug === "orchard") }) };
    const router = createAskRouter({ source, held: () => null, now: h.now });

    expect(await router.route({ text: "make it bigger", pictures: [] })).toMatchObject({ kind: "ask", choices: [{ slug: "orchard" }] });
  });

  it("asks when the latest exchange is old", async () => {
    const h = host();
    h.put("orchard", { kind: "operator" }, "Sketch the pricing page", new Date(h.clock.at - 2 * 60 * 60_000));
    const router = createAskRouter({ source: h.source, held: () => null, now: h.now });
    expect(await latestExchange(h.source, ["orchard", "meadow"], h.clock.at)).toBeNull();
    expect(await router.route({ text: "make it simpler", pictures: [] })).toMatchObject({ kind: "ask" });
  });

  it("ignores exchanges with invalid timestamps", async () => {
    const h = host();
    const message = h.put("orchard", { kind: "operator" }, "Sketch the pricing page");
    h.log.append({ ...message, id: "bad-time", project: "meadow", at: "unknown" });
    expect(await latestExchange(h.source, ["meadow", "orchard"], h.clock.at)).toBe("orchard");
  });

  it("a default-mode follow-up starts nothing before the operator picks", async () => {
    const h = host();
    h.put("orchard", { kind: "operator" }, "Sketch the pricing page");
    const history = h.file("orchard");
    const turns: CoordinatorTurnInput[] = [];
    const coordinator = createCoordinatorChat({
      source: h.source, log: h.log, now: h.now,
      runtime: { async *turn(input) { turns.push(input); yield { kind: "done", text: "On it." }; } }
    });
    const askRouter = createAskRouter({ source: h.source, held: () => null, now: h.now });
    const server = createServer(operatorAppHandler({ source: h.source, coordinator, askRouter, distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
      const res = await fetch(`${base}/ask/route`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "make it bigger" }) });
      const route = await res.json();
      expect(route).toMatchObject({ kind: "ask", question: "Which Project is this about?" });
      expect(route.choices[0]).toMatchObject({ slug: "orchard" });
      expect(h.file("orchard")).toBe(history);
      expect(h.file("meadow")).toBe("");
      expect(h.api.getProject("orchard").tasks).toEqual([]);
      expect(h.api.getProject("meadow").tasks).toEqual([]);
      expect(turns).toHaveLength(0);
    } finally {
      server.close();
    }
  });
});

describe("Move between Projects", () => {
  it("moves the message and its reply, leaves no copy, and Undo puts them back in their thread", async () => {
    const h = host();
    const said = h.put("orchard", { kind: "operator" }, "Write the spring issue intro");
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Kept as an idea.");
    const other = h.put("orchard", { kind: "operator" }, "Sketch the pricing page");

    const moved = await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    expect(moved).toMatchObject({ project: "meadow", ids: [said.id, reply.id], from: { project: "orchard", key: "topic:general" } });
    expect(moved.key).toMatch(/^topic:write-spring-issue-intro/);
    expect(moved.title).toBe("Write spring issue intro");
    expect(h.file("orchard")).not.toContain(said.id);
    expect(h.file("orchard")).not.toContain(reply.id);
    expect(h.file("orchard")).toContain(other.id);
    const meadow = await h.source.conversation("meadow");
    expect(meadow.map((m) => [m.id, m.project, m.thread?.key])).toEqual([[said.id, "meadow", moved.key], [reply.id, "meadow", moved.key]]);
    // A retry after the move finished changes nothing and copies nothing.
    await expect(h.source.moveMessage!("orchard", said.id, { to: "meadow" })).rejects.toThrow(/No such message/);
    expect(h.log.read("meadow").map((m) => m.id)).toEqual([said.id, reply.id]);

    const back = await h.source.moveMessage!("meadow", said.id, { to: moved.from.project, key: moved.from.key });
    expect(back).toMatchObject({ project: "orchard", key: "topic:general", title: "General" });
    expect(h.file("meadow")).not.toContain(said.id);
    expect((await h.source.conversation("orchard")).map((m) => m.id).sort()).toEqual([said.id, reply.id, other.id].sort());
  });

  it("Undo moves only the original exchange when target messages split it in time order", async () => {
    const h = host();
    const at = (offset: number) => new Date(h.clock.at + offset);
    const said = h.put("orchard", { kind: "operator" }, "Draft an intro", at(0));
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a draft.", at(2));
    const interleaved = h.put("meadow", { kind: "operator" }, "How is the newsletter?", at(1));
    const otherReply = h.put("meadow", { kind: "persona", persona: "rowan" }, "Ready to read.", at(3));

    const moved = await h.source.moveMessage!("orchard", said.id, { to: "meadow", key: "topic:general" });
    expect((await h.source.conversation("meadow")).map((m) => m.id)).toEqual([said.id, interleaved.id, reply.id, otherReply.id]);

    const back = await h.source.moveMessage!("meadow", said.id, { to: moved.from.project, key: moved.from.key });
    expect(back.ids).toEqual([said.id, reply.id]);
    expect((await h.source.conversation("meadow")).map((m) => m.id)).toEqual([interleaved.id, otherReply.id]);
    expect((await h.source.conversation("orchard")).map((m) => m.id)).toEqual([said.id, reply.id]);
  });

  it("refuses an exchange whose card was announced beside the reply", async () => {
    const h = host();
    const said = h.put("orchard", { kind: "operator" }, "Which price should we test?");
    h.log.append({ id: "n1", project: "orchard", at: h.now().toISOString(), from: { kind: "system" }, parts: [{ kind: "text", text: "Rowan asked: Which price?" }, { kind: "card", cardId: "c1" }] });
    h.put("orchard", { kind: "persona", persona: "rowan" }, "I put the choice on a card.");
    await expect(h.source.moveMessage!("orchard", said.id, { to: "meadow" })).rejects.toThrow(/raised a card in Orchard/);
    expect(h.file("meadow")).toBe("");
  });

  it("Undo and a later Move look only at what was moved, not at the new Project's own work", async () => {
    const h = host();
    h.api.registerProject({ slug: "harbor", title: "Harbor", repoPath: h.dir });
    const at = (offset: number) => new Date(h.clock.at + offset);
    const said = h.put("orchard", { kind: "operator" }, "Draft an intro", at(0));
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a draft.", at(3));
    const theirs = h.put("meadow", { kind: "operator" }, "Fix the login page", at(1));
    h.log.append({ id: "s1", project: "meadow", at: at(4).toISOString(), from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Started." }, { kind: "started", tasks: ["t1"] }] });
    h.log.append({ id: "s0", project: "meadow", at: at(0).toISOString(), from: { kind: "system" }, parts: [{ kind: "started", tasks: ["t0"] }] });

    const moved = await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    const back = await h.source.moveMessage!("meadow", said.id, { to: "orchard", key: moved.from.key });
    expect(back.ids).toEqual([said.id, reply.id]);

    await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    const onward = await h.source.moveMessage!("meadow", said.id, { to: "harbor" });
    expect(onward.ids).toEqual([said.id, reply.id]);
    expect(h.log.read("harbor").map((m) => m.id)).toEqual([said.id, reply.id]);
    expect(h.log.read("meadow").map((m) => m.id).sort()).toEqual(["s0", "s1", theirs.id].sort());
  });

  it("a reply that comes after an Undo goes along with the next Move", async () => {
    const h = host();
    const said = h.put("orchard", { kind: "operator" }, "Draft an intro");
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a draft.");
    const moved = await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    await h.source.moveMessage!("meadow", said.id, { to: "orchard", key: moved.from.key });
    h.clock.at += 1000;
    const later = h.put("orchard", { kind: "persona", persona: "rowan" }, "And a shorter one.");
    expect((await h.source.moveMessage!("orchard", said.id, { to: "meadow" })).ids).toEqual([said.id, reply.id, later.id]);
  });

  it("Undo back to a Project it was only passing through keeps the pair together", async () => {
    const h = host();
    h.api.registerProject({ slug: "harbor", title: "Harbor", repoPath: h.dir });
    const at = (offset: number) => new Date(h.clock.at + offset);
    const said = h.put("orchard", { kind: "operator" }, "Draft an intro", at(0));
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a draft.", at(2));
    h.put("meadow", { kind: "operator" }, "How is the newsletter?", at(1));
    await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    const onward = await h.source.moveMessage!("meadow", said.id, { to: "harbor" });
    await h.source.moveMessage!("harbor", said.id, { to: "meadow", key: onward.from.key });
    expect((await h.source.moveMessage!("meadow", said.id, { to: "orchard" })).ids).toEqual([said.id, reply.id]);
  });

  it("a retry after a crash finishes the same move and leaves a newer reply behind", async () => {
    const h = host();
    const said = h.put("orchard", { kind: "operator" }, "Draft an intro");
    const reply = h.put("orchard", { kind: "persona", persona: "rowan" }, "Here is a draft.");
    const before = h.log.read("orchard");
    await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    // The copy was written, but the source was never rewritten; then another reply came.
    for (const m of before) h.log.append(m);
    const newer = h.put("orchard", { kind: "persona", persona: "rowan" }, "One more thought.");

    const again = await h.source.moveMessage!("orchard", said.id, { to: "meadow" });
    expect(again.ids).toEqual([said.id, reply.id]);
    expect(h.log.read("meadow").map((m) => m.id)).toEqual([said.id, reply.id]);
    expect(h.log.read("orchard").map((m) => m.id)).toEqual([newer.id]);
    const back = await h.source.moveMessage!("meadow", said.id, { to: "orchard", key: again.from.key });
    expect(back.ids).toEqual([said.id, reply.id]);
  });

  it("refuses work that already started in its Project, and Move within a Project stays a thread move", async () => {
    const h = host();
    const said = h.put("orchard", { kind: "operator" }, "Fix the login page");
    h.log.append({ id: "r1", project: "orchard", at: h.now().toISOString(), from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Started." }, { kind: "started", tasks: ["t1"] }] });
    await expect(h.source.moveMessage!("orchard", said.id, { to: "meadow" })).rejects.toThrow(/started work in Orchard/);
    expect(h.file("meadow")).toBe("");
    // Work announced in its new task's own thread still keeps the message where it is.
    const asked = h.put("orchard", { kind: "operator" }, "Add a receipt email");
    h.log.append({ id: "r2", project: "orchard", at: h.now().toISOString(), about: { kind: "task", id: "t2" }, from: { kind: "persona", persona: "rowan" }, parts: [{ kind: "text", text: "Started “Add a receipt email”." }, { kind: "started", tasks: ["t2"] }] });
    h.put("orchard", { kind: "persona", persona: "rowan" }, "On it.");
    await expect(h.source.moveMessage!("orchard", asked.id, { to: "meadow" })).rejects.toThrow(/started work in Orchard/);
    expect(h.file("meadow")).toBe("");
    await expect(h.source.moveMessage!("orchard", said.id, { to: "orchard" })).rejects.toThrow(/already in this Project/);
    await expect(h.source.moveMessage!("orchard", "r1", { to: "meadow" })).rejects.toThrow(/your own message/);
  });
});

describe("a Project's words stay in it", () => {
  it("reach another Project's coordinator only when the operator moves them there", async () => {
    const h = host();
    const turns: CoordinatorTurnInput[] = [];
    const coordinator = createCoordinatorChat({
      source: h.source, log: h.log, now: h.now,
      runtime: { async *turn(input) { turns.push(input); yield { kind: "done", text: "Noted." }; } }
    });
    const server = createServer(operatorAppHandler({ source: h.source, coordinator, askRouter: createAskRouter({ source: h.source, held: () => null, now: h.now }), distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const say = async (slug: string, text: string, about?: About) => {
      const res = await fetch(`${base}${coordinatorStreamPath(slug)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, ...(about ? { about } : {}) }) });
      for await (const event of readCoordinatorEvents(res.body!)) if (event.kind === "reply") return event.message;
      throw new Error("no reply");
    };
    const seen = (turn: CoordinatorTurnInput) => JSON.stringify(turn);
    try {
      const secret = h.put("orchard", { kind: "operator" }, SECRET);
      // The latest topic is Orchard's, but a message that names Meadow goes to Meadow without Orchard's words.
      await say("meadow", "What is next for Meadow?");
      expect(seen(turns.at(-1)!)).not.toContain("4,180");
      // The router reads where the latest exchange was and hands on only the Project's name.
      const routed = await fetch(`${base}/ask/route`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "make it shorter" }) }).then((r) => r.json());
      expect(JSON.stringify(routed)).not.toContain("4,180");

      // The operator's Move is what needs the words in Meadow: now Meadow's coordinator sees them, and Orchard keeps none.
      await h.source.moveMessage!("orchard", secret.id, { to: "meadow" });
      // Each topic has its own session: the follow-up is in the topic the words were moved into.
      const moved = (await h.source.conversation("meadow")).find((m) => m.id === secret.id)!;
      await say("meadow", "Use that in the newsletter", parseThreadKey(moved.thread!.key)!);
      expect(seen(turns.at(-1)!)).toContain("4,180");
      await say("orchard", "What is next?");
      expect(seen(turns.at(-1)!)).not.toContain("4,180");
      expect(h.file("orchard")).not.toContain("4,180");
    } finally {
      server.close();
    }
  });
});
