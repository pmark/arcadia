/**
 * Declared visions (src/loop/visions.ts, `arcadia loop vision`): the
 * operator's portfolio vision and one per Project, created, read and revised
 * independently. Fixtures only: throwaway Projects in a temp folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { VisionRefusal, type VisionScope } from "../src/loop/visions.js";
import { registerLoopCommands } from "../src/commands/loop.js";

const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const AT = new Date("2026-12-17T18:00:00Z");
const operator = { surface: "operator" as const };
const trek: VisionScope = { kind: "project", slug: "number-trek" };
const clinic: VisionScope = { kind: "project", slug: "clinic" };
const empty: VisionScope = { kind: "project", slug: "empty" };
const portfolio: VisionScope = { kind: "portfolio" };

function setUp() {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-visions-"));
  temporary.push(root);
  const stateDir = path.join(root, "state");
  const api = new LoopApi(stateDir, {}, () => AT);
  for (const slug of ["number-trek", "clinic", "empty"]) {
    mkdirSync(path.join(root, slug, ".git"), { recursive: true });
    api.registerProject({ slug, title: slug, repoPath: path.join(root, slug) });
  }
  api.drafts.setConsent("number-trek", "operator", "on", "cli");
  api.drafts.setConsent("clinic", "operator", "on", "cli");
  const fileOf = (scope: VisionScope) => scope.kind === "portfolio" ? path.join(stateDir, "visions", "portfolio.json") : path.join(stateDir, "visions", "projects", `${scope.slug}.json`);
  const bytes = (scope: VisionScope) => existsSync(fileOf(scope)) ? readFileSync(fileOf(scope), "utf8") : null;
  return { root, stateDir, api, fileOf, bytes };
}

function refusal(fn: () => unknown): VisionRefusal {
  try { fn(); } catch (error) { if (error instanceof VisionRefusal) return error; throw error; }
  throw new Error("expected a refusal");
}

describe("declared visions", () => {
  it("seeds nothing: an empty Project and an undeclared portfolio read as not declared, and no file is written", () => {
    const { api, stateDir } = setUp();
    expect(api.visions.view(empty)).toMatchObject({ declared: false, revision: 0, current: null, revisions: [], consent: null });
    expect(api.visions.portfolio()).toMatchObject({ declared: false, current: null, revisions: [], contributions: [] });
    expect(existsSync(path.join(stateDir, "visions"))).toBe(false);
  });

  it("creates, reads and revises two Projects and the portfolio independently, with source, scope, author and revision", () => {
    const { api, bytes } = setUp();
    expect(api.visions.declare(trek, { requestId: "trek-vision-1", text: "Every child finds maths an adventure.", by: { surface: "operator", name: "Mark" }, source: "operator-app" })).toMatchObject({ outcome: "declared", revision: 1, writes: { vision: true, otherScopes: false, priorities: false } });
    api.visions.declare(clinic, { requestId: "clinic-vision-1", text: "Therapists spend their time with clients.", by: operator });
    api.visions.declare(portfolio, { requestId: "portfolio-vision-1", text: "Calm, sustainable work across everything I build.", by: operator, source: "msg:m_123" });

    const clinicBefore = bytes(clinic);
    const portfolioBefore = bytes(portfolio);
    expect(api.visions.revise(trek, { requestId: "trek-vision-2", baseRevision: 1, text: "Every child finds maths a joyful adventure.", by: operator })).toMatchObject({ outcome: "revised", revision: 2 });
    // Editing one never rewrites another.
    expect(bytes(clinic)).toBe(clinicBefore);
    expect(bytes(portfolio)).toBe(portfolioBefore);

    const view = api.visions.view(trek);
    expect(view.scope).toEqual(trek);
    expect(view.revisions.map((r) => [r.revision, r.text, r.by, r.source, r.baseRevision])).toEqual([
      [1, "Every child finds maths an adventure.", { surface: "operator", name: "Mark" }, "operator-app", 0],
      [2, "Every child finds maths a joyful adventure.", { surface: "operator" }, "cli", 1]
    ]);
    expect(api.visions.view(clinic).current?.text).toBe("Therapists spend their time with clients.");
    expect(api.visions.portfolio().current).toMatchObject({ text: "Calm, sustainable work across everything I build.", source: "msg:m_123" });
    expect(api.visions.view(empty).declared).toBe(false);
  });

  it("shows only explicitly shareable Project visions in the portfolio and refuses to cite any other", () => {
    const { api, bytes } = setUp();
    api.visions.declare(trek, { requestId: "trek-vision-1", text: "Maths as adventure.", by: operator, shareable: true });
    api.visions.declare(clinic, { requestId: "clinic-vision-1", text: "Private practice, private words.", by: operator });
    api.visions.declare(portfolio, { requestId: "portfolio-vision-1", text: "Calm work.", by: operator, cites: ["number-trek"] });

    const view = api.visions.portfolio();
    expect(view.contributions).toEqual([{ project: "number-trek", revision: 1, text: "Maths as adventure.", by: operator, at: AT.toISOString() }]);
    expect(view.current?.cites).toEqual(["number-trek@1"]);
    expect(JSON.stringify(view)).not.toContain("Private practice");

    const before = bytes(portfolio);
    const denied = refusal(() => api.visions.revise(portfolio, { requestId: "portfolio-vision-2", baseRevision: 1, by: operator, cites: ["number-trek", "clinic"] }));
    expect(denied.code).toBe("not-shareable");
    expect(bytes(portfolio)).toBe(before);

    // Withdrawing sharing takes the Project out of the portfolio view; its own vision is untouched.
    api.visions.revise(trek, { requestId: "trek-vision-2", baseRevision: 1, by: operator, shareable: false });
    expect(api.visions.portfolio().contributions).toEqual([]);
    expect(api.visions.view(trek).current?.text).toBe("Maths as adventure.");
  });

  it.each(["capture", "sharing"])("withdraws portfolio access and refuses new or inherited citations when %s is off", (control) => {
    const { api, bytes } = setUp();
    api.visions.declare(trek, { requestId: "trek-vision-1", text: "Maths as adventure.", by: operator, shareable: true });
    api.visions.declare(portfolio, { requestId: "portfolio-vision-1", text: "Calm work.", by: operator, cites: ["number-trek"] });
    const before = bytes(portfolio);
    if (control === "capture") api.drafts.setConsent("number-trek", "operator", "off", "cli");
    else api.visions.revise(trek, { requestId: "trek-vision-2", baseRevision: 1, by: operator, shareable: false });

    expect(api.visions.portfolio().contributions).toEqual([]);
    const edit = { requestId: "portfolio-vision-2", baseRevision: 1, text: "New words.", by: operator };
    expect(refusal(() => api.visions.revise(portfolio, { ...edit, cites: ["number-trek"] })).code).toBe("not-shareable");
    expect(refusal(() => api.visions.revise(portfolio, edit)).code).toBe("not-shareable");
    expect(bytes(portfolio)).toBe(before);
    api.visions.revise(portfolio, { ...edit, cites: [] });
    expect(api.visions.portfolio().revisions.map((r) => r.cites)).toEqual([["number-trek@1"], []]);
  });

  it("makes every denied save visible and leaves the prior state intact", () => {
    const { api, bytes } = setUp();
    api.visions.declare(trek, { requestId: "trek-vision-1", text: "Original words.", by: operator });
    const before = bytes(trek);
    const cases: Array<[string, () => unknown]> = [
      ["not-operator", () => api.visions.revise(trek, { requestId: "agent-try-1", baseRevision: 1, text: "An agent's idea of the vision.", by: { surface: "claude" } })],
      ["already-declared", () => api.visions.declare(trek, { requestId: "trek-vision-x", text: "Again.", by: operator })],
      ["stale", () => api.visions.revise(trek, { requestId: "trek-vision-x", baseRevision: 0 + 2, text: "From the future.", by: operator })],
      ["request-reused", () => api.visions.declare(trek, { requestId: "trek-vision-1", text: "Different words.", by: operator })],
      ["invalid", () => api.visions.revise(trek, { requestId: "trek-vision-x", baseRevision: 1, text: "   ", by: operator })]
    ];
    for (const [code, attempt] of cases) {
      expect(refusal(attempt).code).toBe(code);
      expect(bytes(trek)).toBe(before);
    }
    // An agent can't declare for an undeclared Project or the portfolio either, and nothing is written.
    expect(refusal(() => api.visions.declare(portfolio, { requestId: "agent-try-2", text: "Assumed commercial vision.", by: { surface: "codex" } })).code).toBe("not-operator");
    expect(bytes(portfolio)).toBeNull();
  });

  it("uses the Project's existing capture consent: not asked or off refuses and keeps nothing", () => {
    const { api, bytes } = setUp();
    expect(refusal(() => api.visions.declare(empty, { requestId: "empty-vision-1", text: "Words.", by: operator })).code).toBe("no-consent");
    expect(bytes(empty)).toBeNull();
    api.visions.declare(clinic, { requestId: "clinic-vision-1", text: "Kept before consent was withdrawn.", by: operator });
    api.drafts.setConsent("clinic", "operator", "off", "cli");
    const before = bytes(clinic);
    expect(refusal(() => api.visions.revise(clinic, { requestId: "clinic-vision-2", baseRevision: 1, text: "New words.", by: operator })).code).toBe("excluded");
    expect(bytes(clinic)).toBe(before);
    expect(api.visions.view(clinic)).toMatchObject({ consent: "off", current: { text: "Kept before consent was withdrawn." } });
  });

  it("preserves originals through concurrent edits, correction and restart", () => {
    const { api, stateDir } = setUp();
    api.visions.declare(trek, { requestId: "trek-vision-1", text: "Original words.", by: operator });
    // Two surfaces both read revision 1; the first write wins, the second is refused as stale and loses nothing.
    api.visions.revise(trek, { requestId: "trek-vision-2", baseRevision: 1, text: "Phone edit.", by: { surface: "operator", name: "phone" } });
    expect(refusal(() => api.visions.revise(trek, { requestId: "trek-vision-3", baseRevision: 1, text: "Desk edit.", by: { surface: "operator", name: "desk" } })).code).toBe("stale");
    // A correction is a new revision; what it corrects stays.
    expect(api.visions.revise(trek, { requestId: "trek-vision-4", baseRevision: 2, text: "Corrected words.", by: operator, corrects: 2 })).toMatchObject({ revision: 3 });
    // Replays answer the same receipt and add nothing.
    expect(api.visions.revise(trek, { requestId: "trek-vision-4", baseRevision: 2, text: "Corrected words.", by: operator, corrects: 2 })).toMatchObject({ replayed: true, revision: 3 });

    const restarted = new LoopApi(stateDir, {}, () => AT);
    const view = restarted.visions.view(trek);
    expect(view.revisions.map((r) => [r.revision, r.text, r.corrects ?? null])).toEqual([[1, "Original words.", null], [2, "Phone edit.", null], [3, "Corrected words.", 2]]);
    expect(view).toEqual(api.visions.view(trek));
  });

  describe("CLI", () => {
    async function cli(args: string[]): Promise<{ out: string; err: string; code: number }> {
      let out = "";
      let err = "";
      const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
      const ewrite = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true));
      process.exitCode = 0;
      try {
        const program = new Command().exitOverride();
        registerLoopCommands(program);
        await program.parseAsync(["node", "arcadia", "loop", ...args]);
        return { out, err, code: Number(process.exitCode ?? 0) };
      } finally {
        write.mockRestore();
        ewrite.mockRestore();
        process.exitCode = 0;
      }
    }

    async function asTerminal<T>(fn: () => Promise<T>): Promise<T> {
      const saved = [Object.getOwnPropertyDescriptor(process.stdin, "isTTY"), Object.getOwnPropertyDescriptor(process.stdout, "isTTY")] as const;
      Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
      Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
      try { return await fn(); } finally {
        for (const [stream, d] of [[process.stdin, saved[0]], [process.stdout, saved[1]]] as const) {
          if (d) Object.defineProperty(stream, "isTTY", d);
          else delete (stream as { isTTY?: boolean }).isTTY;
        }
      }
    }

    it("lets the operator's terminal declare and revise, refuses a coding agent, and shows the portfolio", async () => {
      const { stateDir, bytes } = setUp();
      const agent = await cli(["vision", "declare", "--project", "number-trek", "--request-id", "cli-vision-1", "--text", "Agent words.", "--state", stateDir]);
      expect(agent.code).toBe(1);
      expect(agent.err).toContain("operator's own terminal");
      expect(bytes(trek)).toBeNull();

      const declared = await asTerminal(() => cli(["vision", "declare", "--project", "number-trek", "--request-id", "cli-vision-1", "--text", "Maths as adventure.", "--shareable", "yes", "--state", stateDir, "--json"]));
      expect(JSON.parse(declared.out)).toMatchObject({ outcome: "declared", revision: 1 });
      const revised = await asTerminal(() => cli(["vision", "revise", "--project", "number-trek", "--request-id", "cli-vision-2", "--base", "1", "--text", "Maths as a joyful adventure.", "--state", stateDir, "--json"]));
      expect(JSON.parse(revised.out)).toMatchObject({ outcome: "revised", revision: 2 });

      const shown = await cli(["vision", "show", "--portfolio", "--state", stateDir, "--json"]);
      expect(JSON.parse(shown.out)).toMatchObject({ declared: false, contributions: [{ project: "number-trek", revision: 2, text: "Maths as a joyful adventure." }] });
      const project = await cli(["vision", "show", "--project", "number-trek", "--state", stateDir]);
      expect(project.out).toContain("number-trek vision: revision 2");
      expect(project.out).toContain("1 earlier revision(s) kept");
    });
  });
});
