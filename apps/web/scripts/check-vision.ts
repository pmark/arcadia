/** Operator Vision browser QA. Build arcadia-web, then run this file with node --import tsx. */
import { chromium, expect } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ARCADIA_VISION_SOURCES, LANDMARK_IDS, type VisionRecovery } from "../../../src/ask/visionRecovery.ts";
import { LoopApi } from "../../../src/loop/api.ts";
import { MILESTONE_MAP, type LedgerInput } from "../../../src/loop/visionTrace.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { createVisionSource } from "../server/vision.ts";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import { matchRoute, ROUTES } from "../src/contract/routes.ts";

const root = mkdtempSync(join(tmpdir(), "arcadia-vision-browser-"));
const state = join(root, "state");
const operator = { surface: "operator" } as const;
const at = "2026-12-17T12:00:00.000Z";
const source = { ...ARCADIA_VISION_SOURCES.flow, lessonId: ARCADIA_VISION_SOURCES.lessonId };
const readFrom = { ...source, createdAt: at, fingerprint: "fixture-revision" };
const recovery: VisionRecovery = {
  kind: "vision-recovery", project: "arcadia", readOnly: true, status: "complete", problems: [],
  vision: { lessonId: source.lessonId, text: "Protect the operator’s focus.", version: 1, scope: "project:arcadia", lastKnown: false, freshness: "current", versions: [] },
  framing: [], boardGuidance: [],
  sources: {
    flow: { role: "flow", requested: source, readFrom, criteriaCount: 18, status: "found", settlement: null, supersededBy: [] },
    board: { role: "board", requested: ARCADIA_VISION_SOURCES.board, readFrom, criteriaCount: 6, status: "found", settlement: null, supersededBy: [] }
  },
  landmarks: LANDMARK_IDS.map((id, n) => ({ id, title: id === "M5" ? "My work improves my circumstances" : `Promise ${id}`, demonstration: `Proof ${id}`, intentionIds: [...MILESTONE_MAP[id] ?? []], flowPromise: `Promise ${id}`, boardCriterionIndex: n })),
  intentions: Object.entries(MILESTONE_MAP).flatMap(([milestone, ids]) => ids.map((id, n) => ({
    id, name: `Intention ${id}`, milestone, motivation: `Promise ${milestone}`, recommendation: `Original ${id}`,
    original: `Original ${id}`, test: `Proof ${milestone}`, boardLandmark: milestone, source, criterionIndex: n
  })))
};

