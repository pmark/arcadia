/**
 * Steps that arrive prepared: the whole journey in a phone-sized browser, against the real server.
 *
 * Each case starts its own Operator app (server/serve.ts) on a temporary state folder, with the switch
 * ARCADIA_PREPARED_STEPS on or off, and checks both the screen and the stored board. Every step, person and
 * message is invented and labelled SAMPLE: these are walks of a sample task, never observed results.
 * The share sheet and the clipboard are stand-ins, so this proves nothing about a real phone's own share sheet.
 *
 * Run from the repository root, after building arcadia-web:
 *   (cd apps/web && node scripts/build-tokens.mjs && npx vite build)
 *   node --import tsx apps/web/scripts/check-prepared-steps.ts [part of a case's name]
 *
 * All cases run even when one fails; the exit code is 1 if any did.
 * ARCADIA_PROOF_DIR=<folder> also saves pictures there. CHROME_PATH names a browser when Playwright has none of its own.
 */
import assert from "node:assert/strict";
import { chromium, devices, expect, type BrowserContextOptions, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import type { BoardFile, BoardStep } from "../../../src/loop/board.ts";
import { loopDigestNotifier, loopReturnPinger } from "../../../src/loop/notify.ts";
import { takeReturnPings } from "../../../src/loop/returns.ts";
import type { WorkerLauncher } from "../../../src/loop/types.ts";
import { serveOperatorApp } from "../server/serve.ts";

const DAY = 86_400_000;
const PROJECT = "sample-garden";
const PERSON = "Sample Person";
const BODY = "Hello, this is a SAMPLE message.\n\n1. Should the sign be blue?\n2. Is Tuesday fine?\n\nA short yes or no to each is plenty.";
const ASK = "SAMPLE Ask two things";
const PLAIN = "SAMPLE Water the beds";
const BOARD = {
  projects: [{ slug: PROJECT, title: "SAMPLE Garden", goal: "SAMPLE goal.", stand: [] }],
  steps: [
    {
      code: "SAM-1", project: PROJECT, group: "SAMPLE group", kind: "you", title: ASK, detail: "SAMPLE detail.", minutes: 2,
      instructions: [{ text: "Send both questions.", message: { to: PERSON, body: BODY } }, { text: "Write down the answers." }]
    }
  ]
};
const WITH_PLAIN = {
  ...BOARD,
  steps: [...BOARD.steps, { code: "SAM-2", project: PROJECT, group: "SAMPLE group", kind: "you", title: PLAIN, detail: "SAMPLE detail.", minutes: 5, instructions: [{ text: "Water them." }, { text: "Put the can away." }] }]
};
/** Everything a finished step must not ask for. */
const ASKS = ["Share", "Copy", "Yes, I sent it", "I already sent it", "Done, next part", "Done", "Later", "Not doing it", "Already done", "Mark done", "Write it for me", "Talk it through"];
const ALL_CLEAR = /nothing needs you|all calm|nothing more is needed|everything is moving|all clear|caught up/i;
const COULD_NOT_CHECK = /could(n't| not) (be )?(check|read|load|verif|refresh|reach)|can't be reached|can't reach|project is unavailable|Focus is unavailable/i;

type Share = "works" | "closed" | "refused" | "none";
type World = Awaited<ReturnType<typeof world>>;

const proof = process.env.ARCADIA_PROOF_DIR;
if (proof) mkdirSync(proof, { recursive: true });
const own = chromium.executablePath();
const browser = await chromium.launch(existsSync(own) ? {} : { executablePath: process.env.CHROME_PATH });

async function world({ prepared = true, board = BOARD }: { prepared?: boolean; board?: unknown } = {}) {
  const root = mkdtempSync(join(tmpdir(), "arcadia-prepared-steps-"));
  const cleanups: (() => Promise<unknown> | void)[] = [() => rmSync(root, { recursive: true, force: true })];
  const close = async () => {
    for (const clean of cleanups.splice(0).reverse()) await clean();
  };
  try {
    const state = join(root, "state");
    const repo = join(root, "sample");
    mkdirSync(join(repo, ".git"), { recursive: true });
    let ahead = 0;
    const now = () => new Date(Date.now() + ahead);
    const api = new LoopApi(state, {}, now);
    api.registerProject({ slug: PROJECT, title: "SAMPLE Garden", repoPath: repo });
    api.importBoard(board);
    const served = await serveOperatorApp({ api, stateDir: state, port: 0, log: () => {}, env: { ARCADIA_OPERATOR_APP: "1", ...(prepared ? { ARCADIA_PREPARED_STEPS: "1" } : {}) } });
    const stop = () =>
      new Promise<void>((resolve) => {
        served.server.close(() => resolve());
        served.server.closeAllConnections();
      });
    cleanups.push(stop);
    const file = join(state, "board.json");
    const stored = () => JSON.parse(readFileSync(file, "utf8")) as BoardFile;
    const step = (code = "SAM-1"): BoardStep => stored().steps.find((s) => s.code === code)!;
    const pages: Page[] = [];

    /** A phone. Taps and typed words are counted by the page itself, from the browser's own trusted events. */
    const phone = async (share: Share = "works", options: BrowserContextOptions = {}) => {
      const context = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "block", reducedMotion: "reduce", ...options });
      cleanups.push(() => context.close());
      // tsx names functions through a helper the page doesn't have.
      await context.addInitScript({ content: "globalThis.__name = (fn) => fn;" });
      await context.addInitScript((mode: string) => {
        const seen = { shared: [] as string[], copied: [] as string[], taps: 0, typed: 0 };
        Object.assign(window, { seen });
        const give = (name: string, value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });
        const fail = (name: string) => Promise.reject(Object.assign(new Error("SAMPLE refusal"), { name }));
        give("share", mode === "none" ? undefined : (data: { text: string }) => {
          if (mode === "closed") return fail("AbortError");
          if (mode === "refused") return fail("NotAllowedError");
          seen.shared.push(data.text);
          return Promise.resolve();
        });
        give("clipboard", { writeText: (text: string) => (seen.copied.push(text), Promise.resolve()) });
        document.addEventListener("click", (event) => event.isTrusted && seen.taps++, true);
        document.addEventListener("input", (event) => event.isTrusted && seen.typed++, true);
      }, share);
      const page = await context.newPage();
      page.setDefaultTimeout(6_000);
      await page.clock.install();
      if (ahead) await page.clock.setSystemTime(now());
      pages.push(page);
      return page;
    };
    return {
      state, file, api, stored, step, phone, stop, now, close, server: served.server,
      /** Opens a place from cold, the way a phone reopens the app. */
      open: async (page: Page, hash = "") => {
        await page.goto("about:blank");
        await page.goto(`${served.url}${hash}`);
      },
      /** Moves the host's clock and every phone's clock on. */
      later: async (ms: number) => {
        ahead += ms;
        for (const page of pages) await page.clock.setSystemTime(now());
      },
      pings: () => takeReturnPings(api.store, now(), "https://sample.invalid"),
      /** The host's own order of next steps, as the app reads it. */
      ranked: async () => ((await (await fetch(`${served.url}api/v1/work-priority`)).json()) as { ranked: { title: string; target: { id: string } }[] }).ranked,
      /** A board refresh, then the same board imported again: what brings steps back when their end was not kept. */
      refresh: async () => {
        await api.refreshBoard(() => Promise.reject(new Error("SAMPLE: no pull requests here")));
        api.importBoard(board);
        api.board();
      }
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const sheet = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string | RegExp) => sheet(page).getByRole("button", { name, exact: typeof name === "string" });
const tap = (page: Page, name: string | RegExp) => button(page, name).tap();
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: { shared: string[]; copied: string[]; taps: number; typed: number } }).seen);
/** The phone comes back to the front: the app reads the host again. */
const wake = (page: Page) => page.evaluate(() => dispatchEvent(new Event("online")));
const home = (page: Page) => page.getByRole("main");
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
async function picture(page: Page, name: string) {
  if (proof) await page.screenshot({ path: join(proof, `${name}.png`), fullPage: false });
}
async function offers(w: World, page: Page, title: string, offered: boolean) {
  for (const hash of ["#/zen", "#/focus"]) {
    await w.open(page, hash);
    if (hash === "#/zen") await expect(home(page).locator("h1"), `${title}, on the home screen`).toHaveText(offered ? /next step/ : /All calm/);
    else await expect(page.getByLabel("Do this next").getByRole("link", { name: title }), `${title}, as Focus's next step`).toHaveCount(offered ? 1 : 0);
  }
  assert.equal((await w.ranked()).some((item) => item.title === title), offered, `${title} in the host's order of next steps`);
}
async function putOff(w: World, page: Page, code = "SAM-1") {
  await w.open(page, `#/board/${code}`);
  await tap(page, "Later");
  await sheet(page).getByRole("radio", { name: "Tomorrow" }).tap();
  await tap(page, /^Put it off/);
  await expect(sheet(page)).toHaveCount(0);
}
const asksNothing = async (page: Page, when: string) => {
  const asked: string[] = [];
  for (const name of ASKS) if (await button(page, name).count()) asked.push(name);
  for (const el of await sheet(page).locator(".instruction-next").all()) asked.push(`primary button "${(await el.innerText()).split("\n")[0]}"`);
  assert.deepEqual([...new Set(asked)], [], `${when}, the step still asks the operator for something`);
};

