/** The built app, an isolated Loop store, and mock speech transcripts. No port or live worker. */
import { expect } from "@playwright/test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createCoordinatorChat, createEchoRuntime } from "../server/coordinator.ts";
import { ConversationStore, createLoopSource } from "../server/loopSource.ts";
import { createThreadRouter } from "../server/threadRoute.ts";
import { threadsFile } from "../server/threads.ts";
import { COORDINATOR_STATUS_PATH, coordinatorStreamPath } from "../src/contract/coordinator.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "operator-follow-up-"));
const browser = await launchCheckBrowser();
try {
  for (const width of [390, 1440]) {
    const dir = join(root, `${width}`);
    const api = new LoopApi(dir);
    const slug = "shop";
    api.registerProject({ slug, title: "Shop", repoPath: dir });
    const conversationsDir = join(dir, "conversations");
    const log = new ConversationStore(conversationsDir);
    const source = createLoopSource(api, { conversationsDir, threadsFile: threadsFile(join(dir, "operators")) });
    const billing = await source.addThread!(slug, { title: "Billing copy" });
    const clinic = await source.addThread!(slug, { title: "Clinic hours" });
    const { task } = api.addQuickTask(slug, "Add a Back button -- Returns to previous view");
    const old = { kind: "task", id: task.id } as const;
    log.append({ id: "old", project: slug, at: new Date(Date.now() - 60_000).toISOString(), from: { kind: "system" }, about: old, parts: [{ kind: "text", text: "Started “Add a Back button”" }] });
    log.append({ id: "said", project: slug, at: new Date(Date.now() - 2_000).toISOString(), from: { kind: "operator" }, about: billing.about, parts: [{ kind: "text", text: "Let's look at billing." }] });
    log.append({ id: "reply", project: slug, at: new Date(Date.now() - 1_000).toISOString(), from: { kind: "persona", persona: "rowan" }, about: billing.about, parts: [{ kind: "text", text: "Here's the billing copy." }] });
    const chat = createCoordinatorChat({ source, log, router: createThreadRouter({ source }), runtime: createEchoRuntime() });
    const mobile = width === 390;
    const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.addInitScript({ content: `
      localStorage.setItem("arcadia.readBack", "0");
      localStorage.setItem("arcadia.sounds", "0");
      window.SpeechRecognition = class {
        start() {
          window.addEventListener("check-transcript", (event) => {
            this.onresult?.({ results: [Object.assign([{ transcript: event.detail }], { isFinal: true })] });
            if (!this.continuous) this.onend?.();
          }, { once: true });
        }
        stop() { this.onend?.(); }
      };
    ` });
    await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
        return route.fulfill({ path: join(process.env.DIST ?? new URL("../dist/", import.meta.url).pathname, url.pathname === "/" ? "index.html" : url.pathname.slice(1)) });
      }
      const path = url.pathname.slice(OPERATOR_API_PREFIX.length);
      if (path === COORDINATOR_STATUS_PATH) return route.fulfill({ json: chat.status() });
      if (path === coordinatorStreamPath(slug)) {
        let body = "";
        const res = Object.assign(new EventEmitter(), { setHeader() {}, write(text: string) { body += text; return true; }, end() {} });
        await chat.stream(slug, request.postDataJSON(), {} as IncomingMessage, res as unknown as ServerResponse);
        return route.fulfill({ contentType: "text/event-stream", body });
      }
      const hit = matchRoute(request.method(), path);
      if (!hit) return route.fulfill({ status: 404, json: { message: "Not on this host" } });
      const json = await (ROUTES[hit.name] as { call: (self: object, ...args: unknown[]) => unknown }).call(source, hit.params, url.searchParams, request.postDataJSON());
      return route.fulfill({ json: json ?? null });
    });
    try {
      await page.goto(`${SAMPLE_ORIGIN}/?voice=1#/p/${slug}`);
      const pair = page.getByRole("region", { name: "Just said" });
      const latest = async () => (await source.conversation(slug)).filter((m) => m.from.kind === "operator").at(-1)?.thread?.key;
      const ask = page.getByRole("textbox", { name: /^Talk to/ });
      await ask.fill("make that simpler");
      await page.getByRole("button", { name: /^Send$/ }).click();
      await expect(pair.getByRole("link", { name: /in thread Billing copy/ }).first()).toBeVisible();
      await expect.poll(latest).toBe(billing.key);
      await pair.getByRole("button", { name: "Move to another thread" }).click();
      await pair.getByRole("menuitem", { name: "Move to Clinic hours" }).click();
      await expect(pair.getByRole("status")).toContainText("Moved to Clinic hours");
      await expect.poll(latest).toBe(clinic.key);
      if (process.env.SHOTS) await pair.screenshot({ path: join(process.env.SHOTS, `${width}-moved.png`) });

      const say = async (detail: string) => {
        await page.keyboard.press("Alt+v");
        await page.evaluate((words) => window.dispatchEvent(new CustomEvent("check-transcript", { detail: words })), detail);
      };
      await page.getByRole("button", { name: /Hold to speak, let go to send/ }).focus();
      await page.keyboard.down("Space");
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("check-transcript", { detail: "make it shorter" })));
      await page.keyboard.up("Space");
      await expect(pair).toContainText("make it shorter");
      await expect(pair.getByRole("link", { name: /in thread Clinic hours/ }).first()).toBeVisible();
      await expect.poll(latest).toBe(clinic.key);
      await say("move to Billing copy");
      await expect.poll(latest).toBe(billing.key);
      console.log(`ok ${width}px typed and speech-transcript follow-up and Move`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
