/**
 * An experiment's own page (task "Build the experiment page"), drawn over the
 * fixture Lab in jsdom: one test per acceptance criterion.
 * 1. #/lab/<name> shows its head, Open it and Share link, its tasks and pull
 *    requests with Preview, and Make it a project.
 * 2. The Lab's list links to it.
 * 3. Back returns to the Lab.
 */
import { viewport } from "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import { href, parse } from "../client/router.ts";
import { backTarget, placeName } from "../client/back.ts";
import { replyLines, statusLine } from "../views/ExperimentPage.tsx";
import type { LabExperiment } from "../contract/lab.ts";
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  viewport.phone = false;
  document.body.innerHTML = "";
});

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

async function open(hash: string, source: OperatorSource = createFixtureSource()) {
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(
      <SourceProvider source={source} pollMs={0}>
        <App />
      </SourceProvider>
    );
  });
  await settle();
}

async function go(hash: string) {
  window.location.hash = hash;
  await act(async () => void window.dispatchEvent(new HashChangeEvent("hashchange")));
  await settle();
}

async function press(el: Element) {
  await act(async () => void (el as HTMLElement).click());
  await settle();
}

const main = () => document.querySelector("main")!;
const link = (name: RegExp) => [...main().querySelectorAll("a")].find((a) => name.test(a.getAttribute("aria-label") ?? a.textContent ?? ""));
const button = (name: RegExp) => [...main().querySelectorAll("button")].find((b) => name.test(b.textContent ?? ""));

describe("an experiment has its own place, #/lab/<name> (criterion 1)", () => {
  it("routes #/lab/<name> there and back to the same address", () => {
    expect(parse("#/lab/tide-clock")).toEqual({ name: "lab", experiment: "tide-clock" });
    expect(href({ name: "lab", experiment: "tide-clock" })).toBe("#/lab/tide-clock");
    expect(parse("#/lab")).toEqual({ name: "lab" });
    expect(href({ name: "lab" })).toBe("#/lab");
  });

  it("shows the head, Open it and Share link in new tabs, its tasks, its pull requests with Preview, and Make it a project", async () => {
    await open("#/lab/hello");
    const h1 = main().querySelector("h1")!;
    expect(h1.textContent).toBe("Hello, Lab");
    expect(document.activeElement, "arriving, focus is on the experiment's name").toBe(h1);
    expect(main().textContent).toContain("A counter that remembers");
    expect(main().querySelector("[role='status']")?.textContent).toBe("Rowan's crew is changing it · 1 waiting to merge.");

    const openIt = link(/^Open it: Hello, Lab, opens in a new tab$/)!;
    expect(openIt.getAttribute("href")).toBe("/lab/hello/");
    expect(openIt.getAttribute("target")).toBe("_blank");
    expect(openIt.getAttribute("rel")).toBe("noopener");
    const share = link(/^Share link for Hello, Lab, opens in a new tab$/)!;
    expect(share.getAttribute("href")).toBe("https://lab.example.workers.dev/hello/");
    expect(share.getAttribute("target")).toBe("_blank");

    // Its task, linked to the task's sheet in the Lab's room.
    const tasks = main().querySelector("[aria-labelledby='x-tasks-head']")!;
    expect(tasks.querySelector("h2")?.textContent).toBe("Being worked on");
    expect(tasks.querySelector("svg")?.getAttribute("aria-label")).toBe("Working");
    expect(tasks.querySelector("a")?.getAttribute("href")).toBe("#/p/lab/task/lab-t2");
    expect(tasks.querySelector("a")?.textContent).toBe("Count by twos");

    // Only the pull requests that change it, each with the existing Preview.
    const pulls = main().querySelector("[aria-labelledby='x-pulls-head']")!;
    expect(pulls.textContent).toContain("#4 Count by twos");
    expect(pulls.textContent).not.toContain("Tide clock");
    await press(button(/^Preview$/)!);
    expect(link(/^Open Tide clock/)?.getAttribute("target")).toBe("_blank");

    // Make it a project, folded until pressed.
    const graduate = button(/^Make it a project…$/)!;
    expect(graduate.getAttribute("aria-expanded")).toBe("false");
    await press(graduate);
    expect(main().querySelector("form[aria-label='Make Hello, Lab a project']")).not.toBeNull();
  });

  it("shows a graduated experiment's project, and leaves out what it doesn't have", async () => {
    await open("#/lab/tide-clock");
    expect(main().querySelector("h1")?.textContent).toBe("Tide clock");
    expect(main().querySelector("[aria-labelledby='x-tasks-head']"), "no tasks, no section").toBeNull();
    expect(main().querySelector("[aria-labelledby='x-pulls-head']")?.textContent).toContain("#3 Build the Tide clock experiment");
    expect(main().textContent).toContain("Now a project: Tide Clock");
    expect(button(/^Make it a project…$/)).toBeUndefined();
  });

  it("says plainly when the Lab has no such experiment, with the way to the Lab", async () => {
    await open("#/lab/nothing-here");
    expect(main().textContent).toContain("No experiment called nothing-here in the Lab.");
    expect(link(/^Go to the Lab$/)?.getAttribute("href")).toBe("#/lab");
  });

  it("words its status line from its tasks and pull requests, and says when it isn't shared", () => {
    const x: LabExperiment = { name: "x", title: "X", about: "", href: "/lab/x/", share: null, graduated: null };
    expect(statusLine(x, [], [])).toBe("Nothing under way. Not shared yet: the Lab isn't deployed.");
    expect(statusLine({ ...x, share: "https://l/x/" }, [{ id: "a", title: "a", status: "needs-you" }, { id: "b", title: "b", status: "failed" }, { id: "c", title: "c", status: "ready" }], [])).toBe("1 task needs you · 1 stuck · 1 waiting to start.");
  });
});

