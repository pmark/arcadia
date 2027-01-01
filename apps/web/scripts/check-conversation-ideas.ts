/** Built Operator and real Loop records, with the coordinator and worker models stood in for. */
import { expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createCoordinatorChat, createEchoRuntime } from "../server/coordinator.ts";
import { ConversationStore, createLoopSource } from "../server/loopSource.ts";
import { threadsFile } from "../server/threads.ts";
import { COORDINATOR_STATUS_PATH, START_IDEA_PATH } from "../src/contract/coordinator.ts";
import { threadHref } from "../src/contract/names.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";
import { launchCheckBrowser, SAMPLE_ORIGIN } from "./check-browser.mjs";

const root = mkdtempSync(join(tmpdir(), "operator-ideas-"));
const browser = await launchCheckBrowser();
try {
  for (const [name, width, height] of [["phone", 390, 844], ["laptop", 1440, 900]] as const) {
    const dir = join(root, name);
    const api = new LoopApi(dir);
    const slug = "shop";
    api.registerProject({ slug, title: "Shop", repoPath: dir });
    const conversationsDir = join(dir, "conversations");
    const log = new ConversationStore(conversationsDir);
    const starts: string[] = [];
    const source = createLoopSource(api, {
      conversationsDir,
      threadsFile: threadsFile(join(dir, "operators")),
      start: (slug, input) => api.startConversationTask(slug, input, {
        provider: "claude",
        spendCheck: () => ({ ok: true }),
        launcher: { name: "test", start: async ({ task }) => { starts.push(task.id); return { id: "test" }; }, poll: async () => null }
      })
    });
    const chat = createCoordinatorChat({ source, log, runtime: createEchoRuntime({ delayMs: 0 }), actions: () => [] });
    const idea = "Maybe add a weekly export";
    await chat.ask!(slug, idea);
    expect(api.getProject(slug)).toMatchObject({ tasks: [], plans: [] });
    const thread = (await source.conversation(slug)).at(-1)?.about;
    if (!thread) throw new Error("The saved idea has no thread.");
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: name === "phone", isMobile: name === "phone", reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      await page.route(`${SAMPLE_ORIGIN}/**`, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
          return route.fulfill({ path: join(process.env.DIST ?? new URL("../dist/", import.meta.url).pathname, url.pathname === "/" ? "index.html" : url.pathname.slice(1)) });
        }
        const path = url.pathname.slice(OPERATOR_API_PREFIX.length);
        if (path === COORDINATOR_STATUS_PATH) return route.fulfill({ json: chat.status() });
        const idea = START_IDEA_PATH.exec(path);
        if (request.method() === "POST" && idea) {
          try {
            return await route.fulfill({ json: await chat.startIdea!(slug, decodeURIComponent(idea[2])) });
          } catch (error) {
            return route.fulfill({ status: 409, json: { message: String(error) } });
          }
        }
        const hit = matchRoute(request.method(), path);
        if (!hit) return route.fulfill({ status: 404, json: { message: "Not on this host" } });
        const json = await (ROUTES[hit.name] as { call: (self: object, ...args: unknown[]) => unknown }).call(source, hit.params, url.searchParams, request.postDataJSON());
        return route.fulfill({ json: json ?? null });
      });
      await page.goto(`${SAMPLE_ORIGIN}/${threadHref(slug, thread)}`);
      const messages = page.getByRole("list", { name: "Messages", exact: true });
      await expect(messages.getByText(idea, { exact: true })).toBeVisible();
      const start = messages.getByRole("button", { name: "Start", exact: true });
      await expect(start).toBeVisible();
      const box = await start.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      if (name === "phone") await start.tap();
      else { await start.focus(); await page.keyboard.press("Enter"); }
      const work = messages.getByRole("link", { name: "Open work" });
      await expect(work).toBeVisible();
      expect(starts).toHaveLength(1);
      expect(api.getProject(slug).tasks[0].ask).toBe(idea);
      await page.reload();
      await expect(work).toBeVisible();
      expect(starts).toHaveLength(1);
      console.log(`ok ${width}px saved idea, Start and reloaded work link`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
