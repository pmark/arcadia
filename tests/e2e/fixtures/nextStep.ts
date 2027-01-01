import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { notePass } from "../../../src/loop/selfStart.ts";
import { triagePath } from "../../../src/loop/triage.ts";

/** Six days after everything was first seen waiting. */
export const NEXT_AT = new Date("2026-12-28T17:00:00.000Z");
const SEEN = "2026-12-22T17:00:00.000Z";
const YESTERDAY = "2026-12-27T17:00:00.000Z";

const step = (code: string, project: string, kind: "you" | "agent", group: string, title: string, minutes?: number, more: object = {}) =>
  ({ code, project, kind, group, title, instructions: kind === "you" ? [{ text: `Do it: ${title}` }] : [], ...(minutes ? { minutes } : {}), ...more });

/** A made-up portfolio with one of each thing the next step screen sorts. Scratch records only. */
export function nextStepState(root: string, now = () => NEXT_AT) {
  const state = path.join(root, "loop");
  mkdirSync(state, { recursive: true });
  const api = new LoopApi(state, { ARCADIA_LOOP: "1", ARCADIA_PREPARED_STEPS: "1" }, now);
  api.setEnabled(true);
  notePass(state, now());
  const projects = [["garden", "Garden Planner"], ["tuner", "Pocket Tuner"], ["bakery", "Corner Bakery"]] as const;
  for (const [slug, title] of projects) api.registerProject({ slug, title, repoPath: root });
  api.importBoard({
    title: "Focus",
    projects: projects.map(([slug, title]) => ({ slug, title })),
    steps: [
      step("GP-1", "garden", "you", "Launch the planner", "Choose the home page copy", 15, { checked: [] }),
      step("GP-2", "garden", "agent", "Launch the planner", "Put the copy on the site"),
      step("GP-3", "garden", "you", "Launch the planner", "Approve the launch email", 5),
      step("GP-4", "garden", "agent", "Seed photos", "Crop the seed photos"),
      step("PT-1", "tuner", "you", "Store page", "Pick the store pictures", 10),
      step("PT-2", "tuner", "you", "Checks", "Play the tuner on a real phone", 5),
      step("PT-3", "tuner", "agent", "Deploys waiting", "Deploy 3 merged changes"),
      step("CB-1", "bakery", "you", "Decide", "Decide about the winter menu"),
      step("CB-2", "bakery", "you", "Domain", "Point the domain at the site", 5, { instructions: [{ text: "Save the setting" }] })
    ]
  });
  api.markBoardStep("CB-2", { checked: [0] });
  const seen: Record<string, string> = { "garden:GP-1": SEEN, "garden:GP-3": SEEN, "tuner:PT-1": SEEN, "tuner:PT-2": YESTERDAY };
  writeFileSync(triagePath(state), JSON.stringify({ schema: 1, updatedAt: NEXT_AT.toISOString(), entries: Object.entries(seen).map(([key, firstSeenAt]) => ({
    key: `step:${key}`, projects: [key.split(":")[0]], title: key, firstSeenAt, verdict: "tell-brief", level: 4, why: "", changedAt: firstSeenAt, earlier: [], reachedOperator: true, endedAt: null, ending: null
  })) }));
  return { api, state };
}