const cases: [string, () => Promise<string>][] = [];
const check = (name: string, run: (use: (options?: Parameters<typeof world>[0]) => Promise<World>) => Promise<string>) =>
  cases.push([name, async () => {
    const made: World[] = [];
    try {
      return await run(async (options) => {
        const w = await world(options);
        made.push(w);
        return w;
      });
    } finally {
      for (const w of made) await w.close();
    }
  }]);

check("draft survives a prepared message revision", async (use) => {
  const w = await use();
  const page = await w.phone();
  const route = "#/board/SAM-1";
  const message = sheet(page).getByRole("textbox", { name: `Message to ${PERSON}` });
  const edit = "SAMPLE: Could you confirm Tuesday?";
  const revised = BODY.replace("Tuesday", "Wednesday");

  await w.open(page, route);
  await expect(message).toHaveValue(BODY);
  await message.fill(edit);
  await page.goto("about:blank");
  await w.later(DAY);
  w.api.reviseBoardStep("SAM-1", {
    why: "SAMPLE: The day changed.",
    by: "Rowan",
    instructions: [{ text: "Send both questions.", message: { to: PERSON, body: revised } }, BOARD.steps[0].instructions[1]]
  });

  await w.open(page, route);
  await expect(message).toHaveValue(edit);
  await sheet(page).getByText("See Arcadia’s prepared message", { exact: true }).tap();
  await expect(sheet(page).getByText(revised, { exact: true })).toBeVisible();
  await expect(message).toHaveValue(edit);
  return "the operator’s edit opens first and one tap shows the revision after a simulated day";
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  for (const input of ["touch", "keyboard"] as const) {
    check(`calm screen: ${viewport.width}x${viewport.height}, ${input}`, async (use) => {
      const link = "https://example.com/sample";
      const [first, second] = WITH_PLAIN.steps;
      const board = { ...WITH_PLAIN, steps: [{ ...first, instructions: [{ ...first.instructions[0], link }, first.instructions[1]] }, second] };
      const w = await use({ board });
      const page = await w.phone("works", { viewport, isMobile: viewport.width === 390 });
      const press = async (control: import("@playwright/test").Locator) => {
        await expect(control).toBeVisible();
        if (input === "touch") {
          await control.tap();
          return;
        }
        for (let i = 0; i < 80 && !(await control.evaluate((el) => el === document.activeElement)); i++) {
          await page.keyboard.press("Tab");
        }
        await expect(control).toBeFocused();
        await page.keyboard.press("Enter");
      };
      const main = home(page);
      const action = (name: string | RegExp) => main.getByRole("button", { name, exact: typeof name === "string" });
      const list = main.getByRole("region", { name: "Everything else Arcadia is holding" });
      await w.open(page, "?one=1");
      const address = page.url();
      await press(action("Open it"));
      const message = main.getByRole("textbox", { name: `Message to ${PERSON}` });
      await expect(message).toHaveValue(BODY);
      await expect(main.getByRole("link", { name: /Open example.com/ })).toHaveAttribute("href", link);
      await expect(main).toContainText("About 2 min");
      await press(main.getByText("Another way", { exact: true }));
      await expect(action("Talk it through")).toBeVisible();
      await press(action("Not now"));
      await press(main.getByRole("radio", { name: "Tomorrow" }));
      await press(action(/^Put it off:/));
      await expect(main).toContainText("Put off.");
      await expect(list.getByRole("button", { name: new RegExp(PLAIN) })).toBeVisible();
      await expect(list.getByRole("button", { name: new RegExp(ASK) })).toHaveCount(0);
      assert.ok(w.step().parked);
      await press(action("Undo"));
      await expect(message).toHaveValue(BODY);
      assert.equal(w.step().parked ?? null, null);

      await message.fill(`${BODY}\nSAMPLE draft edit.`);
      w.api.raiseCoordinatorCard(PROJECT, {
        question: "SAMPLE urgent question", body: "SAMPLE: answer later.", recommended: 0,
        options: [{ label: "Yes", consequence: "SAMPLE: go." }, { label: "No", consequence: "SAMPLE: stop." }]
      });
      w.api.observeRequestWaits();
      await wake(page);
      await expect(list.getByRole("button", { name: /SAMPLE urgent question/ })).toBeVisible();
      await expect(message).toBeFocused();
      await expect(message).toHaveValue(`${BODY}\nSAMPLE draft edit.`);
      await press(action("Share"));
      assert.deepEqual((await seen(page)).shared, [`${BODY}\nSAMPLE draft edit.`]);
      await press(action("Yes, I sent it"));
      await expect(main).toContainText(`Waiting for ${PERSON}`);
      await press(action(`${PERSON} replied`));
      await press(action(/^Done: tick part 2/));
      await press(action("Done"));
      await expect(main).toContainText("Done just now");
      assert.ok(w.step().doneAt);
      await expect(list.getByRole("button", { name: new RegExp(ASK) })).toHaveCount(0);
      await press(action("Undo"));
      await expect(action("Done")).toBeVisible();
      assert.equal(w.step().doneAt ?? null, null);
      await press(action("Done"));
      await press(action("Close"));
      await expect(main).toContainText("SAMPLE urgent question");
      assert.equal(page.url(), address);
      await expect(sheet(page)).toHaveCount(0);
      return "read, shared, waited, finished and postponed with Undo on the same page";
    });
  }
}

check("calm screen: live source switch off", async (use) => {
  const w = await use({ prepared: false });
  const page = await w.phone();
  await w.open(page, "?one=1&prepared=1");
  await expect(home(page).getByRole("link", { name: "Open it" })).toHaveAttribute("href", "#/board/SAM-1");
  await expect(home(page).getByRole("button", { name: "Open it" })).toHaveCount(0);
  await expect(home(page).getByRole("textbox", { name: `Message to ${PERSON}` })).toHaveCount(0);
  return "the host switch controls inline steps even with a fixture query flag";
});

check("1a act: read, share, sent, done for now", async (use) => {
  const w = await use();
  const page = await w.phone();
  await w.open(page);
  await expect(home(page).locator("h1")).toHaveText(/next step/);
  await home(page).getByRole("link", { name: "My next best step" }).tap();
  await home(page).getByRole("link", { name: "Do this now" }).tap();
  const field = sheet(page).getByLabel(`Message to ${PERSON}`);
  await expect(field).toHaveValue(BODY);
  assert.ok(await field.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), "the whole message shows without scrolling inside it");
  await picture(page, "1-open");
  const opened = (await seen(page)).taps;
  await tap(page, "Share");
  await expect(button(page, "Yes, I sent it")).toBeVisible();
  assert.deepEqual((await seen(page)).shared, [BODY]);
  assert.equal(w.step().parked ?? null, null, "sharing alone records nothing");
  await picture(page, "2-shared");
  await tap(page, "Yes, I sent it");
  await expect(sheet(page)).toContainText(new RegExp(`Waiting for ${PERSON}\\. Nothing more is needed from you on this until \\w+, \\w+ \\d+, when Arcadia brings it back\\.`));
  await picture(page, "3-waiting");
  const saved = w.step();
  assert.deepEqual(saved.parked?.waitingOn, { who: PERSON, part: 0 });
  assert.deepEqual(saved.checked, [0]);
  assert.equal(saved.parkedTimes ?? 0, 0, "waiting is not putting it off");
  await tap(page, "Done for now");
  await expect(sheet(page)).toHaveCount(0);
  const { taps, typed } = await seen(page);
  assert.ok(taps - opened < 4, `${taps - opened} taps inside the step; the old walk takes 4`);
  assert.equal(typed, 0, "words typed");
  await offers(w, page, ASK, false);
  await picture(page, "4-away");

  const on = Date.parse((saved.parked.wake as { on: string }).on);
  await w.later(on - w.now().getTime() - 60_000);
  await offers(w, page, ASK, false);
  await w.later(120_000);
  // The first look on the day is case 1c; here, only that it comes back.
  await w.open(page, "#/focus");
  await expect(page.getByLabel("Do this next").getByRole("link", { name: ASK })).toBeVisible();
  await offers(w, page, ASK, true);
  await w.open(page, "#/board/SAM-1");
  await expect(sheet(page)).toContainText(`Time to see if ${PERSON} replied.`);
  await expect(button(page, "No reply yet")).toBeVisible();
  await picture(page, "5-back");
  const back = w.step().cameBack;
  assert.equal(w.pings().length, 1, "one notice for the return");
  await w.refresh();
  await w.later(DAY / 2);
  assert.equal(w.step().cameBack?.at, back?.at, "it came back once");
  assert.equal(w.pings().length, 0, "and no second notice");
  return `${taps - opened} taps in the step (${taps} from the home screen), ${typed} words typed, returned once`;
});

