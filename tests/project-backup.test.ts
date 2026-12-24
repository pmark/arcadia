import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { backUpProject, checkDriveFolder, DECLARATION_FORMAT, defaultDriveFolder, driveLinks, MANIFEST_FILE, matchFiles, prepareDriveFolder, readDeclaration, saveDriveFolder } from "../src/backup/projectBackup.js";
import { renderBackup, renderLinks } from "../src/commands/backup.js";
import { loadWorkspaceConfig } from "../src/workspace/config.js";

const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), "project-backup-")));
const put = (root: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const declare = (root: string, sets: unknown) => put(root, ".arcadia/backup.json", JSON.stringify({ format: DECLARATION_FORMAT, sets }));

function project() {
  const root = temp();
  const driveFolder = temp();
  put(root, "build/video/iphone.mp4", "iphone");
  put(root, "build/video/frames/0001.png", "frame");
  put(root, "shots/ios/en-US/01.png", "one");
  declare(root, [{ name: "Store media", include: ["build/video/*.mp4", "shots/**/*.png"] }]);
  return { root, driveFolder, project: "number-trek" };
}
const morning = new Date(2026, 11, 24, 9);
const noon = new Date(2026, 11, 24, 12);

describe("project backup", () => {
  it("previews without writing anything", () => {
    const input = project();
    const [set] = backUpProject(input);
    expect(set.status).toBe("preview");
    expect(set.files.map((file) => file.path)).toEqual(["build/video/iphone.mp4", "shots/ios/en-US/01.png"]);
    expect(readdirSync(input.driveFolder)).toEqual([]);
    expect(renderBackup([set]).at(-1)).toContain("--apply");
  });

  it("copies into a dated folder, reuses it while nothing changed, and never overwrites it", () => {
    const input = project();
    const [first] = backUpProject({ ...input, apply: true, now: morning });
    const setFolder = path.join(input.driveFolder, "number-trek", "Store media");
    expect(first).toMatchObject({ status: "copied", folder: path.join(setFolder, "2026-12-24") });
    expect(readFileSync(path.join(setFolder, "2026-12-24", "build/video/iphone.mp4"), "utf8")).toBe("iphone");

    expect(backUpProject({ ...input, apply: true, now: noon })[0]).toMatchObject({ status: "unchanged", folder: first.folder });

    put(input.root, "build/video/iphone.mp4", "iphone 2");
    expect(backUpProject({ ...input, apply: true, now: noon })[0].folder).toBe(path.join(setFolder, "2026-12-24 (2)"));
    expect(readFileSync(path.join(setFolder, "2026-12-24", "build/video/iphone.mp4"), "utf8")).toBe("iphone");
    // Unfinished copies are never left behind under any name.
    expect(readdirSync(setFolder).sort()).toEqual(["2026-12-24", "2026-12-24 (2)"]);
  });

  it("copies again when an earlier copy lost a file", () => {
    const input = project();
    const [first] = backUpProject({ ...input, apply: true, now: morning });
    writeFileSync(path.join(first.folder!, "build/video/iphone.mp4"), "");
    expect(backUpProject({ ...input, apply: true, now: noon })[0].status).toBe("copied");
  });

  it("says so when a set has no files, and makes no folder for it", () => {
    const input = project();
    declare(input.root, [{ name: "Audio", include: ["audio/*.wav"] }]);
    expect(backUpProject({ ...input, apply: true })[0]).toMatchObject({ status: "empty", folder: null });
    expect(readdirSync(input.driveFolder)).toEqual([]);
  });

  it("refuses keys and sign-in files before copying any set", () => {
    const input = project();
    put(input.root, "fastlane/.env", "x");
    put(input.root, "fastlane/AuthKey.p8", "x");
    declare(input.root, [{ name: "Store media", include: ["build/video/*.mp4"] }, { name: "All", include: ["fastlane/**"] }]);
    expect(() => backUpProject({ ...input, apply: true })).toThrow(/fastlane\/\.env, fastlane\/AuthKey\.p8/);
    expect(readdirSync(input.driveFolder)).toEqual([]);
  });

  it("never follows a link out of the checkout", () => {
    const root = temp();
    const outside = temp();
    put(outside, "private.png", "private");
    mkdirSync(path.join(root, "shots"));
    symlinkSync(outside, path.join(root, "shots", "linked"));
    symlinkSync(outside, path.join(root, "linked"));
    symlinkSync(path.join(outside, "private.png"), path.join(root, "shots", "a.png"));
    expect(matchFiles(root, { name: "x", include: ["shots/**/*.png", "linked/*.png", "linked/private.png"] })).toEqual([]);
  });

  it("refuses a declaration that reaches outside the repository or reuses a name", () => {
    const root = temp();
    for (const include of [["../x"], ["/etc/x"], ["a//b"], []]) {
      declare(root, [{ name: "Media", include }]);
      expect(() => readDeclaration(root)).toThrow();
    }
    declare(root, [{ name: "../Media", include: ["a"] }]);
    expect(() => readDeclaration(root)).toThrow(/set name/);
    declare(root, [{ name: "Media", include: ["a"] }, { name: "media", include: ["b"] }]);
    expect(() => readDeclaration(root)).toThrow(/two sets/);
    expect(() => backUpProject({ ...project(), set: "Nope" })).toThrow(/No set named/);
  });
});

describe("backup destination", () => {
  it("accepts only a folder inside a mounted Google Drive", () => {
    const home = temp();
    expect(() => defaultDriveFolder(home)).toThrow(/No Google Drive found/);
    const drive = path.join(home, "Library/CloudStorage/GoogleDrive-a/My Drive");
    mkdirSync(drive, { recursive: true });
    const folder = prepareDriveFolder(defaultDriveFolder(home), home);
    expect(folder).toBe(path.join(drive, "Arcadia Backups"));
    expect(existsSync(folder)).toBe(true);
    expect(() => prepareDriveFolder(path.join(home, "Desktop"), home)).toThrow(/isn't inside a Google Drive/);
    expect(existsSync(path.join(home, "Desktop"))).toBe(false);
    expect(() => checkDriveFolder(path.join(drive, "gone"), home)).toThrow(/Is Google Drive for desktop running/);
    mkdirSync(path.join(home, "Library/CloudStorage/GoogleDrive-b/My Drive"), { recursive: true });
    expect(() => defaultDriveFolder(home)).toThrow(/More than one/);
  });

  it("saves the folder without touching other workspace settings", () => {
    const file = path.join(temp(), "arcadia.json");
    writeFileSync(file, JSON.stringify({ name: "W", reviewFocus: { maxItems: 5 } }));
    saveDriveFolder(file, "/drive/Arcadia Backups");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ name: "W", reviewFocus: { maxItems: 5 }, backup: { googleDrive: { folder: "/drive/Arcadia Backups" } } });
    expect(loadWorkspaceConfig(file).backup?.googleDrive?.folder).toBe("/drive/Arcadia Backups");
    writeFileSync(file, JSON.stringify({ backup: { googleDrive: { folder: "relative" } } }));
    expect(() => loadWorkspaceConfig(file)).toThrow(/absolute path/);
  });
});

describe("backup links", () => {
  it("links the latest copy, and says when Drive doesn't have it yet", () => {
    const input = project();
    expect(driveLinks({ ...input, readId: () => "x" })[0]).toMatchObject({ setLink: null, latest: null, files: [] });
    backUpProject({ ...input, apply: true, now: morning });
    const readId = (file: string) => (file.endsWith("01.png") ? null : `id-${path.basename(file)}`);
    const [links] = driveLinks({ ...input, readId });
    expect(links.setLink).toBe("https://drive.google.com/drive/folders/id-Store media");
    expect(links.files).toEqual([
      { path: "build/video/iphone.mp4", link: "https://drive.google.com/file/d/id-iphone.mp4/view" },
      { path: "shots/ios/en-US/01.png", link: null }
    ]);
    expect(renderLinks([links]).join("\n")).toContain("not in Google Drive yet");
    expect(existsSync(path.join(links.latest!, MANIFEST_FILE))).toBe(true);
  });
});
