import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import { ROUTES } from "../src/contract/routes.ts";
import { createVisionSource } from "./vision.ts";

it("records the milestone answer as the operator's, whatever the request claims, and refuses a malformed one", async () => {
  const root = mkdtempSync(join(tmpdir(), "arcadia-milestone-answer-"));
  try {
    const api = new LoopApi(join(root, "state"));
    const source = createVisionSource(api) as OperatorSource;
    api.recordVision({ kind: "evidence", intention: "F10", stage: "in-use", ref: "Observed use", sourceRevision: "rev" }, { requestId: "seen-in-use", by: { surface: "claude" } });
    const send = (body: object) => (async () => ROUTES.answerMilestone.call(source, {}, new URLSearchParams(), body))();
    const good = { requestId: "answer-request", milestone: "M5", answer: "did-not-help", observations: ["seen-in-use"] };
    await expect(send({ ...good, answer: "maybe" })).rejects.toMatchObject({ code: "invalid" });
    await expect(send({ ...good, observations: "seen-in-use" })).rejects.toMatchObject({ code: "invalid" });
    await expect(send({ ...good, milestone: "M1" })).rejects.toMatchObject({ code: "invalid" });
    await send({ ...good, by: { surface: "codex" } });
    await expect(send(good)).resolves.toMatchObject({ replayed: true });
    expect(api.visionLedger.entries().at(-1)).toMatchObject({ kind: "answer", answer: "did-not-help", by: { surface: "operator" } });
    api.recordVision({ kind: "evidence", intention: "F10", stage: "in-use", ref: "Newer use", sourceRevision: "rev" }, { requestId: "seen-again", by: { surface: "claude" } });
    await expect(send({ ...good, requestId: "late-answer", answer: "helped" })).rejects.toMatchObject({ code: "conflict" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps independent statements and suggestion choices on restart and excludes revoked evidence", async () => {
  const root = mkdtempSync(join(tmpdir(), "arcadia-operator-vision-"));
  try {
    const state = join(root, "state");
    const api = new LoopApi(state);
    const source = createVisionSource(api) as OperatorSource;
    const query = new URLSearchParams();
    for (const slug of ["arcadia", "garden", "park"]) {
      const repoPath = join(root, slug);
      mkdirSync(join(repoPath, ".git"), { recursive: true });
      api.registerProject({ slug, title: slug, repoPath });
    }
    const projectWrite = (slug: string, text: string) => ROUTES.saveVision.call(source, {}, new URLSearchParams({ project: slug }), {
      baseRevision: 0, requestId: `${slug}-initial`, text, shareable: true, by: { surface: "codex" }
    });
    await expect(projectWrite("arcadia", "Focused work with momentum")).rejects.toMatchObject({ code: "invalid" });
    for (const slug of ["arcadia", "garden"]) api.drafts.setConsent(slug, "operator", "on", "cli");
    await projectWrite("arcadia", "Focused work with momentum");
    await projectWrite("garden", "Garden visits with momentum");
    await expect(projectWrite("garden", "Garden visits with momentum")).resolves.toMatchObject({ replayed: true });
    const write = (baseRevision: number, text: string) => ROUTES.saveVision.call(source, {}, query, { baseRevision, text, requestId: `portfolio-${baseRevision}-${text.length}` });
    await write(0, "Keep the work sustainable");
    await write(1, "Make space for calm and care");
    await expect(write(1, "Stale revision tries to replace current words")).rejects.toMatchObject({ code: "conflict" });
    const record = (requestId: string, entry: Parameters<LoopApi["recordVision"]>[0]) => api.recordVision(entry, { requestId, by: { surface: "operator" } });
    record("protected-flow", { kind: "aspiration", aspiration: "flow", text: "Protect flow" });
    record("garden-link", { kind: "link", project: "garden", aspiration: "flow", milestone: "Visit", evidence: "Private after revocation", stance: "advances" });
    record("arcadia-link", { kind: "link", project: "arcadia", aspiration: "flow", milestone: "M1", evidence: "Focus observation", stance: "advances" });
    const before = await ROUTES.vision.call(source, {}, query);
    const theme = before.synthesis.suggested.find((s) => s.kind === "theme" && s.citations.every((c) => c.milestone))!;
    expect(theme.citations.map((c) => [c.project, c.milestone])).toEqual([["garden", "Visit"], ["arcadia", "M1"]]);
    const choice = { requestId: "dismiss-theme", suggestion: theme.id, choice: "dismiss" };
    await ROUTES.reviewSuggestion.call(source, {}, query, choice);
    const resumed = createVisionSource(new LoopApi(state));
    expect((await resumed.vision!()).synthesis.suggested.find((s) => s.id === theme.id)?.status).toBe("dismissed");
    expect((await resumed.vision!()).declaration.current).toMatchObject({ revision: 2, text: "Make space for calm and care", source: "operator-app" });
    expect((await resumed.vision!("arcadia")).declaration.current?.text).toBe("Focused work with momentum");
    expect((await resumed.vision!("garden")).declaration.current?.text).toBe("Garden visits with momentum");
    api.drafts.setConsent("garden", "operator", "off", "cli");
    const restricted = await resumed.vision!();
    expect(restricted.milestones.map((m) => [m.project, m.milestone])).toEqual([["arcadia", "M1"]]);
    expect(restricted.portfolio.projects.map((p) => p.project)).toEqual(["arcadia"]);
    expect(JSON.stringify(restricted)).not.toMatch(/garden|park|Private after revocation|suppressed/);
    expect((await resumed.vision!("garden")).declaration.current?.text).toBe("Garden visits with momentum");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