describe("the Lab's list links to each experiment's page (criterion 2)", () => {
  it("each title opens its page in the app; Open it stays one tap away in a new tab", async () => {
    await open("#/lab");
    const page = [...main().querySelectorAll("a.lab-title")].find((a) => a.textContent?.startsWith("Hello, Lab"))!;
    expect(page.getAttribute("href")).toBe("#/lab/hello");
    expect(page.getAttribute("target")).toBeNull();
    expect(link(/^Open it: Hello, Lab, opens in a new tab$/)?.getAttribute("href")).toBe("/lab/hello/");
    await go(page.getAttribute("href")!);
    expect(main().querySelector("h1")?.textContent).toBe("Hello, Lab");
  });
});

describe("Back returns to the Lab (criterion 3)", () => {
  it("from the page opened from the Lab's list, Back goes to the Lab", async () => {
    await open("#/lab");
    await go("#/lab/hello");
    const back = document.querySelector("button[aria-label^='Back to']")!;
    expect(back.getAttribute("aria-label")).toBe("Back to Lab");
    await press(back);
    expect(window.location.hash).toBe("#/lab");
    expect(main().querySelector("h1")?.textContent).toContain("Lab");
  });

  it("opened straight from a link, Back still goes to the Lab, not the Portfolio", () => {
    expect(backTarget(["#/lab/hello"])).toEqual({ name: "lab" });
    expect(backTarget(["#/lab"])).toEqual({ name: "portfolio" });
    expect(placeName(parse("#/lab/hello"))).toBe("Lab experiment hello");
  });
});

