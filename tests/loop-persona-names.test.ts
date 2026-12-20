import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { coordinatorName, personaName, setPersonaNameSource } from "../src/loop/personas.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
  setPersonaNameSource(() => ({}));
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-names-"));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `w${this.started.length}` };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
}

function setup() {
  const stateDir = tempDir();
  const api = new LoopApi(stateDir, {}, () => new Date("2026-12-20T09:00:00Z"));
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir() });
  api.registerProject({ slug: "garden", title: "Garden Club", repoPath: tempDir() });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  return { api, stateDir, launcher, deps };
}

const ASK = { title: "Fix the confirmation email", acceptance: ["The email shows the practice's name"], persona: "ellis" as const, ask: "Fix it." };

describe("agent display names (Settings › Agent names)", () => {
  it("renames Rowan to Relay in one setting: the id stays rowan and stored records are untouched", async () => {
    const { api, stateDir, launcher, deps } = setup();
    const { task } = await api.startConversationTask("ppn", ASK, deps);
    const projectFile = path.join(stateDir, "projects", "ppn.json");
    const before = readFileSync(projectFile, "utf8");
    expect(launcher.started[0].brief).toContain('You are Ellis, the Engineer, working for Rowan on project "Private Practice Now".');

    const settings = api.updatePortfolioSettings({ personaNames: { rowan: "Relay" } });
    expect(settings.personaNames.find((row) => row.id === "rowan")).toEqual({ id: "rowan", role: "Coordinator", defaultName: "Rowan", name: "Relay" });
    expect(api.personas().find((p) => p.id === "rowan")).toMatchObject({ id: "rowan", name: "Relay", defaultName: "Rowan", role: "Coordinator" });
    expect(coordinatorName()).toBe("Relay");
    expect(personaName("ellis")).toBe("Ellis");
    // One setting, beside the others; nothing stored elsewhere changes.
    const config = JSON.parse(readFileSync(path.join(stateDir, "config.json"), "utf8"));
    expect(config.personaNames).toEqual({ rowan: "Relay" });
    expect(readFileSync(projectFile, "utf8")).toBe(before);
    expect(api.getProject("ppn").tasks.find((t) => t.id === task.id)?.persona).toBe("ellis");

    // New briefs say the new name.
    await api.startConversationTask("garden", { ...ASK, title: "Second fix" }, deps);
    expect(launcher.started[1].brief).toContain('You are Ellis, the Engineer, working for Relay on project "Garden Club".');
    expect(launcher.started[1].brief).toContain("The loop, acting for Relay, owns the governance");

    // Blank goes back to the shipped name and leaves no setting behind.
    api.updatePortfolioSettings({ personaNames: { rowan: null } });
    expect(api.personas().find((p) => p.id === "rowan")?.name).toBe("Rowan");
    expect(JSON.parse(readFileSync(path.join(stateDir, "config.json"), "utf8")).personaNames).toBeUndefined();
  });

  it("refuses an ambiguous or malformed name, and a name saved with other settings", () => {
    const { api } = setup();
    expect(() => api.updatePortfolioSettings({ personaNames: { rowan: "Ellis" } })).toThrow(/Engineer's name/);
    expect(() => api.updatePortfolioSettings({ personaNames: { ellis: "Rowan" } })).toThrow(/Coordinator's name/);
    api.updatePortfolioSettings({ personaNames: { rowan: "Relay" } });
    expect(() => api.updatePortfolioSettings({ personaNames: { mira: "relay" } })).toThrow(/Coordinator's name|pick another/);
    expect(() => api.updatePortfolioSettings({ personaNames: { rowan: "<b>x</b>" } })).toThrow(/starting with a letter/);
    expect(() => api.updatePortfolioSettings({ personaNames: { rowan: "A".repeat(25) } })).toThrow(/up to 24/);
    expect(() => api.updatePortfolioSettings({ personaNames: { nobody: "X" } as never })).toThrow(/no agent/);
    expect(() => api.updatePortfolioSettings({ digestEveryMinutes: 15, personaNames: { rowan: "Robin" } })).toThrow(/on their own/);
    expect(api.personas().find((p) => p.id === "rowan")?.name).toBe("Relay");
  });
});

describe("the coordinator's own replies", () => {
  it("are briefed with its shown name and the crew's, and know the old name is the same agent", async () => {
    const { coordinatorBrief } = await import("../apps/web/server/agentSdkRuntime.ts");
    const { api } = setup();
    expect(coordinatorBrief("PPN")).toContain("Your name is Rowan: when you refer to yourself, say Rowan.");
    expect(coordinatorBrief("PPN")).not.toContain("The operator renamed");
    api.updatePortfolioSettings({ personaNames: { rowan: "Relay" } });
    const brief = coordinatorBrief("PPN", true);
    expect(brief).toContain("Your name is Relay: when you refer to yourself, say Relay.");
    expect(brief).toContain("Ellis (Engineer, id ellis)");
    expect(brief).toContain("The operator renamed Rowan to Relay.");
  });
});