let api = new LoopApi(state);
const projects = ["arcadia", "garden", "standalone", "private"];
let sequence = 0;
const record = (input: LedgerInput) => api.recordVision(input, { by: operator, requestId: `test-vision-${sequence++}` });
const link = (project: string, aspiration: string, milestone: string, evidence: string) => record({
  kind: "link", project, aspiration, milestone, evidence, stance: "advances"
});
const proofCriterion = "Compare the board with the incoming agent brief.";
/** Adds or removes the Vision Board's settled M0.6 proof step, which lifts the M0 gate on M1–M5. */
const proveM0 = (on: boolean) => {
  const project = api.getProject("arcadia");
  project.plans = project.plans.filter((p) => p.id !== "board-plan");
  project.tasks = project.tasks.filter((t) => t.id !== "m0-proof");
  if (on) {
    project.plans.push({ id: "board-plan", moduleId: null, title: "Arcadia Vision Board · Nothing is lost", outcome: "Nothing is lost", status: "approved", proposalId: null, priority: 0, approvedAt: at, createdAt: at, updatedAt: at });
    project.tasks.push({ id: "m0-proof", planId: "board-plan", title: "M0.6 · Prove recovery", acceptance: [proofCriterion], status: "done", persona: "quinn", dependsOn: [], order: 0, openCardId: null, createdAt: at, updatedAt: at,
      attempts: [{ id: "m0-proof-attempt", workerId: null, persona: "quinn", startedAt: at, endedAt: at, outcome: "done", links: [], summary: null,
        report: { checks: [{ criterion: proofCriterion, met: "yes", evidence: "Compared all 14 intentions." }] } }] });
  }
  api.store.writeProject(project);
};
let unavailable = false;
let incomplete = false;
// The e2e spec builds into its own folder and names it here; by hand, build arcadia-web first.
const build = process.env.ARCADIA_VISION_DIST ? pathToFileURL(`${process.env.ARCADIA_VISION_DIST}/`) : new URL("../dist/", import.meta.url);
const base = "http://vision.arcadia.test";
function luminance(color: string): number {
  const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const browser = await chromium.launch().catch((error: unknown) => {
  rmSync(root, { recursive: true, force: true });
  throw error;
});
try {
  for (const slug of projects) {
    const repoPath = join(root, slug);
    mkdirSync(join(repoPath, ".git"), { recursive: true });
    api.registerProject({ slug, title: slug, repoPath });
    api.drafts.setConsent(slug, "operator", "on", "cli");
  }
  api.visions.declare({ kind: "project", slug: "standalone" }, { requestId: "standalone-vision", text: "Observe the weather", shareable: true, by: operator });
  const arcadia = api.getProject("arcadia");
  arcadia.plans.push({ id: "test-plan", moduleId: null, title: "Vision QA", outcome: "Prove the board", status: "approved", proposalId: null, priority: 0, approvedAt: at, createdAt: at, updatedAt: at });
  arcadia.tasks.push({ id: "blocked-focus", planId: "test-plan", title: "Deliver F01 F02 F05", acceptance: [], status: "needs-you", persona: "ellis", dependsOn: [], order: 0, attempts: [], openCardId: "decision-focus", createdAt: at, updatedAt: at });
  arcadia.tasks.push({ id: "verified-return", planId: "test-plan", title: "Deliver F07 F08 F12", acceptance: [], status: "done", persona: "ellis", dependsOn: [], order: 1, attempts: [], openCardId: null, createdAt: at, updatedAt: at, mergedAt: at });
  arcadia.tasks.push({ id: "used-recovery", planId: "test-plan", title: "Deliver F10 F11", acceptance: [], status: "done", persona: "ellis", dependsOn: [], order: 2, attempts: [], openCardId: null, createdAt: at, updatedAt: at, mergedAt: at });
  api.store.writeProject(arcadia);
  for (const intention of MILESTONE_MAP.M2) {
    for (const stage of ["reachable", "in-use"] as const) api.recordVision({ kind: "evidence", intention, stage, sourceRevision: readFrom.fingerprint, ref: "Observed fixture return" }, { by: { surface: "codex" }, requestId: `fixture-${intention}-${stage}` });
    record({ kind: "confirm", intention, observation: `fixture-${intention}-in-use` });
    record({ kind: "recognized", intention, sourceRevision: readFrom.fingerprint, ref: "Operator recognition" });
  }

  for (const width of [320, 1440]) {
    const isPhone = width === 320;
    const context = await browser.newContext({ viewport: { width, height: 840 }, hasTouch: isPhone, isMobile: isPhone, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.route(`${base}/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!url.pathname.startsWith(`${OPERATOR_API_PREFIX}/`)) {
        const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        return route.fulfill({ path: new URL(path, build).pathname });
      }
      const hit = matchRoute(request.method(), url.pathname.slice(OPERATOR_API_PREFIX.length));
      if (!hit) return route.fulfill({ status: 404, json: { message: "Fixture route unavailable" } });
      if (unavailable && hit.name === "vision") return route.abort();
      const source = {
        ...createLoopSource(api, { conversationsDir: join(root, "conversations") }),
        ...createVisionSource(api, () => incomplete ? { ...recovery, status: "incomplete" } : recovery)
      };
      try {
        const json: unknown = await ROUTES[hit.name].call(source, hit.params, url.searchParams, request.postDataJSON());
        return route.fulfill({ json });
      } catch (error) {
        return route.fulfill({ status: 400, json: { message: error instanceof Error ? error.message : String(error) } });
      }
    });
    await page.goto(`${base}/#/vision`);
    const main = page.getByRole("main");
    const landmarks = main.getByRole("navigation", { name: "Arcadia landmarks" });
    await expect(main.getByText("14/14 recovered")).toBeVisible();
    await expect(landmarks.getByRole("link", { name: /^M0 / })).toHaveAttribute("aria-current", "location");
    await expect(main.getByText("Pending", { exact: true })).toBeVisible();
    if (isPhone) {
      for (const phoneWidth of [320, 390]) {
        await page.setViewportSize({ width: phoneWidth, height: 840 });
        for (const scheme of ["light", "dark"]) {
          await page.evaluate((theme) => { document.documentElement.dataset.scheme = theme; }, scheme);
          const { background, colors } = await main.locator(".vision-page").evaluate((surface) => ({
            background: getComputedStyle(surface).backgroundColor,
            colors: [...surface.querySelectorAll("h1, h2, blockquote")].map((element) => getComputedStyle(element).color)
          }));
          expect(background).toMatch(/^rgb\(/);
          const panel = luminance(background);
          for (const color of colors) {
            const ink = luminance(color);
            expect((Math.max(panel, ink) + 0.05) / (Math.min(panel, ink) + 0.05)).toBeGreaterThanOrEqual(4.5);
          }
        }
        const name = landmarks.getByText("My work improves my circumstances", { exact: true });
        expect(await name.evaluate((element) => {
          const text = element.firstChild!;
          const word = "circumstances";
          const start = text.textContent!.indexOf(word);
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + word.length);
          return range.getClientRects().length;
        })).toBe(1);
        const recap = page.getByRole("complementary", { name: "Catch me up" });
        await expect(recap).toHaveCSS("position", "static");
        const { y: recapTop } = (await recap.boundingBox())!;
        const { y: navTop, height: navHeight } = (await landmarks.boundingBox())!;
        expect(recapTop).toBeGreaterThanOrEqual(navTop + navHeight);
      }
      await page.setViewportSize({ width, height: 840 });
      await page.evaluate(() => { delete document.documentElement.dataset.scheme; });
    }
    const routeBounds = (await landmarks.boundingBox())!;
    const proofBounds = (await main.getByRole("heading", { name: "M0 · Promise M0" }).boundingBox())!;
    if (isPhone) expect(proofBounds.y).toBeGreaterThanOrEqual(routeBounds.y + routeBounds.height);
    else expect(proofBounds.x).toBeGreaterThanOrEqual(routeBounds.x + routeBounds.width);
    for (const landmark of recovery.landmarks) {
      const stop = landmarks.getByRole("link", { name: `${landmark.id} ${landmark.title}` });
      const size = await stop.boundingBox();
      expect(size?.height).toBeGreaterThanOrEqual(44);
      expect(size?.width).toBeGreaterThanOrEqual(44);
      if (isPhone) await stop.tap();
      else await stop.press("Enter");
      await expect(stop).toHaveAttribute("aria-current", "location");
      await expect(main.getByRole("heading", { name: `${landmark.id} · ${landmark.title}` })).toBeVisible();
      if (landmark.id === "M2") {
        // M1–M5 wait on the M0.6 proof; with it, M2's verified intentions count as achieved.
        await expect(main.getByText("M2 waiting on M0", { exact: true })).toBeVisible();
        await expect(main.getByText("Achieved", { exact: true })).toHaveCount(0);
        proveM0(true);
        await page.reload();
        await expect(main.getByText("Achieved", { exact: true })).toBeVisible();
        await expect(main.getByText("M2 waiting on M0", { exact: true })).toHaveCount(0);
        proveM0(false);
        await page.reload();
        await expect(main.getByText("M2 waiting on M0", { exact: true })).toBeVisible();
      }
      if (landmark.id === "M5") {
        // Seen in use: the milestone's own page asks one optional question, by touch and by keyboard.
        const ask = main.getByRole("region", { name: "Did this help you?" });
        const press = async (name: string) => {
          const button = ask.getByRole("button", { name });
          expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          if (isPhone) await button.tap();
          else await button.press("Enter");
        };
        await expect(ask).toHaveCount(0);
        for (const intention of MILESTONE_MAP.M5) {
          for (const stage of ["reachable", "regression", "in-use"] as const) {
            api.recordVision({ kind: "evidence", intention, stage, sourceRevision: readFrom.fingerprint, ref: `Fixture ${stage} at ${width}` }, { by: { surface: "codex" }, requestId: `question-${width}-${intention}-${stage}` });
          }
        }
        proveM0(true);
        await page.reload();
        await expect(ask.getByText("Optional. Nothing waits on your answer.")).toBeVisible();
        await expect(ask.getByText(`Fixture in-use at ${width}`, { exact: false })).toHaveCount(2);
        expect(await page.locator(".vision-page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (process.env.ARCADIA_VISION_SHOTS) await ask.screenshot({ path: join(process.env.ARCADIA_VISION_SHOTS, `question-${width}.png`) });
        await press("Skip");
        await expect(ask.getByText("No answer recorded.")).toBeVisible();
        await expect(ask.getByRole("button", { name: "Yes, it helped" })).toHaveCount(0);
        await expect(main.getByText("Achieved", { exact: true })).toHaveCount(0);
        await expect(ask.getByRole("heading", { name: "Did this help you?" })).toBeFocused();
        await press("Change answer");
        await press("Keep my answer");
        await expect(ask.getByRole("button", { name: "Change answer" })).toBeFocused();
        await press("Change answer");
        await press("Yes, it helped");
        await expect(ask.getByText("You said it helped.")).toBeVisible();
        await expect(main.getByText("Achieved", { exact: true })).toBeVisible();
        // A mistaken yes can be taken back even after something newer is seen, one intention at a time.
        const [first, second] = MILESTONE_MAP.M5;
        const observe = (intention: string) => api.recordVision({ kind: "evidence", intention, stage: "in-use", sourceRevision: readFrom.fingerprint, ref: `Newer use at ${width}` }, { by: { surface: "codex" }, requestId: `newer-${width}-${intention}` });
        for (const intention of [first, second]) observe(intention);
        await page.reload();
        await press("Change answer");
        await press("No, it didn’t");
        await expect(ask.getByText("You said it didn’t help. Rowan will look into why.")).toBeVisible();
        await expect(main.getByText("Achieved", { exact: true })).toHaveCount(0);
        api.recordVision({ kind: "answer", milestone: "M5", answer: "helped", observations: [`newer-${width}-${first}`] }, { by: operator, requestId: `separate-${width}` });
        await page.reload();
        await expect(ask.getByRole("button", { name: "Change answer" })).toHaveCount(2);
        if (process.env.ARCADIA_VISION_SHOTS) await ask.screenshot({ path: join(process.env.ARCADIA_VISION_SHOTS, `answers-${width}.png`) });
        api.recordVision({ kind: "answer", milestone: "M5", answer: "helped", observations: [`newer-${width}-${second}`] }, { by: operator, requestId: `both-${width}` });
        await page.reload();
        await expect(main.getByText("Achieved", { exact: true })).toBeVisible();
        expect(api.listCards()).toEqual([]);
        proveM0(false);
        await page.reload();
        await expect(ask).toHaveCount(0);
      }
      for (const id of landmark.intentionIds) {
        const mark = main.getByRole("link", { name: new RegExp(`^${id} Intention`) });
        if (isPhone) await mark.tap();
        else await mark.press("Enter");
        await expect(main.getByRole("heading", { name: `${id} evidence` })).toBeFocused();
        const detail = main.getByRole("region", { name: `${id} · Intention ${id}` });
        for (const label of ["Source", "Time window", "Denominator", "Evidence freshness", "Owner", "Next step"]) await expect(detail.getByText(label, { exact: true })).toBeVisible();
        if (id === "F01") {
          await expect(detail.getByRole("link", { name: "Deliver F01 F02 F05" })).toHaveAttribute("href", "#/p/arcadia/task/blocked-focus");
          await expect(detail.getByRole("link", { name: "Decision decision-focus" })).toHaveAttribute("href", "#/p/arcadia/card/decision-focus");
          await detail.getByRole("link", { name: "Activity" }).click();
          await page.goBack();
          await expect(detail).toBeVisible();
        }
      }
    }
    expect(await page.locator(".vision-page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Reduced motion: the app-wide rule (styles/app.css) cuts every transition to 1ms, so nothing visibly moves.
    const transition = await landmarks.getByRole("link").first().evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(Math.max(...transition.split(",").map((d) => parseFloat(d) * (d.trim().endsWith("ms") ? 0.001 : 1)))).toBeLessThanOrEqual(0.001);
    incomplete = true;
    await page.reload();
    await expect(main.getByText("Recovery incomplete · 14 of 14 intentions retrieved")).toBeVisible();
    await expect(main.getByText("14/14 recovered")).toHaveCount(0);
    incomplete = false;
    await page.evaluate(() => dispatchEvent(new Event("offline")));
    await expect(main.getByText("Vision data is unknown", { exact: false })).toBeVisible();
    await expect(main.getByText("Evidence freshness", { exact: true })).toBeVisible();
    unavailable = true;
    await page.reload();
    await expect(main.getByText("Vision data is unknown", { exact: false })).toBeVisible();
    await expect(main.getByText("Original F11", { exact: true })).toHaveCount(0);
    unavailable = false;
    await main.getByRole("button", { name: "Check again" }).click();
    await expect(main.getByText("14/14 recovered")).toBeVisible();
    console.log(`${width}px: six landmarks and 14 details, ${isPhone ? "touch" : "keyboard"}, role names, reduced motion, Back and unknown after failed read`);

    if (!isPhone) {
      for (const [project, words] of [["arcadia", "Calm work in Arcadia"], ["garden", "Calm gardening"], ["private", "Private words only"]]) {
        await page.goto(`${base}/#/vision/project/${project}`);
        await main.getByRole("button", { name: "Declare vision" }).click();
        await main.getByRole("textbox", { name: "Project statement" }).fill(words);
        await main.getByRole("checkbox", { name: "Share with portfolio" }).check();
        await main.getByRole("button", { name: "Save vision" }).click();
        await expect(main.locator("blockquote").filter({ hasText: words })).toBeVisible();
      }
      record({ kind: "aspiration", aspiration: "flow", text: "Protect flow" });
      record({ kind: "aspiration", aspiration: "care", text: "Care for people" });
      link("arcadia", "flow", "M1", "One shared evidence record");
      link("arcadia", "care", "M1", "One shared evidence record");
      link("arcadia", "flow", "M1", "One shared evidence record");
      link("garden", "flow", "Seedlings", "Garden observation");
      link("private", "flow", "Private milestone", "Private evidence only");
      api.drafts.setConsent("private", "operator", "off", "cli");
      await page.goto(`${base}/#/vision`);
      await main.getByRole("button", { name: "Declare vision" }).click();
      const words = main.getByRole("textbox", { name: "Portfolio statement" });
      await words.fill("Make room for focused work");
      await main.getByRole("button", { name: "Save vision" }).click();
      await main.getByRole("button", { name: "Edit vision" }).click();
      await words.fill("Keep the portfolio sustainable");
      await main.getByRole("button", { name: "Save vision" }).click();
      await expect(main.locator("blockquote").filter({ hasText: "Keep the portfolio sustainable" })).toBeVisible();
      await expect(main.getByText("1 of 2 advancing · 0 of 2 straining · 1 of 2 blocked", { exact: false })).toBeVisible();
      await expect(main.getByText("0 of 1 advancing · 0 of 1 straining · 1 of 1 blocked", { exact: false })).toBeVisible();
      await expect(main.getByText("Private evidence only", { exact: false })).toHaveCount(0);
      await expect(main.getByText("Private words only", { exact: false })).toHaveCount(0);
      await expect(main.getByRole("link", { name: "private Vision" })).toHaveCount(0);
      await expect(main.getByRole("listitem").filter({ hasText: "standalone Vision" }).getByText("No mapped milestones")).toBeVisible();
      await main.getByRole("link", { name: /theme · .*each advance.*Protect flow/ }).click();
      const citations = main.getByRole("list", { name: "Suggestion citations" });
      await expect(citations.getByRole("link", { name: "arcadia · M1" })).toHaveCount(1);
      await citations.getByRole("link", { name: "arcadia · M1" }).click();
      await expect(main.getByRole("heading", { name: "M1 · Promise M1" })).toBeVisible();
      await page.goBack();
      await citations.getByRole("link", { name: "garden · Seedlings" }).click();
      await expect(main.getByText("Garden observation", { exact: false })).toBeVisible();
      await page.goBack();
      await main.getByRole("button", { name: "Dismiss suggestion" }).click();
      await expect(main.getByText("dismissed", { exact: true })).toBeVisible();
      api = new LoopApi(state);
      await page.reload();
      await expect(main.getByText("dismissed", { exact: true })).toBeVisible();
      expect(api.visions.portfolio().current?.text).toBe("Keep the portfolio sustainable");
      expect(api.visions.view({ kind: "project", slug: "arcadia" }).current?.text).toBe("Calm work in Arcadia");
      expect(api.visions.view({ kind: "project", slug: "garden" }).current?.text).toBe("Calm gardening");
      console.log("Vision writes and suggestion review survive a fresh LoopApi; shared, blocked, unmapped and revoked contributions covered");
    }
    await context.close();
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