check("1c the first look at the home screen on the day a step comes back", async (use) => {
  const w = await use();
  const on = new Date(w.now().getTime() + DAY).toISOString();
  w.api.markBoardStep("SAM-1", { tick: { index: 0, checked: true }, park: { wake: { kind: "date", on }, sentPart: 0 } });
  await w.later(DAY + 60_000);
  const page = await w.phone();
  await w.open(page);
  await expect(home(page).locator("h1")).not.toHaveText(/One moment/);
  await page.waitForTimeout(900);
  const text = (await home(page).innerText()).replace(/\s+/g, " ");
  assert.ok(!ALL_CLEAR.test(text), `the step is due, but the home screen says: ${text.slice(0, 120)}`);
  return "offers the step at once";
});

check("1b the old walk of the same SAMPLE task, switch off", async (use) => {
  const w = await use({ prepared: false });
  const page = await w.phone();
  await w.open(page);
  await home(page).getByRole("link", { name: "My next best step" }).tap();
  await home(page).getByRole("link", { name: "Do this now" }).tap();
  const opened = (await seen(page)).taps;
  await expect(sheet(page)).not.toContainText("Should the sign be blue?");
  await picture(page, "0-old-open");
  await tap(page, /^Done, next part/);
  await expect(sheet(page)).toContainText("Part 2 of 2");
  await tap(page, "I can't do this now");
  await sheet(page).getByRole("radio", { name: "Tomorrow" }).tap();
  await tap(page, /^Put it off/);
  await expect(sheet(page)).toHaveCount(0);
  const { taps } = await seen(page);
  assert.equal(taps - opened, 4, "the old walk's taps");
  assert.equal(w.step().parkedTimes, 1, "and the wait counted as putting it off");
  return `${taps - opened} taps in the step, ${words(BODY)} words left for the operator to write, counted as postponed`;
});

