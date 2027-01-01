import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script without types
import { evaluate, FILE_LIMIT, TREE_LIMIT, mediaAllowed, trackedSizes } from "../scripts/check-large-files.mjs";

describe("large file guard (#2488)", () => {
  it("rejects a new large file, allows a recorded one, rejects growth", () => {
    const big = FILE_LIMIT + 10;
    expect(evaluate([{ path: "a.bin", size: big }], {}).errors).toHaveLength(1);
    expect(evaluate([{ path: "a.bin", size: big }], { "a.bin": big }).errors).toHaveLength(0);
    expect(evaluate([{ path: "a.bin", size: big + 1 }], { "a.bin": big }).errors).toHaveLength(1);
  });
  it("rejects a tree over the cap", () => {
    const files = [{ path: "x", size: TREE_LIMIT + 1 }];
    expect(evaluate(files, { x: TREE_LIMIT + 1 }).errors[0]).toContain("cap");
  });
  it("counts a link as git does, not as what it points to", () => {
    const root = mkdtempSync(path.join(tmpdir(), "arcadia-sizes-"));
    try {
      mkdirSync(path.join(root, "skills"));
      writeFileSync(path.join(root, "skills/big.md"), "x".repeat(5000));
      symlinkSync("skills", path.join(root, "folder"));
      symlinkSync("skills/big.md", path.join(root, "file"));
      expect(trackedSizes(root, ["skills/big.md", "folder", "file", "deleted.md"])).toEqual([
        { path: "skills/big.md", size: 5000 },
        { path: "folder", size: "skills".length },
        { path: "file", size: "skills/big.md".length }
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("refuses development media outside the committed-media roots", () => {
    const committed = { roots: ["site/", "apps/"], files: ["docs/logo.png"] };
    const files = [
      { path: "docs/design/x/1-shot.jpg", size: 1000 },
      { path: "site/assets/share.png", size: 1000 },
      { path: "apps/web/public/icon.png", size: 1000 },
      { path: "docs/logo.png", size: 1000 },
      { path: "docs/diagram.svg", size: 1000 },
      { path: "docs/notes.md", size: 1000 }
    ];
    const { errors } = evaluate(files, {}, committed);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("docs/design/x/1-shot.jpg");
    expect(errors[0]).not.toContain("site/assets/share.png");
    expect(mediaAllowed("apps/web/public/icon.png", committed)).toBe(true);
    expect(mediaAllowed("assets/concept.png", committed)).toBe(false);
  });
  it("skips the media rule when no committed-media list is given", () => {
    expect(evaluate([{ path: "docs/a.png", size: 10 }], {}).errors).toHaveLength(0);
  });
});
