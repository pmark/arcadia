/**
 * Rowan on more than one coding agent (coordinatorAgents.ts): when the chosen
 * agent is out of usage, signed out or refused, the next allowed one answers
 * with the conversation so far, the reply says so in one line, and no message
 * is lost or answered twice. Switches are tested in both directions.
 */
import { describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConversationHandoffs } from "../../../src/loop/sessionHandoffs.ts";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorTurnInput, type RuntimeEvent } from "./coordinator.ts";
import { switchLine, unavailableOf, type AgentRest, type CoordinatorAgent } from "./coordinatorAgents.ts";

const SLUG = "ppn";
/** No reset time in it, so it rests the agent an hour (limits.ts) whatever the host's time zone: 19:00Z, 11:00 AM Pacific. */
const CLAUDE_OUT = "You've hit your usage limit. Upgrade or wait for it to come back.";

type Step = (input: CoordinatorTurnInput) => RuntimeEvent[];
const answer = (text: string, session: string): Step => () => [{ kind: "session", id: session }, { kind: "delta", text }, { kind: "done", text }];
const fails = (message: string, unavailable?: "usage" | "signed-out" | "cannot-run"): Step => () => [{ kind: "error", message, ...(unavailable ? { unavailable } : {}) }];

/** A scripted agent: each turn takes the next step, or repeats the last. */
function agent(id: string, label: string, steps: Step[]) {
  const turns: CoordinatorTurnInput[] = [];
  const runtime = {
    async *turn(input: CoordinatorTurnInput) {
      turns.push(input);
      const step = steps[Math.min(turns.length - 1, steps.length - 1)];
      for (const ev of step(input)) yield ev;
    }
  };
  return { turns, agent: { id, label, runtime, sessionName: id } satisfies CoordinatorAgent };
}

function memoryRest(): AgentRest & { limits: Map<string, Date> } {
  const limits = new Map<string, Date>();
  return { limits, until: (id) => limits.get(id) ?? null, set: (id, until) => void limits.set(id, until) };
}

function setup(order: string[], agents: CoordinatorAgent[], clock: { now: Date }) {
  const written: ConversationMessage[] = [];
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const rest = memoryRest();
  const stateDir = mkdtempSync(join(tmpdir(), "rowan-agents-"));
  const chat = createCoordinatorChat({
    source,
    log: { append: (m) => (written.push(m), append(m)) },
    agents,
    order: () => order,
    rest,
    stateDir,
    now: () => clock.now
  });
  /** The messages written this test, the newest copy of each id. */
  const messages = () => [...new Map(written.map((m) => [m.id, m])).values()];
  return { chat, rest, messages, source, stateDir };
}

const textOf = (m: ConversationMessage) => m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");