check("2 closing the share sheet, and copying", async (use) => {
  const w = await use();
  const before = readFileSync(w.file, "utf8");
  const closed = await w.phone("closed");
  await w.open(closed, "#/board/SAM-1");
  await expect(button(closed, "Share")).toBeVisible();
  const text = await sheet(closed).innerText();
  await tap(closed, "Share");
  await closed.waitForTimeout(400);
  assert.equal(await sheet(closed).innerText(), text, "nothing on the step changed");
  for (const mode of ["none", "refused"] as const) {
    const page = await w.phone(mode);
    await w.open(page, "#/board/SAM-1");
    await expect(button(page, "Copy")).toBeVisible();
    assert.equal(await button(page, "Share").count(), mode === "none" ? 0 : 1);
    await tap(page, mode === "none" ? "Copy" : "Share");
    await expect(sheet(page)).toContainText("Copied. Paste it into your message.");
    assert.deepEqual((await seen(page)).copied, [BODY]);
    await picture(page, `6-copied-${mode}`);
  }
  assert.equal(readFileSync(w.file, "utf8"), before, "the stored board is byte for byte the same");
  return "no question after closing; copied whole message; board untouched";
});

check("3 later once, then twice", async (use) => {
  const w = await use();
  const page = await w.phone();
  const offer = () => sheet(page).getByRole("region", { name: /^(Another way|Is this still needed\?)$/ });
  await putOff(w, page);
  await w.later(DAY + 60_000);
  await w.open(page, "#/board/SAM-1");
  await expect(button(page, "Later")).toBeVisible();
  await expect(offer()).toHaveCount(0);
  assert.equal(w.step().parkedTimes, 1);
  assert.deepEqual([w.pings().length, w.pings().length], [1, 0], "one notice for the first return");
  await putOff(w, page);
  await w.later(DAY + 60_000);
  await w.open(page, "#/board/SAM-1");
  await expect(offer()).toHaveCount(1);
  assert.equal(w.step().parkedTimes, 2);
  assert.deepEqual(await offer().getByRole("button").allInnerTexts(), ["Talk it through", "Later"], "one other way, beside Later");
  await picture(page, "7-another-way");
  assert.deepEqual([w.pings().length, w.pings().length], [1, 0], "one notice for the second return");
  return "0 offers after one, 1 after two; notices 1 and 1";
});

