import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { backupDue, backupHealth, backupHome, backUpWorkspace, copiesToKeep, listWorkspace, prepareICloudFolder, previewWorkspace, readBackupState, readWorkspaceBackupConfig, restoreWorkspace, saveWorkspaceBackupConfig, workspaceDestinations, writeBackupState } from "../src/backup/workspaceBackup.js";
import { saveDriveFolder } from "../src/backup/projectBackup.js";
import { renderWorkspaceBackup, renderWorkspacePreview, runDueWorkspaceBackup } from "../src/commands/backup.js";
import { workspaceBackupFor } from "../src/commands/loop.js";
import { LoopApi } from "../src/loop/api.js";
import { LOOP_SCHEMA } from "../src/loop/types.js";
import { startFocus } from "../src/loop/focusPeriod.js";

const roots: string[] = [];
const open: Database.Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const temp = () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "workspace-backup-")));
  roots.push(root);
  return root;
};
const put = (root: string, file: string, content: string | Buffer) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
};
const picture = (fill: number) => Buffer.alloc(300 * 1024, fill);
const day = (n: number) => new Date(2026, 11, n, 9);

function backupLoop(workspace: string) {
  const dir = path.join(workspace, "loop");
  put(dir, "cards.json", JSON.stringify({ schema: LOOP_SCHEMA, cards: [], batches: [] }));
  const api = new LoopApi(dir, {});
  api.store.updateConfig((config) => ({ ...config, appUrl: "https://app", quietNights: false }));
  return api;
}

