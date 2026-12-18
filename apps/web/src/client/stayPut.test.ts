import { describe, expect, it } from "vitest";
import { ELSEWHERE_MS, placeKeeper } from "./stayPut.ts";

/**
 * A page in numbers: the field sits at `doc` on the page (its bottom edge),
 * `height` tall; the page is `pageHeight` tall and scrolled to `y` in a
 * viewport `view` high. Scrolls clamp to the page's end, as browsers do;
 * `whole` scrolls by whole pixels, as WebKit does.
 */
function page({ doc = 1_000, height = 44, pageHeight = 2_000, y = 400, view = 800, whole = false } = {}) {
  const p = { doc, height, pageHeight, y, view, whole, inUse: true, now: 0, scrolls: [] as number[] };
  const clamp = () => (p.y = Math.max(0, Math.min(p.y, p.pageHeight - p.view)));
  const env = {
    box: () => ({ top: p.doc - p.height - p.y, bottom: p.doc - p.y }),
    scrollY: () => p.y,
    maxScrollY: () => p.pageHeight - p.view,
    view: () => ({ top: 0, bottom: p.view }),
    scrollBy(dy: number) {
      p.scrolls.push(dy);
      p.y += p.whole ? Math.round(dy) : dy;
      clamp();
    },
    inUse: () => p.inUse,
    now: () => p.now
  };
  /** Something above the field grows by `dy` (shrinks when negative). */
  const grow = (dy: number) => {
    p.doc += dy;
    p.pageHeight += dy;
    clamp();
  };
  const screen = () => env.box().bottom;
  return { p, env, grow, screen, keeper: placeKeeper(env) };
}

describe("the room's composer stays put (client/stayPut.ts)", () => {
  it("pays back a reply streaming in above the field, step by step", () => {
    const { keeper, grow, screen } = page();
    const at = screen();
    for (let i = 0; i < 20; i++) {
      grow(37.25);
      keeper.resized();
      expect(screen()).toBeCloseTo(at, 5);
    }
  });

  it("pays back the pair just sent appearing, its chip going, and the pair folding away", () => {
    const { keeper, grow, screen } = page();
    const at = screen();
    grow(340); // the pair appears
    grow(-26); // the About chip comes off, in the same frame
    keeper.resized();
    expect(screen()).toBe(at);
    grow(-314); // the pair folds
    keeper.resized();
    expect(screen()).toBe(at);
  });

  it("keeps aiming at the same pixel when the browser scrolls by whole pixels (WebKit)", () => {
    const { keeper, grow, screen } = page({ whole: true });
    const at = screen();
    for (let i = 0; i < 40; i++) {
      grow(46.375);
      keeper.resized();
      // Never drifts: the fraction left over each time is paid back the next.
      expect(Math.abs(screen() - at)).toBeLessThan(1);
    }
  });

  it("does not take a late-reported scroll of its own, or the page clamping as it shrinks, for the operator's scrolling", () => {
    const { p, keeper, grow, screen } = page({ doc: 1_900, pageHeight: 2_000, y: 1_200 });
    const at = screen();
    grow(200);
    keeper.resized();
    grow(150); // the next change lands before the scroll event for the last one is reported
    keeper.scrolled();
    keeper.resized();
    expect(screen()).toBe(at);
    // The page gets shorter at its end: the browser clamps the scroll, then reports it.
    grow(-300);
    expect(p.y).toBe(p.pageHeight - p.view);
    keeper.scrolled();
    keeper.resized();
    expect(screen()).toBe(at);
  });

  it("never fights the operator's own scrolling: the place moves with it", () => {
    const { p, keeper, grow, screen } = page();
    p.y -= 120; // the operator scrolls up a little while the reply streams
    keeper.scrolled();
    const moved = screen();
    grow(60);
    keeper.resized();
    expect(screen()).toBe(moved);
  });

  it("leaves the page alone when the composer isn't in use, or the field is off screen", () => {
    const idle = page();
    idle.p.inUse = false;
    const before = idle.screen();
    idle.grow(100);
    expect(idle.keeper.resized()).toBe(0);
    expect(idle.screen()).toBe(before + 100);

    const away = page({ doc: 1_900, y: 0 }); // the field is below the fold
    away.grow(100);
    expect(away.keeper.resized()).toBe(0);
    expect(away.p.scrolls).toEqual([]);
  });

  it("leaves what a press elsewhere did where it lands (showing more threads above the field)", () => {
    const { p, keeper, grow, screen } = page();
    const at = screen();
    keeper.elsewhere();
    grow(150);
    expect(keeper.resized()).toBe(0);
    expect(screen()).toBe(at + 150);
    // Later changes are paid back again.
    p.now += ELSEWHERE_MS;
    grow(50);
    keeper.resized();
    expect(screen()).toBe(at + 150);
  });

  it("grows a wrapping message upward: the field's bottom edge holds", () => {
    const { p, keeper, screen } = page();
    const at = screen();
    p.height += 23;
    p.doc += 23;
    p.pageHeight += 23;
    keeper.resized();
    expect(screen()).toBe(at);
  });

  it("lifts the field clear of a keyboard that covers it, and sets it back down when the keyboard goes", () => {
    const { p, keeper, screen } = page({ doc: 1_150, y: 400, view: 800 });
    const at = screen(); // 750, in the lower part of the screen
    p.view = 480; // the keyboard comes up (Android resizes the page; iOS reveals the field itself)
    keeper.viewport();
    expect(screen()).toBeLessThanOrEqual(480);
    expect(screen()).toBeGreaterThan(480 - 1);
    p.view = 800;
    keeper.viewport();
    expect(screen()).toBe(at);
  });

  it("leaves a field the keyboard doesn't cover where it is", () => {
    const { p, keeper, screen } = page({ doc: 700, y: 400, view: 800 });
    const at = screen(); // 300
    p.view = 480;
    expect(keeper.viewport()).toBe(0);
    p.view = 800;
    expect(keeper.viewport()).toBe(0);
    expect(screen()).toBe(at);
  });
});