check("4 not doing it, and already done", async (use) => {
  const said: string[] = [];
  for (const [name, heading, shown] of [["Not doing it", "Not doing it", "Arcadia won't bring this up again."], ["Already done", "Done just now", "Nothing more is needed from you on this."]] as const) {
    const w = await use();
    const page = await w.phone();
    await w.open(page, "#/board/SAM-1");
    const before = w.step();
    const press = async () => {
      const taps = (await seen(page)).taps;
      await tap(page, name);
      await expect(sheet(page).getByRole("status").locator("strong")).toHaveText(heading);
      await expect(sheet(page)).toContainText(shown);
      assert.equal((await seen(page)).taps - taps, 1, `${name} is one tap`);
      const step = w.step();
      assert.ok(step.doneAt);
      if (name === "Not doing it") assert.deepEqual([step.doneBy, step.letGo?.why], ["let-go", "Not doing it."]);
      else assert.deepEqual([step.doneBy, step.letGo ?? null], ["operator", null]);
    };
    await press();
    await picture(page, `8-${name.toLowerCase().replaceAll(" ", "-")}`);
    await tap(page, "Undo");
    await expect(button(page, "Share")).toBeVisible();
    const undone = w.step();
    assert.deepEqual([undone.doneAt ?? null, undone.doneBy ?? null, undone.letGo ?? null], [null, null, null]);
    assert.deepEqual([undone.instructions, undone.checked ?? []], [before.instructions, before.checked ?? []]);
    await offers(w, page, ASK, true);
    await w.open(page, "#/board/SAM-1");
    await press();
    await w.refresh();
    await w.later(30 * DAY);
    await w.refresh();
    await offers(w, page, ASK, false);
    assert.equal(w.pings().length, 0);
    said.push(`${name}: 1 tap`);
  }
  return `${said.join(", ")}; Undo restores; not offered after two refreshes and 30 days`;
});

