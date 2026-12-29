/**
 * A Project's icon setting (LoopProjectSettings.icon): which of its own app
 * icons the Operator app shows. The loop keeps only "auto", "none" or a
 * repo-relative image path; the app checks the file itself (apps/web/server/projectIcon.ts).
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { iconChoiceProblem } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-icon-")));
  temporary.push(dir);
  return dir;
}

describe("the icon setting", () => {
  it("keeps auto, none or a repo-relative image path, and refuses the rest with nothing changed", () => {
    const root = tempDir();
    const repo = path.join(root, "trek");
    mkdirSync(repo);
    const api = new LoopApi(tempDir(), { ARCADIA_PROJECTS_ROOT: root }, () => new Date("2026-12-24T12:00:00Z"));
    api.registerProject({ slug: "trek", title: "Number Trek", repoPath: repo });
    expect(api.updateSettings("trek", { icon: " public\\icon.png " }).icon).toBe("public/icon.png");
    expect(api.updateSettings("trek", { icon: "none" }).icon).toBe("none");
    for (const bad of ["../secret.png", "/etc/icon.png", "C:/icon.png", "README.md", "a/../../b.svg", ""])
      expect(() => api.updateSettings("trek", { icon: bad }), bad).toThrow(/icon must be/);
    expect(api.getProject("trek").settings.icon).toBe("none");
    expect(api.updateSettings("trek", { icon: "auto" }).icon).toBe("auto");
  });

  it("names every image type the app serves", () => {
    for (const ok of ["a.png", "b.JPG", "c.jpeg", "d.webp", "e.gif", "f.svg", "g.ico", "auto", "none"]) expect(iconChoiceProblem(ok), ok).toBeNull();
    expect(iconChoiceProblem("h.bmp")).not.toBeNull();
  });
});
