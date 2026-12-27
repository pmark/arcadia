import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { backUpProject, checkDriveFolder, DECLARATION_FORMAT, defaultDriveFolder, driveLinks, MANIFEST_FILE, matchFiles, prepareDriveFolder, readDeclaration, readDriveFolder, saveDriveFolder } from "../src/backup/projectBackup.js";
import { renderBackup, renderLinks } from "../src/commands/backup.js";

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
    // A finished run leaves no partial folder.
    expect(readdirSync(setFolder).sort()).toEqual(["2026-12-24", "2026-12-24 (2)"]);
  });

  it("copies again when an earlier copy was changed in place, even at the same size", () => {
    const input = project();
    const [first] = backUpProject({ ...input, apply: true, now: morning });
    writeFileSync(path.join(first.folder!, "build/video/iphone.mp4"), "IPHONE");
    expect(backUpProject({ ...input, apply: true, now: noon })[0].status).toBe("copied");
  });

  it("doesn't count a dated folder that is a link as a copy", () => {
    const input = project();
    const [first] = backUpProject({ ...input, apply: true, now: morning });
    const moved = path.join(temp(), "moved");
    renameSync(first.folder!, moved);
    symlinkSync(moved, first.folder!);
    expect(backUpProject({ ...input, now: noon })[0].status).toBe("preview");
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
    expect(matchFiles(root, { name: "x", include: ["shots/**/*.png", "linked/*.png", "linked/private.png"] }))
      .toEqual({ files: [], unmatched: ["shots/**/*.png", "linked/*.png", "linked/private.png"] });
  });

  it("refuses key files by name or content, but not a picture whose name mentions a password", () => {
    for (const file of ["prod.env", "service-account.json", "play-store-key.json", "token.json", "api_key.txt", ".pypirc", "id_dsa", "prod.env.local", "access_token.json", "tokens.json", "api_keys.json", "api-keys.txt"]) {
      const root = temp();
      put(root, file, "x");
      expect(() => matchFiles(root, { name: "x", include: ["**"] }), file).toThrow(/look like keys/);
    }
    const root = temp();
    put(root, "play.json", '{"private_key": "x"}');
    put(root, "oauth.json", '{"refresh_token": "x"}');
    put(root, "notes.txt", `${"x".repeat(1024 * 1024 - 10)}-----BEGIN PGP PRIVATE KEY BLOCK-----`);
    put(root, "z.svg", "<svg><!-- -----BEGIN RSA PRIVATE KEY----- --></svg>");
    expect(() => matchFiles(root, { name: "x", include: ["**"] })).toThrow(/notes\.txt, oauth\.json, play\.json, z\.svg/);
    const songs = temp();
    const ordinary = ["Secret Song.mid", "app-store-keywords.txt", "design-tokens.json", "forgot-password.png", "low-key.mid"];
    for (const file of ordinary) put(songs, file, "x");
    expect(matchFiles(songs, { name: "x", include: ["**"] }).files).toEqual(ordinary);
  });

  it("reads a linked checkout, skips other checkouts nested in it, and names patterns that matched nothing", () => {
    const root = temp();
    put(root, "a.png", "x");
    put(root, ".claude/worktrees/other/.git", "gitdir: x");
    put(root, ".claude/worktrees/other/b.png", "x");
    const linked = path.join(temp(), "checkout");
    symlinkSync(root, linked);
    expect(matchFiles(linked, { name: "x", include: ["**/*.png", "missing/*.png", ".claude/worktrees/other/*.png"] }))
      .toEqual({ files: ["a.png"], unmatched: ["missing/*.png", ".claude/worktrees/other/*.png"] });
  });

  it("ignores a damaged manifest, and refuses a file that would collide with Arcadia's own", () => {
    const input = project();
    backUpProject({ ...input, apply: true, now: morning });
    put(input.driveFolder, "number-trek/Store media/broken/" + MANIFEST_FILE, JSON.stringify({ format: DECLARATION_FORMAT, files: [] }));
    put(input.driveFolder, "number-trek/Store media/future/" + MANIFEST_FILE, JSON.stringify({ format: DECLARATION_FORMAT, createdAt: "9999-01-01T00:00:00Z", files: [] }));
    expect(backUpProject({ ...input, now: noon })[0].status).toBe("unchanged");
    put(input.root, MANIFEST_FILE, "x");
    declare(input.root, [{ name: "All", include: [MANIFEST_FILE] }]);
    expect(() => backUpProject(input)).toThrow(/Arcadia writes/);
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
  it("refuses a destination that is a link, or that overlaps the checkout", () => {
    const input = project();
    symlinkSync(temp(), path.join(input.driveFolder, "number-trek"));
    expect(() => backUpProject({ ...input, apply: true })).toThrow(/is a link/);
    expect(() => driveLinks(input)).toThrow(/is a link/);
    expect(() => backUpProject({ ...input, driveFolder: path.join(input.root, "build") })).toThrow(/inside each other/);
    expect(() => backUpProject({ ...input, driveFolder: path.dirname(input.root) })).toThrow(/inside each other/);
  });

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
    expect(readDriveFolder(file)).toBe("/drive/Arcadia Backups");
    writeFileSync(file, JSON.stringify({ backup: { googleDrive: { folder: "relative" } } }));
    expect(() => readDriveFolder(file)).toThrow(/absolute path/);
    const list = path.join(path.dirname(file), "list.json");
    writeFileSync(list, "[1]");
    expect(() => saveDriveFolder(list, "/drive")).toThrow(/JSON object/);
    expect(readFileSync(list, "utf8")).toBe("[1]");
    saveDriveFolder(file, "/drive/fixed");
    expect(readDriveFolder(file)).toBe("/drive/fixed");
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