check("4b not doing a plan's step", async (use) => {
  const w = await use({ board: { projects: BOARD.projects, steps: [] } });
  const plan = w.api.addPlan(PROJECT, { title: "SAMPLE plan", outcome: "SAMPLE outcome" });
  const task = w.api.addTask(PROJECT, { planId: plan.id, title: ASK, acceptance: ["SAMPLE answers are in"], owner: "operator", instructions: BOARD.steps[0].instructions } as never);
  w.api.addTask(PROJECT, { planId: plan.id, title: "SAMPLE after it", acceptance: ["SAMPLE"], dependsOn: [task.id] });
  w.api.setPlanStatus(PROJECT, plan.id, "approved");
  w.api.board();
  const status = () => w.api.getProject(PROJECT).tasks.find((t) => t.id === task.id)!.status;
  const code = w.stored().steps[0].code;
  const page = await w.phone();
  await w.open(page, `#/board/${code}`);
  await tap(page, "Not doing it");
  await expect(sheet(page)).toContainText("Its plan carries on without it.");
  assert.equal(status(), "skipped");
  await tap(page, "Undo");
  await expect(button(page, "Share")).toBeVisible();
  assert.equal(status(), "ready");
  await tap(page, "Not doing it");
  await expect(button(page, "Undo")).toBeVisible();
  await w.refresh();
  assert.equal(w.stored().steps.length, 1, "a refresh adds no second copy");
  await offers(w, page, ASK, false);
  return "set aside in its plan, undone back to ready, no second copy";
});

check("5a finished by someone else while the step is open", async (use) => {
  const w = await use();
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await expect(button(page, "Share")).toBeVisible();
  w.api.markBoardStep("SAM-1", { done: true });
  await wake(page);
  await expect(button(page, "Share")).toHaveCount(0);
  await picture(page, "9-finished-while-open");
  await asksNothing(page, "Finished elsewhere while open");
  assert.equal(w.step().doneBy, "operator");
  await expect(sheet(page), "it says the step is finished").toContainText(/\b(done|finished)\b/i, { useInnerText: true });
  return "says it is finished, asks nothing";
});

check("5b finished by someone else, after 'Review this step again'", async (use) => {
  const w = await use();
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await expect(button(page, "Share")).toBeVisible();
  w.api.markBoardStep("SAM-1", { done: true });
  await wake(page);
  const review = button(page, "Review this step again");
  await expect(button(page, "Share")).toHaveCount(0);
  if (await review.count()) await review.tap();
  await expect(sheet(page)).toContainText(/\bdone\b/i, { useInnerText: true });
  await asksNothing(page, "Finished elsewhere, then reviewed");
  return "says done, asks nothing";
});

check("5c finished by someone else before the step is opened", async (use) => {
  const w = await use();
  w.api.markBoardStep("SAM-1", { done: true });
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await expect(sheet(page)).toContainText(/Done just now/, { useInnerText: true });
  await picture(page, "9-finished-before-open");
  await asksNothing(page, "Finished before it was opened");
  return "says done, asks nothing";
});

check("5d the tap that races someone else's finish", async (use) => {
  const w = await use();
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await tap(page, "Share");
  await expect(button(page, "Yes, I sent it")).toBeVisible();
  w.api.markBoardStep("SAM-1", { done: true });
  const finished = w.step();
  await tap(page, "Yes, I sent it");
  await expect(sheet(page)).toContainText(/This step changed|done/i);
  await expect(sheet(page)).not.toContainText("Waiting for");
  assert.deepEqual([w.step().doneAt, w.step().parked ?? null], [finished.doneAt, null], "the finish stands");
  return "refused in words, the finish stands";
});

