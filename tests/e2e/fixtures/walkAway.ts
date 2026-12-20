import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { readBoard, writeBoard } from "../../../src/loop/board.ts";
import type { WorkerLauncher } from "../../../src/loop/types.ts";
import { reconstructTurns } from "../../../src/loop/workPriority.ts";
import { operatorAppHandler } from "../../../apps/web/server/host.ts";
import { createLoopSource } from "../../../apps/web/server/loopSource.ts";
import { OPERATOR_API_PREFIX } from "../../../apps/web/src/contract/operator.ts";
import { MIDI_INSTRUCTIONS } from "../../fixtures/midiChecklist.ts";

export const LISTEN = "Listen on the MIDI Opener device";
export const NEXT = "Check the release notes";
export const ALTERNATIVE = "Check the import documentation";
export const RECAP = "Earlier checklist review needs a follow-up";
export const AT = Date.parse("2026-12-19T12:00:00Z");
export const CLIP = {
  file: "fixture-c4.mid",
  preparer: "Deterministic walk-away fixture encoder",
  source: "Fixture note specification",
  inputs: { note: 60, velocity: 64, durationTicks: 96, ticksPerQuarter: 96 }
};
function prepareClip() {
  const { note, velocity, durationTicks, ticksPerQuarter } = CLIP.inputs;
  // One format-0 track. This fixture's delta is within the single-byte MIDI range.
  const events = Buffer.from([0, 0x90, note, velocity, durationTicks, 0x80, note, 0, 0, 0xff, 0x2f, 0]);
  const header = Buffer.alloc(22);
  header.write("MThd");
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 10);
  header.writeUInt16BE(ticksPerQuarter, 12);
  header.write("MTrk", 14);
  header.writeUInt32BE(events.length, 18);
  return Buffer.concat([header, events]);
}
const OPEN = `Open ${CLIP.file} in MIDI Opener`;
const ENTER = "Enter the source note and timing in the clip editor";
const RESULT = "Record the simulated result: the test note was heard";
const COMMON = [...MIDI_INSTRUCTIONS.slice(0, 2).map(({ text }) => text), OPEN];
export const SETUP = {
  old: [...COMMON.slice(0, 2), "Open the clip editor", ENTER, `Export the clip as ${CLIP.file}`, OPEN],
  prepared: COMMON
};
export const VERIFY = [MIDI_INSTRUCTIONS[2].text, RESULT];

export async function walkAwayHost(root: string, distDir: string, journey: keyof typeof SETUP) {
  mkdirSync(root);
  const state = join(root, "loop");
  let now = AT;
  const clock = () => new Date(now);
  const api = new LoopApi(state, {}, clock);
  const visitsFile = join(root, "visits.json");
  const midi = join(root, "midi");
  const imports = join(root, "imports");
  for (const [slug, title, repoPath] of [["midi", "MIDI Opener", midi], ["imports", "Import cleanup", imports]]) {
    mkdirSync(repoPath);
    api.registerProject({ slug, title, repoPath });
  }
  const preparedClips: string[] = [];
  if (journey === "prepared") {
    writeFileSync(join(root, CLIP.file), prepareClip(), { flag: "wx" });
    preparedClips.push(CLIP.file);
  }
  const listening = api.addPlan("midi", { title: "Verify MIDI Opener on a device", outcome: "A human reports what they heard" });
  const listeningTask = api.addTask("midi", {
    planId: listening.id, title: LISTEN, owner: "operator", acceptance: [RESULT],
    instructions: [...SETUP[journey], ...VERIFY].map((line) => MIDI_INSTRUCTIONS.find(({ text }) => text === line) ?? {
      text: line,
      ...(line === ENTER ? { materials: [CLIP.source, ...Object.entries(CLIP.inputs).map(([key, value]) => `${key} ${value}`)] } : {})
    })
  });
  api.addTask("midi", { planId: listening.id, title: "Use the listening result", acceptance: ["Use the recorded result"] });
  api.setPlanStatus("midi", listening.id, "approved");

  const importPath = join(imports, "import-plan.md");
  const items = [["NOTES", NEXT], ["DOCS", ALTERNATIVE]];
  writeFileSync(importPath, `---\n${JSON.stringify({ type: "plan", slug: "imports", title: "Review imported work", actions: items.map(([id, title]) => ({ id, title, acceptance_criteria: [title], status: "open" })) })}\n---\n`);
  const imported = api.importGovernedPlan("imports", importPath);
  api.setPlanStatus("imports", imported.plan.id, "approved");
  api.importBoard({
    title: "Focus", asOf: clock().toISOString(),
    projects: [{ slug: "midi", title: "MIDI Opener", goal: "Verify playback", stand: [] }, { slug: "imports", title: "Import cleanup", goal: "Review imports", stand: [] }],
    steps: items.map(([code, title], index) => ({ code, title, project: "imports", kind: "agent", group: "Now", minutes: index + 1, acceptance: [title] }))
  });
  // Both board routes point to the imported tasks, so the same work supplies the alternatives.
  const board = readBoard(state)!;
  const importedTasks = api.getProject("imports").tasks.filter(({ planId }) => planId === imported.plan.id);
  for (const step of board.steps) step.taskId = importedTasks.find(({ sourceId }) => sourceId === step.code)!.id;
  writeBoard(state, board);
  api.syncOperatorSteps();
  api.observeRequestWaits();
  const step = api.board().steps.find((row) => row.planTask === listeningTask.id)!;
  const attempts = () => api.store.listProjectSlugs().flatMap((slug) => api.getProject(slug).tasks.flatMap((task) => task.attempts));
  const turns = () => reconstructTurns(api.workSnapshot().projects.flatMap(({ served }) => served));
  const writes: { path: string; status: number }[] = [];
  let workerStarts = 0;
  const launcher: WorkerLauncher = {
    name: "walk-away counter",
    async start() {
      workerStarts++;
      throw new Error("The walk-away fixture cannot launch a worker");
    },
    async poll() { return null; }
  };
  const source = createLoopSource(api, {
    now: clock, visitsFile, conversationsDir: join(root, "conversations"), threadsFile: join(root, "threads.jsonl"),
    launch: (code, revision, key) => api.launchBoardStep(code, { launcher, provider: "claude", spendCheck: () => ({ ok: true }) }, revision, key)
  });
  const handle = operatorAppHandler({ source, distDir });
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.url?.startsWith(`${OPERATOR_API_PREFIX}/`)) {
      const path = req.url;
      res.on("finish", () => writes.push({ path, status: res.statusCode }));
    }
    handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Walk-away fixture has no HTTP port");
  return {
    api, source, step, listeningTask, imported, writes, attempts, turns, preparedClips,
    url: `http://127.0.0.1:${address.port}/`,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
    workerStarts: () => workerStarts,
    hasVisitMarks: () => existsSync(visitsFile),
    advanceWithRecap() {
      // An existing issue is observed again. A stuck row can arrive without a confirmed turn.
      now += 30 * 60_000;
      const history = api.addPlan("imports", { title: "Earlier fixture work", outcome: "Retain the earlier observation" });
      const row = api.addTask("imports", { planId: history.id, title: RECAP, acceptance: ["Follow-up recorded"] });
      api.store.updateProject("imports", (p) => { p.tasks.find((task) => task.id === row.id)!.status = "failed"; });
      now += 30 * 60_000;
    }
  };
}
