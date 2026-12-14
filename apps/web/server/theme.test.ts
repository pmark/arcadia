import { describe, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTheme } from "./loopSource.ts";
import { ROOM_THEMES } from "../src/design/rooms.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const themes = join(repo, "docs/design/themes");

/** A Project folder with one of docs/design/themes installed as its theme, as the README says. */
function installed(slug: string): string {
  const dir = mkdtempSync(join(tmpdir(), "theme-"));
  mkdirSync(join(dir, "docs/design/marks"), { recursive: true });
  cpSync(join(themes, `${slug}.theme.json`), join(dir, "docs/design/theme.json"));
  cpSync(join(themes, "marks", `${slug}.svg`), join(dir, "docs/design/marks", `${slug}.svg`));
  return dir;
}

describe("readTheme: a room's colour, mark and sky from its theme file", () => {
  it.each(Object.keys(ROOM_THEMES))("%s: installed, it reads back as designed", (slug) => {
    const { name, accent, tintAlpha, mark, sky } = ROOM_THEMES[slug];
    expect(readTheme(installed(slug))).toEqual({ name, accent, tintAlpha, mark, sky });
  });

  it("reads Arcadia's own theme from this repository", () => {
    expect(readTheme(repo)).toMatchObject({ name: "Arcadia", accent: "#c43f16", mark: ROOM_THEMES.arcadia.mark, sky: "mars-sol" });
  });

  it("refuses a mark outside the theme's folder or with more than one path, falling back to the initial", () => {
    const dir = installed("ppn");
    const theme = (mark: string) =>
      writeFileSync(join(dir, "docs/design/theme.json"), JSON.stringify({ $extensions: { "com.arcadia.brand": { mark, name: "Private Practice Now" } }, color: { brand: { accent: { $value: { hex: "#102443" } } } } }));
    writeFileSync(join(dir, "outside.svg"), '<svg viewBox="0 0 24 24"><path d="M0 0 H24 V24 Z"/></svg>');
    theme("../../outside.svg");
    expect(readTheme(dir)?.mark).toEqual({ kind: "emoji", value: "P" });
    writeFileSync(join(dir, "docs/design/two.svg"), '<svg viewBox="0 0 24 24"><path d="M0 0 H2 Z"/><path d="M4 4 H6 Z"/></svg>');
    theme("two.svg");
    expect(readTheme(dir)?.mark).toEqual({ kind: "emoji", value: "P" });
    theme("🌅");
    expect(readTheme(dir)?.mark).toEqual({ kind: "emoji", value: "🌅" });
    expect(readTheme(dir)?.sky).toBeUndefined();
  });
});