for (const [beside, board] of [["", BOARD], [", with an ordinary step also open", WITH_PLAIN]] as const) check(`6 an urgent decision while a prepared step waits${beside}`, async (use) => {
  const w = await use({ board });
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await tap(page, "Share");
  await tap(page, "Yes, I sent it");
  await tap(page, "Done for now");
  const sent: string[] = [];
  w.api.store.updateConfig((config) => ({ ...config, appUrl: "https://sample.invalid", push: { ...config.push, ntfy: { ...config.push.ntfy, enabled: true, server: "https://ntfy.sample.invalid", topic: "sample-topic" } } }));
  const options = {
    stateDir: w.state, workspace: null, report: (problem: string) => assert.fail(problem),
    fetchImpl: ((_url: unknown, init?: RequestInit) => (sent.push(String(init?.body)), Promise.resolve(new Response("{}", { status: 200 })))) as typeof fetch
  };
  const config = w.api.store.readConfig();
  const launcher: WorkerLauncher = { name: "sample", start: () => assert.fail("nothing starts"), poll: () => Promise.resolve(null) };
  const poll = () => w.api.pollWorkers({ launcher, provider: "claude", notify: loopDigestNotifier(config, options), returnPing: loopReturnPinger(config, options) });
  await poll();
  assert.equal(sent.length, 0, "the wait itself sends nothing");
  const question = "SAMPLE: stop the order today";
  const { card } = w.api.raiseCoordinatorCard(PROJECT, {
    question, body: "SAMPLE: it ships tonight.", recommended: 0,
    options: [{ label: "Stop it", consequence: "SAMPLE: nothing ships." }, { label: "Let it go", consequence: "SAMPLE: it ships." }]
  });
  await poll();
  await poll();
  assert.equal(sent.length, 1, "one notification for the decision");
  assert.ok(sent[0].includes(question), sent[0]);
  // The host notes when a request first waits, on its own timer (server/serve.ts); the order uses it.
  w.api.observeRequestWaits();
  await w.open(page);
  await picture(page, beside ? "10-urgent-home-beside-step" : "10-urgent-home");
  await expect(home(page).locator("h1")).toHaveText(/One thing needs you/);
  await expect(home(page)).toContainText(question);
  assert.equal((await w.ranked())[0]?.target.id, card.id);
  await w.open(page, "#/focus");
  await expect(page.getByLabel("Do this next").getByRole("link", { name: question })).toBeVisible();
  assert.deepEqual(w.step().parked?.waitingOn, { who: PERSON, part: 0 }, "the wait goes on");
  return `first on the home screen and Focus; 1 notification: ${JSON.stringify(sent[0])}`;
});

/** What a screen may say when a record can't be read. "Project rotation is unavailable." is about turns, not a failed check. */
async function honest(page: Page, what: string, says = COULD_NOT_CHECK) {
  await expect(home(page)).toContainText(/\w{3}/);
  await page.waitForTimeout(900);
  const text = (await home(page).innerText()).replaceAll("Project rotation is unavailable.", "").replace(/\s+/g, " ");
  const clear = ALL_CLEAR.exec(text)?.[0];
  assert.ok(!clear, `${what}: gives an all clear, "${clear}", in: ${text.slice(0, 220)}`);
  assert.match(text, says, `${what}: doesn't say it could not check`);
}
for (const [name, where, damage] of [
  ["the board file", "board", (w: World) => w.file],
  ["the cards file", "cards", (w: World) => join(w.state, "cards.json")],
  ["a project record", "project", (w: World) => join(w.state, "projects", `${PROJECT}.json`)]
] as const)
  for (const [screen, hash] of [["home", ""], ["Focus", "#/focus"]] as const)
    check(`7 unreadable: ${name}, ${screen}`, async (use) => {
      const w = await use();
      const page = await w.phone();
      const file = damage(w);
      const good = existsSync(file) ? readFileSync(file, "utf8") : null;
      writeFileSync(file, "{ SAMPLE damage");
      await w.open(page, hash);
      await expect(home(page)).not.toContainText(/One moment|Reading/);
      await picture(page, `11-unreadable-${where}-${screen.toLowerCase()}`);
      await honest(page, `${name} on ${screen}`);
      assert.equal(readFileSync(file, "utf8"), "{ SAMPLE damage", "looking never overwrites the damaged file");
      if (good === null) rmSync(file);
      else writeFileSync(file, good);
      await w.open(page, hash);
      await expect(home(page)).toContainText(hash ? ASK : /next step/);
      return "says it could not check; recovers with the file";
    });

