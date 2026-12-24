import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardPattern } from "./CardPattern.tsx";
import { Reading } from "./Reading.tsx";
import { Scope } from "./Scope.tsx";
import { ROOM_THEMES } from "../design/rooms.ts";

const css = readFileSync(new URL("../styles/card-pattern.css", import.meta.url), "utf8");

describe("card patterns", () => {
  it("keeps the decorative pattern and mounts an empty, hidden overlay only while loading", () => {
    const render = (loading: boolean) => renderToStaticMarkup(
      <article className="card-surface"><CardPattern loading={loading} /><button>Open</button></article>
    );
    expect(render(true)).toContain('<span class="card-shimmer" aria-hidden="true"></span><button>Open</button>');
    expect(render(false)).not.toContain("card-shimmer");
    expect(render(false)).toContain('<span class="card-pattern" aria-hidden="true"></span><button>Open</button>');
  });

  it("keeps the wide loading announcement alongside its shimmer", () => {
    const html = renderToStaticMarkup(<Reading what="the portfolio" card="wide" />);
    expect(html).toContain('<span class="card-shimmer" data-wide="" aria-hidden="true"></span><p class="reading" role="status">');
    expect(html).toContain("Reading the portfolio…");
    expect(renderToStaticMarkup(<Reading what="activity" />)).not.toContain("card-shimmer");
  });

  it("passes the room sky through and leaves an unbranded child to inherit it", () => {
    const html = renderToStaticMarkup(
      <Scope kind="project" brand={ROOM_THEMES.ppn}><Scope kind="project" brand={null}>Fallback</Scope></Scope>
    );
    expect(html).toContain('data-room-sky="morning-calm"');
    expect(html).toContain('<div data-scope="project">Fallback');
  });

  it("uses three SVG alpha masks with matching repeat and size in both property families", () => {
    for (const property of ["image: var(--card-pattern-image)", "repeat: repeat", "size: var(--card-pattern-size)", "mode: alpha"]) {
      expect(css).toContain(`  mask-${property};`);
      expect(css).toContain(`  -webkit-mask-${property};`);
    }
    expect(css).toContain("background-color: var(--color-ink-inverse)");
    expect(css).not.toMatch(/amber|color-status-attention/);
    const tiles = [...css.matchAll(/url\("(.+\.svg)"\)/g)].map((m) => m[1]);
    expect(tiles).toHaveLength(3);
    for (const tile of tiles) {
      expect(readFileSync(new URL(`../styles/${tile}`, import.meta.url), "utf8")).toMatch(/^<svg .*fill="none">/);
    }
    expect(css).toMatch(/\[data-room-sky="morning-calm"\][^{]+\{[^}]+tall-waves\.svg/);
    expect(css).toMatch(/\[data-room-sky="olivine"\][^{]+\{[^}]+cube-maze\.svg/);
  });

  it("sweeps only a transform and hides the highlight for reduced motion", () => {
    expect(css).toMatch(/\.card-shimmer\s*\{\s*overflow: hidden;/);
    expect(css).toMatch(/\.card-shimmer::before\s*\{[^}]+linear-gradient\(110deg[^}]+1\.8s linear infinite;\s*will-change: transform;/);
    expect(css).toMatch(/\[data-wide\]::before\s*\{\s*animation-duration: 2\.4s;/);
    expect(css).toMatch(/@keyframes card-shimmer-sweep\s*\{\s*from\s*\{ transform: translateX\(-100%\); \}\s*to\s*\{ transform: translateX\(100%\); \}\s*\}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.card-shimmer::before\s*\{\s*animation: none;\s*display: none;/);
  });
});