function type(el: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const say = (id: string, from: ConversationMessage["from"], parts: ConversationMessage["parts"]): ConversationMessage => ({ id, project: "lab", at: "2026-12-16T10:00:00Z", from, parts });

describe("the page's message box tells Rowan what to change (task: Let you work from the page)", () => {
  it("sends your words as a task about this experiment; the task and its replies show on the page", async () => {
    // The Lab's room, with replies in the new task's thread (the fixture Lab's first task from the page is lab-t11).
    const base = createFixtureSource();
    const asked: { slug: string; about?: string }[] = [];
    const replies = [
      say("m1", { kind: "persona", persona: "rowan" }, [{ kind: "text", text: "On it: Ellis is making the counter count by fives." }]),
      say("m2", { kind: "persona", persona: "ellis" }, [{ kind: "text", text: "Done: it counts by fives." }, { kind: "link", url: "https://github.com/octocat/lab/pull/9" }])
    ];
    const source: OperatorSource = {
      ...base,
      conversation: async (slug, o) => {
        if (slug !== "lab") return base.conversation(slug, o);
        asked.push({ slug, about: o?.about });
        return o?.about === "task:lab-t11" ? replies : [];
      }
    };
    await open("#/lab/hello", source);
    const form = main().querySelector("form[aria-labelledby='x-ask-head']")!;
    expect(form.querySelector("h2")?.textContent).toBe("Tell Rowan what to change");
    const box = form.querySelector("textarea")!;
    expect(box.closest("label")?.textContent).toContain("Your words about Hello, Lab");
    const send = [...form.querySelectorAll("button")].find((b) => /^Send to Rowan$/.test(b.textContent ?? ""))!;
    expect(send.disabled, "nothing to send yet").toBe(true);

    type(box, "Count by fives instead\nand show the total.");
    expect(send.disabled).toBe(false);
    await press(send);

    expect(form.querySelector("[role='status']")?.textContent).toMatch(/Rowan's crew started on it \(task lab-t11/);
    expect(box.value, "the box is cleared for the next message").toBe("");
    const tasks = main().querySelector("[aria-labelledby='x-tasks-head']")!;
    const row = [...tasks.querySelectorAll("li.lab-row")].find((li) => li.textContent?.includes("Count by fives instead"))!;
    expect(row.querySelector("a.lab-title")?.getAttribute("href")).toBe("#/p/lab/task/lab-t11");
    // Its thread's replies, read from the Lab's room by the task's thread key.
    expect(asked).toContainEqual({ slug: "lab", about: "task:lab-t11" });
    const said = row.querySelector("ul[aria-label='Replies on Count by fives instead']")!;
    expect(said.textContent).toContain("Rowan: On it: Ellis is making the counter count by fives.");
    expect(said.textContent).toContain("Ellis: Done: it counts by fives.");
    expect(said.querySelector("a")?.getAttribute("href")).toBe("https://github.com/octocat/lab/pull/9");
    expect(said.querySelector("a")?.getAttribute("target")).toBe("_blank");
  });

  it("shows a task's newest replies, each with who said it, and leaves out empty ones", () => {
    const lines = replyLines([
      say("a", { kind: "operator" }, [{ kind: "text", text: "Faster" }]),
      say("b", { kind: "system" }, [{ kind: "card", cardId: "c1" }]),
      say("c", { kind: "system" }, [{ kind: "text", text: "Started." }]),
      say("d", { kind: "persona", persona: "ellis" }, [{ kind: "text", text: "Working." }]),
      say("e", { kind: "persona", persona: "ellis" }, [{ kind: "outputs", items: [{ id: "o", kind: "pr", title: "PR 9", by: "ellis", at: "", url: "https://github.com/o/l/pull/9" }] }])
    ]);
    expect(lines).toEqual([
      { id: "c", who: "Arcadia", text: "Started.", links: [] },
      { id: "d", who: "Ellis", text: "Working.", links: [] },
      { id: "e", who: "Ellis", text: "", links: ["https://github.com/o/l/pull/9"] }
    ]);
  });
});

describe("the idea board on an experiment's page", () => {
  const board = () => main().querySelector("[aria-labelledby='ideas-head']")!;
  async function typeIdea(words: string) {
    const area = board().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, words);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press([...board().querySelectorAll("button")].find((b) => b.textContent === "Add to the board")!);
  }

  it("keeps ideas without starting work, folds a long board, and builds only what is pressed", async () => {
    await open("#/lab/tide-clock");
    expect(board().querySelector("h2")?.textContent).toBe("Ideas");
    expect(board().textContent).toContain("Nothing gets built until you press Build it.");
    const iris = board().querySelector("select")!;
    expect(iris.closest("label")?.textContent).toContain("Iris");
    expect([...iris.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Off", "Advice", "Polish", "Yes, and…"]);

    for (const n of [1, 2, 3, 4, 5, 6, 7]) await typeIdea(`idea ${n}\nwith a second line`);
    const waiting = board().querySelector("[aria-labelledby='ideas-waiting']")!;
    expect(waiting.querySelector("h3")?.textContent).toBe("On the board (7)");
    // Newest five, one line each once there are many; the rest behind a count.
    expect([...waiting.querySelectorAll(".idea-words")].map((p) => p.textContent)).toEqual(["idea 7", "idea 6", "idea 5", "idea 4", "idea 3"]);
    expect(button(/^Show 2 more$/)).toBeTruthy();
    expect(main().querySelector("[aria-labelledby='x-tasks-head']")).toBeNull();

    await press(button(/^Make sense of these now$/)!);
    const ready = board().querySelector("[aria-labelledby='ideas-requests']")!;
    expect(ready.querySelector("h3")?.textContent).toBe("Ready to build (1)");
    expect(ready.textContent).toContain("From your ideas");
    expect(board().querySelector("[aria-labelledby='ideas-waiting']")).toBeNull();
    expect(board().querySelector("details.idea-done summary")?.textContent).toBe("7 ideas used");

    await press(button(/^Build it$/)!);
    expect(board().textContent).toContain("Rowan's crew started on it");
    expect(board().querySelector("details.idea-done summary")?.textContent).toBe("1 being built · 7 ideas used");
  });
});
