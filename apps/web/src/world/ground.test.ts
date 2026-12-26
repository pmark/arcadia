import { describe, expect, it } from "vitest";
import { featureAt, groundAt, makeTrail, RADIUS } from "./ground.ts";

describe("the land", () => {
  it("keeps every trail and landmark on the ground, apart from the others, for any size of portfolio", () => {
    for (const count of [1, 2, 5, 8, 12]) {
      const trails = Array.from({ length: count }, (_, i) => makeTrail(i, count));
      for (const trail of trails) {
        for (const t of [-1, 0, 0.5, 1, 2]) {
          const spot = trail.at(t);
          expect(Math.hypot(spot.x, spot.z)).toBeLessThan(RADIUS);
          expect(Math.hypot(spot.dx, spot.dz)).toBeCloseTo(1);
        }
        expect(Math.hypot(trail.end.x, trail.end.z)).toBeLessThan(RADIUS);
      }
      for (let i = 1; i < count; i++) expect(Math.hypot(trails[i].end.x - trails[i - 1].end.x, trails[i].end.z - trails[i - 1].end.z)).toBeGreaterThan(4);
    }
  });

  it("opens a crevasse and raises a hill across the way ahead, and closes them again", () => {
    const trail = makeTrail(0, 5);
    for (const kind of ["crevasse", "hill"] as const) {
      const feature = featureAt(kind, trail, 0.5);
      const flat = groundAt(feature.x, feature.z, [feature]);
      const open = groundAt(feature.x, feature.z, [{ ...feature, k: 1 }]);
      expect(flat).toBe(groundAt(feature.x, feature.z, []));
      if (kind === "hill") expect(open - flat).toBeGreaterThan(3);
      else expect(flat - open).toBeGreaterThan(3);
      const rover = trail.at(0.5);
      expect((feature.x - rover.x) * rover.dx + (feature.z - rover.z) * rover.dz).toBeGreaterThan(1);
    }
  });
});
