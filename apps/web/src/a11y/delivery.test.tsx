/**
 * Who each message goes to, and what happened to it, over the whole app in
 * jsdom (plan "One conversation with Rowan across Operator"):
 * - the room's composer names Rowan before sending, and says Rowan isn't
 *   running only once the host's own status lookup answers so; a message sent
 *   then reads "Saved only" with a link to the thread it sits in;
 * - a running worker's composer is a direct note (queued, from the host's
 *   answer), a stopped session's is Resume (started, with the new attempt
 *   linked), and a refused one is Blocked in the host's words;
 * - a double Enter sends once: no duplicate message, note or worker launch.
 * On a desk and on a phone, with axe on each view.
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import axe from "axe-core";
import { createRoot, type Root } from "react-dom/client";
import { OperatorError, type OperatorSource } from "../contract/operator.ts";
import { COORDINATOR_STATUS_PATH } from "../contract/coordinator.ts";

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");

// The host's coordinator status: held until a test answers it (the app asks once per page).
let answerStatus: (live: boolean) => void = () => {};
const status = new Promise<Response>((resolve) => {
  answerStatus = (live) => resolve(new Response(JSON.stringify({ live, persona: "rowan" }), { headers: { "content-type": "application/json" } }));
});
const noNetwork = globalThis.fetch;
globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => (String(url).endsWith(COORDINATOR_STATUS_PATH) ? status : noNetwork(url, init));

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
  localStorage.clear();
});

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(ok: () => boolean, what: () => string, ms = 20_000) {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out. ${what()}`);
    await wait(25);
  }
}

async function mount(source: OperatorSource, hash: string) {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root!.render(
      <SourceProvider source={source} pollMs={0} overHttp>
        <App labs />
      </SourceProvider>
    )
  );
  await wait(300);
}

async function axeClean() {
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Types into a field as a person would (React reads the native setter). */
async function type(field: HTMLTextAreaElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Enter twice in the same moment, before the page can redraw: the second must send nothing. */
async function enterTwice(field: HTMLTextAreaElement) {
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}
const describedBy = (field: Element) =>
  (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

/**
 * The fixtures, with the host's say storing only: the fixture source answers
 * every say itself, which a host without a coordinator never does. Counts each
 * write so a duplicate shows.
 */
function storingSource() {
  const source = createFixtureSource();
  const hidden = new Set<string>();
  const calls = { say: 0, resume: 0 };
  const say = source.say.bind(source);
  const conversation = source.conversation.bind(source);
  const resumeTask = source.resumeTask.bind(source);
  source.say = async (slug, text) => {
    calls.say += 1;
    const stored = await say(slug, text);
    const after = await conversation(slug);
    after.filter((m) => m.from.kind !== "operator" && m.at >= stored.at).forEach((m) => hidden.add(m.id));
    return stored;
  };
  source.conversation = async (slug, o) => (await conversation(slug, o)).filter((m) => !hidden.has(m.id));
  source.resumeTask = async (slug, taskId, message) => {
    calls.resume += 1;
    return resumeTask(slug, taskId, message);
  };
  return { source, calls };
}

const roomField = () => document.querySelector<HTMLTextAreaElement>('[data-composer="room"] textarea');
const roomTo = () => document.querySelector('[data-composer="room"] .ask-to');

describe("Rowan unavailable: only stored, said only from the host's answer", () => {
  it("names Rowan before the lookup answers, says Rowan is away once it does, and a message sent reads Saved only with its thread linked", async () => {
    const { source, calls } = storingSource();
    await mount(source, "#/p/ppn");
    await until(() => !!roomField() && !!roomTo(), () => "No room composer.");
    // Before the host answers, nothing is claimed about Rowan: only who it goes to.
    expect(roomTo()!.textContent).toBe("To Rowan · Private Practice Now.");
    expect(roomTo()!.getAttribute("data-reach")).toBe("unknown");

    await act(async () => answerStatus(false));
    await until(() => roomTo()?.getAttribute("data-reach") === "stored", () => `Still: ${roomTo()?.textContent}`);
    expect(roomTo()!.textContent).toBe("To Rowan · Private Practice Now. Rowan isn't running here, so this is saved for later, not answered now.");
    expect(describedBy(roomField()!), "the screen reader hears it with the field").toContain("Rowan isn't running here");

    const tasksBefore = (await source.project("ppn")).tasks.length;
    await type(roomField()!, "Check the intake copy");
    await enterTwice(roomField()!);
    await until(() => !!document.querySelector('[data-composer="room"] .ask-saved'), () => "No saved line.");
    expect(calls.say, "a double Enter stores one message").toBe(1);
    expect((await source.project("ppn")).tasks.length, "storing a message launches nothing").toBe(tasksBefore);

    const saved = document.querySelector('[data-composer="room"] .ask-saved')!;
    expect(saved.textContent).toBe("Saved only, in Private Practice Now. Rowan isn't running here, so nobody has read it yet. Open the message");
    expect(saved.querySelector("a")!.getAttribute("href"), "links the record: the thread it sits in").toBe("#/p/ppn/thread/topic%3Ageneral");
    expect(document.querySelector('[data-composer="room"] [role="status"]')!.textContent).toContain("Saved only, in Private Practice Now.");
    // The message's own receipt says the same, never Sent.
    await until(() => !!document.querySelector('[data-receipt="sent"]'), () => "No receipt under the message.");
    const receipt = [...document.querySelectorAll('[data-receipt="sent"]')].at(-1)!;
    expect(receipt.textContent).toBe("Saved only: Rowan isn't running here");
    await axeClean();
  }, 60_000);
});

for (const device of [
  { name: "on a desk", narrow: false },
  { name: "on a phone", narrow: true }
]) {
  describe(`a worker's composer ${device.name}`, () => {
    it("a running worker: a direct note, not Rowan; a double Enter queues one note and starts nothing", async () => {
      viewport.phone = device.narrow;
      const { source, calls } = storingSource();
      const task = (await source.project("ppn")).tasks.find((t) => t.status === "running" && t.attempts.some((a) => a.sessionId))!;
      const who = (await source.personas()).find((p) => p.id === task.persona)!.name;
      await mount(source, `#/p/ppn/task/${task.id}/session`);
      const field = () => document.querySelector<HTMLTextAreaElement>(`#resume-${task.id}`);
      await until(() => !!field(), () => "No note field.");
      const hint = document.getElementById(`resume-${task.id}-hint`)!;
      expect(hint.textContent).toBe(`To ${who} directly, not Rowan: a note ${who} reads after the current step. Nothing new starts.`);
      expect(hint.getAttribute("data-recipient")).toBe("worker");
      expect(field()!.getAttribute("aria-describedby")).toBe(hint.id);
      expect(document.querySelector<HTMLButtonElement>(`#resume-${task.id}`)!.form!.querySelector('button[type="submit"]')!.textContent).toBe("Send note");

      const attempts = task.attempts.length;
      await type(field()!, "Use pnpm.");
      await enterTwice(field()!);
      await until(() => !!document.querySelector('[data-delivery="queued"]'), () => "No queued line.");
      expect(calls.resume, "a double Enter sends one note").toBe(1);
      expect((await source.taskSession("ppn", task.id)).notes!.filter((n) => n.text === "Use pnpm.")).toHaveLength(1);
      expect((await source.project("ppn")).tasks.find((t) => t.id === task.id)!.attempts, "a note launches no worker").toHaveLength(attempts);
      expect(document.querySelector('[data-delivery="queued"]')!.textContent).toBe(`Queued for ${who}, who reads it after the current step. Your note is above the field, marked Queued until it's read.`);
      await until(() => !!document.querySelector('[data-note="queued"]'), () => "The note isn't drawn.");
      expect(document.querySelector('[data-note="queued"]')!.textContent).toContain("Queued");
      await axeClean();
    }, 60_000);

    it("a stopped session: Resume, not Rowan; a double Enter starts one attempt, linked", async () => {
      viewport.phone = device.narrow;
      const { source, calls } = storingSource();
      const task = (await source.project("ppn")).tasks.find((t) => t.status === "done" && t.attempts.some((a) => a.sessionId))!;
      const who = (await source.personas()).find((p) => p.id === task.persona)!.name;
      await mount(source, `#/p/ppn/task/${task.id}/session`);
      const field = () => document.querySelector<HTMLTextAreaElement>(`#resume-${task.id}`);
      await until(() => !!field(), () => "No resume field.");
      const hint = document.getElementById(`resume-${task.id}-hint`)!;
      expect(hint.textContent).toBe(`Resumes ${who}'s stopped session as a new attempt. Not a message to Rowan.`);
      expect(hint.getAttribute("data-recipient")).toBe("resume");

      const attempts = task.attempts.length;
      await type(field()!, "Add a test for the empty case.");
      await enterTwice(field()!);
      await until(() => !!document.querySelector('[data-delivery="started"]'), () => "No started line.");
      expect(calls.resume, "a double Enter resumes once").toBe(1);
      expect((await source.project("ppn")).tasks.find((t) => t.id === task.id)!.attempts, "one new attempt, not two").toHaveLength(attempts + 1);
      const started = document.querySelector('[data-delivery="started"]')!;
      expect(started.textContent).toBe(`Started attempt ${attempts + 1}: ${who} picked its session back up with your words. Open the task`);
      expect(started.querySelector("a")!.getAttribute("href")).toBe(`#/p/ppn/task/${task.id}`);
      // The page refetches: the worker is running now, and the line stays with its attempt.
      await until(() => document.getElementById(`resume-${task.id}-hint`)?.getAttribute("data-recipient") === "worker", () => "The composer didn't turn into a note.");
      expect(document.querySelector('[data-delivery="started"]')).not.toBeNull();
      await axeClean();
    }, 60_000);

    it("a refused resume is Blocked, in the host's words, and the words stay in the field", async () => {
      viewport.phone = device.narrow;
      const { source } = storingSource();
      const task = (await source.project("ppn")).tasks.find((t) => t.status === "done" && t.attempts.some((a) => a.sessionId))!;
      source.resumeTask = async () => {
        throw new OperatorError("conflict", "The loop is switched off.");
      };
      await mount(source, `#/p/ppn/task/${task.id}/session`);
      const field = () => document.querySelector<HTMLTextAreaElement>(`#resume-${task.id}`);
      await until(() => !!field(), () => "No resume field.");
      await type(field()!, "Keep going.");
      await enterTwice(field()!);
      await until(() => !!document.querySelector('[data-delivery="blocked"] [role="alert"]'), () => "No blocked alert.");
      expect(document.querySelector('[data-delivery="blocked"] [role="alert"] p')!.textContent).toBe("Blocked: The loop is switched off.");
      expect(document.querySelector('[data-delivery="started"], [data-delivery="queued"]'), "nothing is claimed sent").toBeNull();
      expect(field()!.value).toBe("Keep going.");
      await axeClean();
    }, 60_000);

    it("a note says delivered only once the host's notes say the worker read it, and missed when it ended first", async () => {
      viewport.phone = device.narrow;
      const { source } = storingSource();
      const task = (await source.project("ppn")).tasks.find((t) => t.status === "running" && t.attempts.some((a) => a.sessionId))!;
      const who = (await source.personas()).find((p) => p.id === task.persona)!.name;
      const taskSession = source.taskSession.bind(source);
      source.taskSession = async (slug, id) => ({
        ...(await taskSession(slug, id)),
        notes: [
          { id: "n1", text: "Use pnpm.", at: "2026-12-16T10:00:00.000Z", state: "delivered" },
          { id: "n2", text: "Skip the docs.", at: "2026-12-16T10:01:00.000Z", state: "missed" },
          { id: "n3", text: "Run the tests.", at: "2026-12-16T10:02:00.000Z", state: "queued" }
        ]
      });
      await mount(source, `#/p/ppn/task/${task.id}/session`);
      await until(() => !!document.querySelector('[data-note="queued"]'), () => "No notes drawn.");
      expect(document.querySelector('[data-note="delivered"]')!.textContent).toContain(`${who} has this`);
      expect(document.querySelector('[data-note="missed"]')!.textContent).toContain(`${who} ended before reading this`);
      expect(document.querySelector('[data-note="queued"]')!.textContent).toContain("Queued");
      expect(document.querySelector('[data-note="queued"]')!.textContent).not.toContain("has this");
      await axeClean();
    }, 60_000);

    it("a session the host won't resume says Blocked before anything is typed", async () => {
      viewport.phone = device.narrow;
      const { source } = storingSource();
      const task = (await source.project("ppn")).tasks.find((t) => t.status === "done" && t.attempts.some((a) => a.sessionId))!;
      const taskSession = source.taskSession.bind(source);
      source.taskSession = async (slug, id) => ({ ...(await taskSession(slug, id)), resumeRefusal: `"${task.title}" was withdrawn from its plan.` });
      await mount(source, `#/p/ppn/task/${task.id}/session`);
      await until(() => !!document.querySelector('[data-delivery="blocked"]'), () => "No blocked line.");
      expect(document.querySelector('[data-delivery="blocked"]')!.textContent).toBe(`Blocked: "${task.title}" was withdrawn from its plan.`);
      expect(document.querySelector(`#resume-${task.id}`), "no field to send from").toBeNull();
    }, 60_000);
  });
}
