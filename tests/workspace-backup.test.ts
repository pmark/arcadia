import { afterEach, describe, expect, it } from "vitest";
import { existsSync, renameSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createBackup, previewBackup, restoreSnapshot, validateDestination, verifySnapshot } from "../src/workspace/backup.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
  roots.push(root);
  const workspace = path.join(root, "workspace");
  const google = path.join(root, "google");
  const icloud = path.join(root, "icloud");
  for (const dir of [path.join(workspace, "database"), path.join(workspace, "projects"), path.join(workspace, "config"), google, icloud]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(workspace, "projects", "plan.md"), "Plan");
  writeFileSync(path.join(workspace, "projects", ".env"), "secret");
  writeFileSync(path.join(workspace, "config", "claude-code-oauth-token"), "secret");
  symlinkSync(path.join(workspace, "config", "claude-code-oauth-token"), path.join(workspace, "projects", "link"));
  const db = new Database(path.join(workspace, "database", "arcadia.sqlite3"));
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE items (value TEXT); INSERT INTO items VALUES ('in WAL')");
  return { root, workspace, google, icloud, db };
}
describe("workspace backup", () => {
  it("copies committed WAL data, excludes secrets and restores to a new target", async () => {
    const f = fixture();
    try {
      expect(existsSync(path.join(f.workspace, "database/arcadia.sqlite3-wal"))).toBe(true);
      expect(previewBackup(f.workspace).files).toBe(2);
      const result = await createBackup(f.workspace, f, f);
      expect(result.receipts.map((r) => r.localCopy)).toEqual(["verified", "verified"]);
      const snapshot = result.receipts[0].path!;
      const manifest = verifySnapshot(snapshot);
      expect(manifest.files.map((e) => e.path)).toEqual(["database/arcadia.sqlite3", "projects/plan.md"]);
      const target = path.join(f.root, "restored");
      restoreSnapshot(snapshot, target);
      const db = new Database(path.join(target, "database/arcadia.sqlite3"), { readonly: true });
      try { expect(db.prepare("SELECT value FROM items").pluck().get()).toBe("in WAL"); } finally { db.close(); }
      expect(() => restoreSnapshot(snapshot, target)).toThrow();
      writeFileSync(path.join(snapshot, "projects", "plan.md"), "changed");
      expect(() => verifySnapshot(snapshot)).toThrow(/checksum/);
    } finally { f.db.close(); }
  });
  it("rejects missing, overlapping and escaped destinations", async () => {
    const f = fixture();
    try {
      expect(() => validateDestination(path.join(f.root, "missing"), f.google)).toThrow();
      expect(() => validateDestination(f.icloud, f.google)).toThrow();
      await expect(createBackup(f.workspace, { google: f.google, icloud: f.google }, { google: f.google, icloud: f.google })).rejects.toThrow(/separate/);
    } finally { f.db.close(); }
  });
  it("rejects a symlinked workspace database", async () => {
    const f = fixture();
    try {
      const dbFile = path.join(f.workspace, "database/arcadia.sqlite3");
      const moved = path.join(f.root, "outside.sqlite3");
      renameSync(dbFile, moved);
      symlinkSync(moved, dbFile);
      await expect(createBackup(f.workspace, f, f)).rejects.toThrow(/regular file/);
    } finally { f.db.close(); }
  });
  it("rejects an unexpected symlink in a snapshot", async () => {
    const f = fixture();
    try {
      const result = await createBackup(f.workspace, f, f);
      const snapshot = result.receipts[0].path!;
      symlinkSync(f.workspace, path.join(snapshot, "escape"));
      expect(() => verifySnapshot(snapshot)).toThrow(/symlink/);
    } finally { f.db.close(); }
  });
});
