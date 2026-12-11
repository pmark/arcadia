import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  addAsset,
  assetFile,
  assetUrl,
  listAssets,
  parseAssetRef,
  projectSlugFrom,
  safeAssetKey
} from "../src/assets/workspaceAssets.js";

const temp = () => mkdtempSync(path.join(tmpdir(), "ws-assets-"));

describe("workspace assets", () => {
  it("accepts only plain keys with a media extension", () => {
    expect(safeAssetKey("design/x/1-shot.png")).toBe("design/x/1-shot.png");
    expect(safeAssetKey("design/../x.png")).toBeNull();
    expect(safeAssetKey("/abs.png")).toBeNull();
    expect(safeAssetKey("design/x/notes.md")).toBeNull();
    expect(safeAssetKey("a/b/c/d/e/f/g/h/i.png")).toBeNull();
  });

  it("parses and resolves asset refs", () => {
    expect(parseAssetRef("asset:arcadia/design/x/1.jpg")).toEqual({ project: "arcadia", key: "design/x/1.jpg" });
    expect(parseAssetRef("arcadia/design/x/1.jpg")).toEqual({ project: "arcadia", key: "design/x/1.jpg" });
    expect(parseAssetRef("asset:Arcadia/x.jpg")).toBeNull();
    expect(parseAssetRef("asset:arcadia")).toBeNull();
    expect(assetFile("/ws", { project: "arcadia", key: "design/x/1.jpg" })).toBe(path.join("/ws", "assets", "arcadia", "design", "x", "1.jpg"));
    expect(assetUrl("https://host:3031/", { project: "arcadia", key: "design/a b.jpg" })).toBe("https://host:3031/api/v1/assets/arcadia/design/a%20b.jpg");
  });

  it("adds, refuses an overwrite unless replacing, refuses links, and lists", () => {
    const ws = temp();
    const src = path.join(temp(), "1-shot.png");
    writeFileSync(src, "one");
    const ref = { project: "arcadia", key: "design/x/1-shot.png" };
    const added = addAsset(ws, ref, src);
    expect(added).toMatchObject({ ref: "asset:arcadia/design/x/1-shot.png", bytes: 3, replaced: false });
    expect(readFileSync(added.file, "utf8")).toBe("one");
    expect(() => addAsset(ws, ref, src)).toThrow(/already exists/);
    writeFileSync(src, "two!");
    expect(addAsset(ws, ref, src, { replace: true }).replaced).toBe(true);
    const link = path.join(temp(), "link.png");
    symlinkSync(src, link);
    expect(() => addAsset(ws, { project: "arcadia", key: "design/x/link.png" }, link)).toThrow(/not a plain file/);
    expect(listAssets(ws, "arcadia")).toEqual([{ ref: "asset:arcadia/design/x/1-shot.png", bytes: 4 }]);
    expect(listAssets(ws, "arcadia", "qa/")).toEqual([]);
    expect(listAssets(ws, "nobody")).toEqual([]);
  });

  it("finds the Project slug in the nearest PROJECT.md", () => {
    const repo = temp();
    writeFileSync(path.join(repo, "PROJECT.md"), "---\narcadia: v1\nslug: demo-project\n---\n# Demo\n");
    const sub = path.join(repo, "docs");
    mkdirSync(sub);
    expect(projectSlugFrom(sub)).toBe("demo-project");
    expect(projectSlugFrom(temp())).toBeNull();
  });
});
