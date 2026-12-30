import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { readBoard, writeBoard } from "../../../src/loop/board.ts";
import { operatorAppHandler } from "../../../apps/web/server/host.ts";
import { createLoopSource } from "../../../apps/web/server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../../../apps/web/src/contract/operator.ts";

export const PHONE = "Check playback on the phone";
export const WORDING = "Choose the store listing wording";
export const RELEASE_TEST = "Run the release test";
export const IMPORT_RUNNING = "Import the device presets";
export const MILESTONE = "MIDI Opener 1.1 release";
/** The host's clock: the phone check became due two hours ago. */
export const AT = Date.parse("2026-12-19T12:00:00Z");
const HOUR = 3_600_000;

/**
 * The MIDI example on a loopback host with scratch records: an import worker
 * is running, the release test waits on a phone check due in seven hours, and
 * a store wording choice is due in three days. Both operator steps hold one
 * later step each, so the consequence time decides their order.
 */
export function sharedNextState(root: string) {
  mkdirSync(root);
  const state = join(root, "loop");
  let now = AT - 2 * HOUR;
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => new Date(now));
  api.setEnabled(true);
  for (const [slug, title] of [["midi", "MIDI Opener"], ["imports", "Import cleanup"]]) {
    mkdirSync(join(root, slug));
    api.registerProject({ slug, title, repoPath: join(root, slug) });
  }
  const release = api.addPlan("midi", { title: MILESTONE, outcome: "Ship 1.1 once a phone has played it" });
  const phone = api.addTask("midi", { planId: release.id, title: PHONE, owner: "operator", acceptance: ["Playback heard on the phone"],
    instructions: [{ text: "Play the test clip on the phone" }, { text: "Record what you heard" }] });
  api.addTask("midi", { planId: release.id, title: RELEASE_TEST, acceptance: ["Release test passes"], dependsOn: [phone.id] });
  api.setPlanStatus("midi", release.id, "approved");
  const listing = api.addPlan("midi", { title: "Store listing", outcome: "The listing reads well" });
  const wording = api.addTask("midi", { planId: listing.id, title: WORDING, owner: "operator", acceptance: ["Wording chosen"],
    instructions: [{ text: "Pick the listing line" }] });
  api.addTask("midi", { planId: listing.id, title: "Publish the listing", acceptance: ["Listing live"], dependsOn: [wording.id] });
  api.setPlanStatus("midi", listing.id, "approved");

  // Imports are active: one import worker is running with a recorded handle.
  const importPath = join(root, "imports", "import-plan.md");
  writeFileSync(importPath, `---\n${JSON.stringify({ type: "plan", slug: "imports", title: "Import device presets", actions: [
    { id: "PRESETS", title: IMPORT_RUNNING, acceptance_criteria: ["Presets imported"], status: "open" }
  ] })}\n---\n`);
  const imported = api.importGovernedPlan("imports", importPath);
  api.setPlanStatus("imports", imported.plan.id, "approved");
  api.store.updateProject("imports", (p) => {
    const task = p.tasks.find(({ planId }) => planId === imported.plan.id)!;
    task.status = "running";
    task.attempts.push({ id: "att_import", persona: "ellis", workerId: "wrk_import", startedAt: new Date(now).toISOString(), endedAt: null, outcome: null, summary: null, links: [] });
  });

  api.syncOperatorSteps();
  const board = readBoard(state)!;
  const stepFor = (taskId: string) => board.steps.find((step) => step.planTask === taskId)!;
  Object.assign(stepFor(phone.id), { minutes: 10, consequenceAt: new Date(AT + 7 * HOUR).toISOString() });
  Object.assign(stepFor(wording.id), { minutes: 5, consequenceAt: new Date(AT + 72 * HOUR).toISOString() });
  writeBoard(state, board);
  api.observeRequestWaits();
  now = AT;

  const source = createLoopSource(api, { now: () => new Date(now), conversationsDir: join(root, "conversations") });
  return { api, source, phoneCode: stepFor(phone.id).code, wordingCode: stepFor(wording.id).code, wordingTask: wording.id };
}

/** The same records served on a loopback port. */
export async function sharedNextHost(root: string, distDir: string) {
  const { api, source, phoneCode, wordingCode, wordingTask } = sharedNextState(root);
  const handle = operatorAppHandler({ source, distDir });
  const writes: string[] = [];
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.url?.startsWith(`${OPERATOR_API_PREFIX}/`)) writes.push(req.url);
    handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Shared-next fixture has no HTTP port");
  return {
    api, writes,
    phoneCode, wordingCode, wordingTask,
    url: `http://127.0.0.1:${address.port}/`,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    })
  };
}