/** A workspace with a live database, a Mac home with a Google Drive folder, and settings that name it. */
function fixture() {
  const home = temp();
  const workspace = path.join(temp(), "martianrover");
  const drive = path.join(home, "Library/CloudStorage/GoogleDrive-me/My Drive/Arcadia Backups");
  mkdirSync(drive, { recursive: true });
  put(workspace, "config/arcadia.json", JSON.stringify({ name: "Martian Rover" }));
  const configFile = path.join(workspace, "config/arcadia.json");
  saveDriveFolder(configFile, drive);
  put(workspace, "loop/cards.json", "[1]");
  put(workspace, "NORTH_STAR.md", "north");
  put(workspace, "a brand new kind/record.txt", "kept without being listed anywhere");
  put(workspace, "artifacts/picture.png", picture(1));
  put(workspace, ".arcadia/worker.log", "x".repeat(400 * 1024));
  mkdirSync(path.join(workspace, "database"));
  const db = new Database(path.join(workspace, "database/arcadia.sqlite3"));
  open.push(db);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE items (value TEXT); INSERT INTO items VALUES ('in the WAL')");
  const copy = (now: Date, prune = false) => backUpWorkspace({ workspace, destinations: [{ name: "Google Drive", folder: drive }], now, prune });
  return { home, workspace, drive, configFile, db, copy, backups: backupHome(drive, workspace) };
}
const largeFiles = (backups: string) => readdirSync(path.join(backups, "large-files"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);

describe("workspace backup", () => {
  it("restores everything, committed WAL data included, into a new folder", async () => {
    const f = fixture();
    const result = await f.copy(day(1));
    expect(result!.copies).toMatchObject([{ destination: "Google Drive", folder: path.join(f.backups, "2026-12-01"), removed: [] }]);
    expect(readdirSync(f.backups).sort()).toEqual(["2026-12-01", "README.txt", "large-files"]);
    // The big log is text, so it is in the archive and not kept for good.
    expect(largeFiles(f.backups)).toHaveLength(1);

    const target = path.join(temp(), "restored");
    expect((await restoreWorkspace(result!.copies[0].folder!, target)).files).toBe(result!.files);
    for (const file of ["config/arcadia.json", "loop/cards.json", "NORTH_STAR.md", "a brand new kind/record.txt", "artifacts/picture.png", ".arcadia/worker.log"]) {
      expect(readFileSync(path.join(target, file)).equals(readFileSync(path.join(f.workspace, file))), file).toBe(true);
    }
    const db = new Database(path.join(target, "database/arcadia.sqlite3"), { readonly: true });
    try { expect(db.prepare("SELECT value FROM items").pluck().all()).toEqual(["in the WAL"]); } finally { db.close(); }
    await expect(restoreWorkspace(result!.copies[0].folder!, target)).rejects.toThrow(/already exists/);
    // Nothing is left behind in the workspace but the record of the run.
    expect(readdirSync(path.join(f.workspace, ".arcadia/workspace-backup"))).toEqual(["state.json"]);
  });

  it("finishes while another process keeps writing to the database", async () => {
    const f = fixture();
    f.db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO items SELECT hex(randomblob(200)) FROM n");
    const writer = setInterval(() => f.db.exec("INSERT INTO items VALUES ('later')"), 0);
    try { expect((await f.copy(day(1)))!.copies[0].error).toBeUndefined(); } finally { clearInterval(writer); }
  });

  it("leaves out keys, links, worktrees and process files, and says so", async () => {
    const f = fixture();
    put(f.workspace, "config/claude-code-oauth-token", "x");
    put(f.workspace, "loop/web/lab-secret", "x");
    put(f.workspace, ".demo.env", "x");
    put(f.workspace, "loop/runs/r1/out.log", `echo ghp_${"a1".repeat(18)}`);
    put(f.workspace, "loop/runs/r1/worktree/.git", "gitdir: elsewhere");
    put(f.workspace, "loop/runs/r1/worktree/src.ts", "x");
    put(f.workspace, "loop/runs/r1/pid", "1");
    put(f.workspace, "artifacts/node_modules/x/index.js", "x");
    put(f.workspace, "artifacts/token-study.md", "a record about tokens");
    symlinkSync("/etc/hosts", path.join(f.workspace, "artifacts/link"));
    const result = (await f.copy(day(1)))!;
    expect(result.skipped.map((file) => file.path).sort()).toEqual([".demo.env", "artifacts/link", "config/claude-code-oauth-token", "loop/runs/r1/out.log", "loop/runs/r1/worktree", "loop/web/lab-secret"]);
    const manifest = readFileSync(path.join(f.backups, "2026-12-01/manifest.json"), "utf8");
    expect(manifest).toContain("artifacts/token-study.md");
    expect(manifest).not.toContain("node_modules");
    expect(manifest).not.toContain("r1/pid");
    expect(renderWorkspaceBackup(result).join("\n")).toContain("loop/runs/r1/out.log: holds text that looks like a key");
  });

  it("keeps an unchanged big file once, and copies it again when it changes", async () => {
    const f = fixture();
    const first = (await f.copy(day(1)))!.copies[0].bytesAdded;
    const second = (await f.copy(day(1)))!.copies[0];
    expect(second.folder).toBe(path.join(f.backups, "2026-12-01 (2)"));
    expect(second.bytesAdded).toBeLessThan(first - 300 * 1024 + 1024);
    put(f.workspace, "artifacts/picture.png", picture(2));
    utimesSync(path.join(f.workspace, "artifacts/picture.png"), day(2), day(2));
    await f.copy(day(2));
    expect(largeFiles(f.backups)).toHaveLength(2);
  });

  it("removes old copies only on a daily run, and never a big file that a kept copy uses", async () => {
    const f = fixture();
    put(f.workspace, "artifacts/old.png", picture(7));
    await f.copy(day(1));
    rmSync(path.join(f.workspace, "artifacts/old.png"));
    for (let n = 2; n <= 9; n++) await f.copy(day(n));
    expect(largeFiles(f.backups)).toHaveLength(2);
    expect(readdirSync(f.backups).filter((name) => name.startsWith("2026"))).toHaveLength(9);

    // Kept: December 4 to 10, and December 6 as the newest of its week. December 1 to 3 go.
    expect((await f.copy(day(10), true))!.copies[0].removed.sort()).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(largeFiles(f.backups)).toHaveLength(1);
    await restoreWorkspace(path.join(f.backups, "2026-12-04"), path.join(temp(), "restored"));
  });

  it("copies the loop's settings without phone-push keys", async () => {
    const f = fixture();
    put(f.workspace, "loop/config.json", JSON.stringify({ appUrl: "https://app", push: { ntfy: { enabled: true, topic: "topic-value", token: "token-value" }, pushover: { enabled: true, user: "user-value", token: "app-value" } } }));
    const result = (await f.copy(day(1)))!;
    expect(result.skipped).toEqual([{ path: "loop/config.json", reason: "copied without its phone-push keys" }]);
    const target = path.join(temp(), "restored");
    await restoreWorkspace(result.copies[0].folder!, target);
    const text = readFileSync(path.join(target, "loop/config.json"), "utf8");
    expect(text).not.toContain("-value");
    expect(JSON.parse(text)).toMatchObject({ appUrl: "https://app", push: { ntfy: { enabled: true } } });
    expect(readFileSync(path.join(f.workspace, "loop/config.json"), "utf8")).toContain("topic-value");
  });

  it("still backs up when the loop's settings are broken, without repeating what they hold", async () => {
    const f = fixture();
    put(f.workspace, "loop/config.json", '{"push":{"ntfy":{"token": tk_value');
    put(f.workspace, "loop/config.json.bak", "{}");
    put(f.workspace, "database/arcadia.sqlite3-before-upgrade", "kept");
    const result = (await f.copy(day(1)))!;
    expect(result.copies[0].error).toBeUndefined();
    expect(result.skipped.map((file) => file.path).sort()).toEqual(["loop/config.json", "loop/config.json.bak"]);
    expect(JSON.stringify(result)).not.toContain("tk_");
    expect(readFileSync(path.join(f.backups, "2026-12-01/manifest.json"), "utf8")).toContain("arcadia.sqlite3-before-upgrade");
  });

  it("keeps package lockfiles, other databases' unsaved changes and file times", async () => {
    const f = fixture();
    put(f.workspace, "artifacts/yarn.lock", "y".repeat(2000));
    put(f.workspace, "loop/run.lock", "123");
    utimesSync(path.join(f.workspace, "loop/cards.json"), day(1), new Date(2020, 1, 1));
    utimesSync(path.join(f.workspace, "artifacts/picture.png"), day(1), new Date(2020, 1, 1));
    const other = new Database(path.join(f.workspace, "loop/other.sqlite3"));
    open.push(other);
    other.pragma("journal_mode = WAL");
    other.exec("CREATE TABLE t (x); INSERT INTO t VALUES (1)");
    // Its size and time don't change when a commit lands in the WAL, so an earlier big copy must not be reused.
    other.exec("CREATE TABLE pad (x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400) INSERT INTO pad SELECT hex(randomblob(500)) FROM n");
    other.pragma("wal_checkpoint(TRUNCATE)");
    await f.copy(day(1));
    other.exec("UPDATE t SET x = 2");
    const target = path.join(temp(), "restored");
    await restoreWorkspace((await f.copy(day(2)))!.copies[0].folder!, target);
    expect(existsSync(path.join(target, "artifacts/yarn.lock"))).toBe(true);
    expect(existsSync(path.join(target, "loop/run.lock"))).toBe(false);
    for (const file of ["loop/cards.json", "artifacts/picture.png"]) expect(statSync(path.join(target, file)).mtime.getFullYear(), file).toBe(2020);
    const restored = new Database(path.join(target, "loop/other.sqlite3"));
    try { expect(restored.prepare("SELECT x FROM t").pluck().get()).toBe(2); } finally { restored.close(); }
  });

  it("replaces a big file that was damaged in the backup folder, within a week", async () => {
    const f = fixture();
    await f.copy(day(1));
    const [name] = largeFiles(f.backups);
    writeFileSync(path.join(f.backups, "large-files", name.slice(0, 2), name), picture(0));
    writeFileSync(path.join(f.backups, "large-files", name.slice(0, 2), ".partial-left"), "x");
    const { folder } = (await f.copy(day(8)))!.copies[0];
    expect(largeFiles(f.backups)).toEqual([name]);
    await restoreWorkspace(folder!, path.join(temp(), "restored"));
  });

  it("removes nothing while a copy can't be read, and says so", async () => {
    const f = fixture();
    for (let n = 1; n <= 9; n++) await f.copy(day(n));
    writeFileSync(path.join(f.backups, "2026-12-05/manifest.json"), "{");
    expect((await f.copy(day(10), true))!.copies[0]).toMatchObject({ removed: [], removeError: expect.stringContaining("2026-12-05") });
    saveWorkspaceBackupConfig(f.configFile, { daily: true });
    await f.copy(day(10)); // a copy by hand removes nothing, so it can't clear the warning
    expect(backupHealth(f.workspace, f.configFile, day(10))).toMatchObject({ level: "warning", message: expect.stringContaining("piling up") });
  });

  it("refuses to restore a damaged copy", async () => {
    const f = fixture();
    const { folder } = (await f.copy(day(1)))!.copies[0];
    const [name] = largeFiles(f.backups);
    writeFileSync(path.join(f.backups, "large-files", name.slice(0, 2), name), picture(9));
    const target = path.join(temp(), "restored");
    await expect(restoreWorkspace(folder!, target)).rejects.toThrow(/^1 of 7 files .*artifacts\/picture.png/);
    expect(existsSync(path.join(target, "loop/cards.json"))).toBe(true);
    await expect(restoreWorkspace(f.backups, path.join(temp(), "restored"))).rejects.toThrow(/dated folders/);
  });

  it("previews without writing", () => {
    const f = fixture();
    const text = renderWorkspacePreview(previewWorkspace(f.workspace), [f.drive]).join("\n");
    expect(text).toContain("Would back up 7 files");
    expect(text).toContain("Nothing was copied.");
    expect(readdirSync(f.drive)).toEqual([]);
    expect(listWorkspace(f.workspace).skipped).toEqual([]);
  });
});

describe("daily workspace backup", () => {
  it("keeps the newest 7 copies and one a week for 5 weeks", () => {
    const all = Array.from({ length: 60 }, (_, n) => new Date(Date.UTC(2026, 10, 1 + n, 12)).toISOString());
    const kept = [...copiesToKeep(all)].map((at) => at.slice(5, 10)).sort();
    // December 30 is a Wednesday; Sundays end the weeks before it.
    expect(kept).toEqual(["12-06", "12-13", "12-20", "12-24", "12-25", "12-26", "12-27", "12-28", "12-29", "12-30"]);
  });

  it("does nothing until it is on, then copies once a day and waits an hour after a failure", async () => {
    const f = fixture();
    expect(await runDueWorkspaceBackup(f.workspace, f.configFile, day(1), f.home)).toBeNull();
    saveWorkspaceBackupConfig(f.configFile, { daily: true });
    expect(readWorkspaceBackupConfig(f.configFile)).toEqual({ googleDriveFolder: f.drive, icloudFolder: null, daily: true });
    expect((await runDueWorkspaceBackup(f.workspace, f.configFile, day(1), f.home))!.copies[0].folder).toBeTruthy();
    expect(await runDueWorkspaceBackup(f.workspace, f.configFile, new Date(2026, 11, 1, 20), f.home)).toBeNull();
    expect((await runDueWorkspaceBackup(f.workspace, f.configFile, day(2), f.home))!.copies[0].folder).toBeTruthy();
    const failed = { lastAttemptAt: day(1).toISOString() };
    expect(backupDue(failed, "Google Drive", new Date(2026, 11, 1, 9, 30))).toBe(false);
    expect(backupDue(failed, "Google Drive", new Date(2026, 11, 1, 10))).toBe(true);
  });

  it("still copies to Google Drive when iCloud Drive is gone, and retries only iCloud", async () => {
    const f = fixture();
    const icloud = path.join(f.home, "Library/Mobile Documents/com~apple~CloudDocs");
    expect(() => prepareICloudFolder(undefined, f.home)).toThrow(/No iCloud Drive/);
    mkdirSync(icloud, { recursive: true });
    const folder = prepareICloudFolder(undefined, f.home);
    expect(() => prepareICloudFolder(f.drive, f.home)).toThrow(/isn't a folder in iCloud Drive/);
    saveWorkspaceBackupConfig(f.configFile, { icloudFolder: folder, daily: true });
    rmSync(folder, { recursive: true });
    const result = await runDueWorkspaceBackup(f.workspace, f.configFile, day(1), f.home);
    expect(result!.copies.map((copy) => Boolean(copy.error))).toEqual([false, true]);
    expect(readBackupState(f.workspace).error).toContain("iCloud Drive");
    mkdirSync(folder);
    const retry = await runDueWorkspaceBackup(f.workspace, f.configFile, new Date(2026, 11, 1, 11), f.home);
    expect(retry!.copies).toMatchObject([{ destination: "iCloud Drive" }]);
    expect(retry!.copies[0].error).toBeUndefined();
    expect(readBackupState(f.workspace).error).toBeUndefined();
    expect(workspaceDestinations(f.configFile, f.home).map((place) => place.problem)).toEqual([undefined, undefined]);
  });

  it("never calls a backup that has not worked yet healthy, and records a killed run", async () => {
    const f = fixture();
    saveWorkspaceBackupConfig(f.configFile, { daily: true });
    writeBackupState(f.workspace, { dailySince: day(1).toISOString(), lastAttemptAt: day(1).toISOString() });
    expect(backupHealth(f.workspace, f.configFile, day(1))).toMatchObject({ level: "warning", message: expect.stringContaining("No copy has been made yet") });
    expect(backupHealth(f.workspace, f.configFile, day(4))).toMatchObject({ level: "warning", message: expect.stringContaining("hasn't been backed up") });

    const killed = path.join(temp(), "killed.js");
    writeFileSync(killed, "process.kill(process.pid, 'SIGKILL');");
    const ping = vi.fn(async () => undefined);
    const api = backupLoop(f.workspace);
    const argv = process.argv[1];
    process.argv[1] = killed;
    try { await expect(workspaceBackupFor(api, { ARCADIA_WORKSPACE: f.workspace }, ping)!.run()).rejects.toThrow(/SIGKILL/); } finally { process.argv[1] = argv; }
    expect(readBackupState(f.workspace).error).toContain("SIGKILL");
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it("reports a stopped backup on the Health page, and pings once a day outside quiet hours", async () => {
    const f = fixture();
    const health = (now: Date) => backupHealth(f.workspace, f.configFile, now);
    expect(health(day(1))).toMatchObject({ level: "warning", message: expect.stringContaining("off") });
    saveWorkspaceBackupConfig(f.configFile, { daily: true });
    await f.copy(day(1));
    expect(health(day(2)).level).toBe("good");
    expect(health(day(4))).toMatchObject({ level: "warning", message: expect.stringContaining("since December 1") });

    // The child process can't run in a test, so the run fails; what matters is that the operator hears of it.
    writeBackupState(f.workspace, { succeeded: { "Google Drive": day(1).toISOString() } });
    const api = backupLoop(f.workspace);
    const ping = vi.fn(async () => undefined);
    const chore = workspaceBackupFor(api, { ARCADIA_WORKSPACE: f.workspace }, ping)!;
    vi.useFakeTimers({ now: day(4), toFake: ["Date"] });
    const argv = process.argv[1];
    process.argv[1] = path.join(f.workspace, "missing.js");
    try {
      const { period } = startFocus(api.store, { kind: "step", id: "AR-1", project: "arcadia", title: "Focus", minutes: 25 }, day(4));
      await expect(chore.run()).rejects.toThrow();
      expect(ping).not.toHaveBeenCalled();
      expect(api.endFocus(period.since).held).toMatchObject([{ id: "workspace-backup" }]);
      await expect(chore.run()).rejects.toThrow();
      await expect(chore.run()).rejects.toThrow();
    } finally { process.argv[1] = argv; vi.useRealTimers(); }
    expect(ping).toHaveBeenCalledTimes(1);
    expect(workspaceBackupFor(new LoopApi(temp(), {}), { ARCADIA_WORKSPACE: f.workspace }, ping)).toBeUndefined();
    expect(existsSync(f.backups)).toBe(true);
  });
});