for (const how of ["is gone", "never replies"] as const)
  for (const calm of [false, true])
    check(`7 the server ${how}, home was ${calm ? "calm" : "offering a step"}`, async (use) => {
      const w = await use();
      if (calm) w.api.markBoardStep("SAM-1", { done: true });
      const page = await w.phone();
      await w.open(page);
      await expect(home(page).locator("h1")).toHaveText(calm ? /All calm/ : /next step/);
      if (how === "is gone") await w.stop();
      else {
        const answer = w.server.listeners("request") as RequestListener[];
        w.server.removeAllListeners("request");
        w.server.on("request", () => {});
        assert.ok(answer.length > 0);
      }
      // Two polls and the age limit on what the home screen read (client/network.ts).
      for (let i = 0; i < 4; i++) {
        await page.clock.fastForward(16_000);
        await page.waitForTimeout(150);
      }
      await picture(page, `12-server-${how.replaceAll(" ", "-")}-${calm ? "calm" : "step"}`);
      // A request still open hasn't failed: there, saying the page is saved and still checking is the truth.
      await honest(page, `the server ${how}`, how === "is gone" ? COULD_NOT_CHECK : /Saved status\. Refresh before acting on it\..*Checking for current work/);
      await expect(home(page).getByRole("link", { name: "My next best step" })).toHaveCount(0);
      return "says it can't be reached";
    });

check("8 switch off", async (use) => {
  const w = await use({ prepared: false });
  const page = await w.phone();
  await w.open(page, "#/board/SAM-1");
  await expect(button(page, /^Done, next part/)).toBeVisible();
  await expect(button(page, "I can't do this now")).toBeVisible();
  await expect(button(page, "Mark SAM-1 done")).toBeVisible();
  for (const name of ["Share", "Copy", "I already sent it", "Later", "Not doing it", "Already done", "Write it for me", "Talk it through"]) await expect(button(page, name), name).toHaveCount(0);
  await expect(sheet(page).getByRole("textbox", { name: /^Message to/ })).toHaveCount(0);
  for (let i = 0; i < 2; i++) {
    w.api.markBoardStep("SAM-1", { park: { wake: { kind: "date", on: new Date(w.now().getTime() + DAY).toISOString() } } });
    await w.later(DAY + 60_000);
    w.api.board();
  }
  assert.equal(w.step().parkedTimes, 2);
  await w.open(page, "#/board/SAM-1");
  await expect(button(page, "I can't do this now")).toBeVisible();
  await expect(sheet(page).getByRole("region", { name: /Another way|still needed/ })).toHaveCount(0);
  await tap(page, "Mark SAM-1 done");
  await expect(sheet(page)).toHaveCount(0);
  assert.equal(w.step().doneBy, "operator");
  return "old controls only, also after two postponements";
});

for (const [width, who] of [[320, PERSON], [390, "SAMPLE Garden Supplies support team"]] as const)
  check(`9 nothing runs off the sheet at ${width} px, message to "${who}"`, async (use) => {
    const [first] = BOARD.steps;
    const w = await use({ board: { ...BOARD, steps: [{ ...first, instructions: [{ text: "Send both questions.", message: { to: who, body: BODY } }, first.instructions[1]] }] } });
    const page = await w.phone("works", { viewport: { width, height: 664 } });
    const fits = async (when: string) => {
      const off = await sheet(page).getByRole("button").evaluateAll((all) => all.map((el) => ({ name: el.textContent || el.getAttribute("aria-label"), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.right > innerWidth || box.left < 0 || box.width < 43.5 || box.height < 43.5).map(({ name, box }) => `"${name}" ends at ${Math.round(box.right)} of ${innerWidth} px, ${Math.round(box.width)} by ${Math.round(box.height)}`));
      assert.deepEqual(off, [], when);
    };
    await w.open(page, "#/board/SAM-1");
    await expect(button(page, "Share")).toBeVisible();
    await fits("open");
    await tap(page, "Share");
    await expect(button(page, "Yes, I sent it")).toBeVisible();
    await fits("shared");
    await tap(page, "Yes, I sent it");
    await expect(button(page, "Done for now")).toBeVisible();
    await picture(page, `13-waiting-${width}`);
    await fits("waiting for a reply");
    return "every button inside the sheet and at least 44 px";
  });

const only = process.argv[2];
const started = Date.now();
let failed = 0;
try {
  for (const [name, run] of cases) {
    if (only && !name.includes(only)) continue;
    try {
      console.log(`pass  ${name}: ${await run()}`);
    } catch (error) {
      failed++;
      // eslint-disable-next-line no-control-regex
      console.log(`FAIL  ${name}: ${(error instanceof Error ? error.message : String(error)).replace(/\u001b\[\d+m/g, "").split("\n").filter(Boolean).slice(0, 6).join(" | ")}`);
    }
  }
} finally {
  await browser.close();
}
console.log(`${failed ? `${failed} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exitCode = failed ? 1 : 0;