describe("Rowan's agent fallback", () => {
  it("tells both agents about a reminder already saved inside a longer message", async () => {
    const claude = agent("claude", "Claude Code", [fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [answer("Two tasks are running.", "x-1")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], { now: new Date("2026-12-30T18:00:00Z") });
    const saved = "Review reminder saved for Friday.";
    const capture = vi.fn(() => saved);
    s.source.captureSchedule = capture;

    await s.chat.ask!(SLUG, "What's running now? Also remind me Friday at 3 pm to review the release notes.");

    expect(capture).toHaveBeenCalledTimes(1);
    expect(claude.turns[0].context.join("\n")).toContain(saved);
    expect(codex.turns[0].context.join("\n")).toContain(saved);
    expect(textOf(s.messages().at(-1)!)).toContain(`${saved}\n\nTwo tasks are running.`);
  });

  it("Claude Code out of usage: Codex answers with the conversation so far, says so in one line, and nothing is lost or doubled", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [answer("The fix is merged.", "c-1"), fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [answer("Two tasks are running.", "x-1")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);

    expect(await s.chat.ask!(SLUG, "Is the fix in?")).toEqual({ reply: "The fix is merged." });
    const second = await s.chat.ask!(SLUG, "What's running now?");
    expect(second).toEqual({ reply: `Two tasks are running.\n\n${switchLine("Codex", [{ label: "Claude Code", why: "usage", message: CLAUDE_OUT, until: s.rest.limits.get("claude")! }], clock.now, "America/Los_Angeles")}` });
    expect("reply" in second && second.reply.split("\n").at(-1)).toBe("Answered on Codex: Claude Code is out of usage until 11:00 AM.");

    // Codex starts fresh, with the conversation so far: the first question and Claude's answer, and the operator's words as the turn's text.
    const handed = codex.turns[0];
    expect(handed.resume).toBeUndefined();
    expect(handed.text).toBe("What's running now?");
    expect(handed.context.join("\n")).toContain("Operator: Is the fix in?");
    expect(handed.context.join("\n")).toContain("Coordinator (rowan): The fix is merged.");
    expect(handed.context.join("\n")).not.toContain("What's running now?");
    // Claude is set aside until its usage comes back, in the record workers read too.
    expect(s.rest.limits.get("claude")?.getTime()).toBeGreaterThan(clock.now.getTime());

    // One operator message and one reply per turn: none lost, none answered twice.
    const mine = s.messages().filter((m) => m.id.startsWith("coord-") && m.from.kind !== "system");
    expect(mine.map((m) => [m.from.kind, textOf(m).split("\n")[0]])).toEqual([
      ["operator", "Is the fix in?"],
      ["persona", "The fix is merged."],
      ["operator", "What's running now?"],
      ["persona", "Two tasks are running."]
    ]);
    expect(s.messages().filter((m) => m.from.kind === "system" && /couldn't answer/.test(textOf(m)))).toEqual([]);
    expect(claude.turns).toHaveLength(2);
    expect(codex.turns).toHaveLength(1);
  });

  it("while Claude Code is set aside, Codex answers straight away; once usage is back, Claude answers with what Codex said", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [fails(CLAUDE_OUT, "usage"), answer("Back on it.", "c-2"), fails("authentication_failed", "signed-out")]);
    const codex = agent("codex", "Codex", [answer("First answer.", "x-1"), answer("Second answer.", "x-1"), answer("Third answer.", "x-3")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);

    await s.chat.ask!(SLUG, "one");
    const two = await s.chat.ask!(SLUG, "two");
    // Not asked again while resting; the reply still says why Codex answered.
    expect(claude.turns).toHaveLength(1);
    expect(two).toEqual({ reply: "Second answer.\n\nAnswered on Codex: Claude Code is out of usage until 11:00 AM." });
    // Codex kept its own session between its two answers.
    expect(codex.turns[1].resume).toBe("x-1");

    clock.now = new Date("2026-12-31T05:00:00Z");
    const three = await s.chat.ask!(SLUG, "three");
    expect(three).toEqual({ reply: "Back on it." });
    // Claude's failed session was dropped, so it starts fresh and reads Codex's answers in the conversation.
    expect(claude.turns[1].resume).toBeUndefined();
    expect(claude.turns[1].context.join("\n")).toContain("Coordinator (rowan): Second answer.");
    // Codex's session was dropped once Claude answered: when it takes over again it starts fresh, with Claude's answer in view.
    expect(await s.chat.ask!(SLUG, "four")).toEqual({ reply: "Third answer.\n\nAnswered on Codex: Claude Code is signed out on this host." });
    expect(codex.turns[2].resume).toBeUndefined();
    expect(codex.turns[2].context.join("\n")).toContain("Coordinator (rowan): Back on it.");
    expect(codex.turns[2].context.join("\n")).toContain("Coordinator (rowan): Second answer.");
  });

  it("notes each time another session takes over the conversation, and nothing when the same one goes on", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [answer("One.", "c-1"), answer("Two.", "c-1"), fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [answer("Three.", "x-1"), fails("It broke."), answer("Five.", "x-2")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);
    await s.chat.ask!(SLUG, "1");
    await s.chat.ask!(SLUG, "2");
    expect(readConversationHandoffs(s.stateDir)).toEqual([]);
    for (const text of ["3", "4", "5"]) await s.chat.ask!(SLUG, text);
    expect(readConversationHandoffs(s.stateDir)).toEqual([
      { at: clock.now.toISOString(), project: SLUG, thread: "topic:general", from: { agent: "Claude Code", session: "c-1" }, to: { agent: "Codex", session: "x-1" }, why: "unavailable" },
      { at: clock.now.toISOString(), project: SLUG, thread: "topic:general", from: { agent: "Codex", session: "x-1" }, to: { agent: "Codex", session: "x-2" }, why: "failed" }
    ]);
  });

  it("notes no handoff when an agent back from its rest fails again and the one that held the conversation answers", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const out: Step = () => [{ kind: "session", id: `c-${claude.turns.length}` }, { kind: "error", message: CLAUDE_OUT, unavailable: "usage" }];
    const claude = agent("claude", "Claude Code", [answer("One.", "c-1"), out]);
    const codex = agent("codex", "Codex", [answer("Two.", "x-1")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);
    for (const text of ["1", "2", "3"]) {
      await s.chat.ask!(SLUG, text);
      clock.now = new Date(clock.now.getTime() + 3 * 3_600_000);
    }
    expect(claude.turns).toHaveLength(3);
    expect(readConversationHandoffs(s.stateDir).map((h) => [h.from.session, h.to.session])).toEqual([["c-1", "x-1"]]);
  });

  it("the other way: Codex chosen first and signed out, Claude Code answers and says so", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const codex = agent("codex", "Codex", [fails("Not logged in. Run codex login.", "signed-out"), answer("Codex again.", "x-2")]);
    const claude = agent("claude", "Claude Code", [answer("Claude here.", "c-1")]);
    const s = setup(["codex", "claude"], [claude.agent, codex.agent], clock);

    expect(await s.chat.ask!(SLUG, "Status?")).toEqual({ reply: "Claude here.\n\nAnswered on Claude Code: Codex is signed out on this host." });
    // Signed out sets nothing aside: the next turn asks Codex first, and it answers with Claude's reply in its context.
    expect(s.rest.limits.size).toBe(0);
    expect(await s.chat.ask!(SLUG, "And now?")).toEqual({ reply: "Codex again." });
    expect(codex.turns[1].resume).toBeUndefined();
    expect(codex.turns[1].context.join("\n")).toContain("Coordinator (rowan): Claude here.");
    expect(claude.turns).toHaveLength(1);
  });

  it("an agent refused for a guarantee it can't keep is passed over, and the reply says why", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const codex = agent("codex", "Codex", [fails("Rowan won't run on Codex here: Codex on this host runs only managed hooks (/etc/codex/requirements.toml), which leaves out Arcadia's guard.", "cannot-run")]);
    const claude = agent("claude", "Claude Code", [answer("Done.", "c-1")]);
    const s = setup(["codex", "claude"], [claude.agent, codex.agent], clock);
    expect(await s.chat.ask!(SLUG, "Go")).toEqual({ reply: "Done.\n\nAnswered on Claude Code: Codex was refused (Rowan won't run on Codex here: Codex on this host runs only managed hooks (/etc/codex/requirements.toml), which leaves out Arcadia's guard)." });
  });

  it("with only the refused agent allowed, Rowan doesn't answer and the note says why", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const codex = agent("codex", "Codex", [fails("Rowan won't run on Codex here: this Codex is too old.", "cannot-run")]);
    const claude = agent("claude", "Claude Code", [answer("never", "c-1")]);
    const s = setup(["codex"], [claude.agent, codex.agent], clock);
    expect(await s.chat.ask!(SLUG, "Go")).toEqual({ failed: "Rowan won't run on Codex here: this Codex is too old." });
    expect(claude.turns).toHaveLength(0);
    const notes = s.messages().filter((m) => m.from.kind === "system");
    expect(notes.map(textOf)).toEqual(["The coordinator couldn't answer: Rowan won't run on Codex here: this Codex is too old.. Try again."]);
  });

  it("never hands over a turn that already said or did something, so nothing is answered or done twice", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const spoke: Step = () => [{ kind: "delta", text: "Starting" }, { kind: "error", message: CLAUDE_OUT, unavailable: "usage" }];
    const acted: Step = () => [{ kind: "tool", name: "mcp__arcadia__start_task" }, { kind: "error", message: CLAUDE_OUT, unavailable: "usage" }];
    for (const step of [spoke, acted]) {
      const claude = agent("claude", "Claude Code", [step]);
      const codex = agent("codex", "Codex", [answer("second", "x-1")]);
      const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);
      const out = await s.chat.ask!(SLUG, "Fix the login page");
      expect(out).toEqual({ failed: CLAUDE_OUT });
      expect(codex.turns).toHaveLength(0);
      expect(s.messages().filter((m) => m.from.kind === "operator")).toHaveLength(1);
    }
  });

  it("when every allowed agent is out, one note names each, and the operator's message stays", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [fails("401 Unauthorized", "signed-out")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);
    const out = await s.chat.ask!(SLUG, "Anyone?");
    expect(out).toEqual({ failed: "no allowed coding agent could answer (Claude Code is out of usage until 11:00 AM; Codex is signed out on this host)" });
    expect(s.messages().filter((m) => m.from.kind === "operator").map(textOf)).toEqual(["Anyone?"]);
  });

  it("asks only the agents the operator allows", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [answer("not allowed", "x-1")]);
    const s = setup(["claude", "opencode"], [claude.agent, codex.agent], clock);
    expect(await s.chat.ask!(SLUG, "Hi")).toEqual({ failed: CLAUDE_OUT });
    expect(codex.turns).toHaveLength(0);
  });

  it("a report turn falls over the same way", async () => {
    const clock = { now: new Date("2026-12-30T18:00:00Z") };
    const claude = agent("claude", "Claude Code", [fails(CLAUDE_OUT, "usage")]);
    const codex = agent("codex", "Codex", [answer("The login fix finished.", "x-1")]);
    const s = setup(["claude", "codex"], [claude.agent, codex.agent], clock);
    expect(await s.chat.report(SLUG, { text: "Task ended", fallback: "A task ended." })).toBe("reported");
    const reply = s.messages().at(-1)!;
    expect(textOf(reply)).toBe("The login fix finished.\n\nAnswered on Codex: Claude Code is out of usage until 11:00 AM.");
  });
});

describe("reading why an agent can't answer", () => {
  it("knows usage limits and signed-out messages from both agents, and nothing else", () => {
    expect(unavailableOf("Claude AI usage limit reached|1767150000")).toBe("usage");
    expect(unavailableOf("You've hit your usage limit. Upgrade to Pro or try again at 3:45 PM.")).toBe("usage");
    expect(unavailableOf("rate_limit: 429")).toBe("usage");
    expect(unavailableOf("Invalid API key · Please run /login")).toBe("signed-out");
    expect(unavailableOf("Not logged in. Please run codex login")).toBe("signed-out");
    expect(unavailableOf("unexpected status 401 Unauthorized")).toBe("signed-out");
    expect(unavailableOf("stream disconnected before completion")).toBeNull();
    expect(unavailableOf("The model wrote a bad tool call")).toBeNull();
  });
});
