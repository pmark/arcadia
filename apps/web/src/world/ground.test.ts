import { describe, expect, it } from "vitest";
import { CRATERS, featureAt, groundAt, makeTrail, plainAt, RADIUS, TALL, TAP_RADIUS, tapRadii, WIDE } from "./ground.ts";

describe("the land", () => {
  it("keeps every trail and landmark on the ground, apart from the others, for any size of portfolio", () => {
    for (const [count, spread] of [1, 2, 5, 8, 12].flatMap((n) => [[n, WIDE], [n, TALL]] as const)) {
      const trails = Array.from({ length: count }, (_, i) => makeTrail(i, count, spread));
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

  it("is a wide, smooth plain where the projects are, with its craters, cones and volcano well outside", () => {
    const heights = Array.from({ length: 4000 }, (_, i) => {
      const [angle, far] = [i * 2.4, RADIUS * Math.sqrt(i / 4000)];
      return plainAt(Math.cos(angle) * far, Math.sin(angle) * far);
    });
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(3);
    for (const { x, z, r } of CRATERS) expect(Math.hypot(x, z) - r * 1.3).toBeGreaterThan(RADIUS);
    expect(plainAt(CRATERS[0].x, CRATERS[0].z)).toBeLessThan(-1);
    expect(plainAt(-210, -720)).toBeGreaterThan(35);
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

  it("keeps every tap area apart, also with many projects close together, and clear of home base", () => {
    for (const count of [3, 12, 14, 20]) {
      for (const t of [0, 0.04, 0.35, 0.98]) {
        const points = Array.from({ length: count }, (_, i) => {
          const spot = makeTrail(i, count).at(i % 2 ? t : t / 2);
          return { x: spot.x, y: groundAt(spot.x, spot.z, []) + 1, z: spot.z };
        });
        const radii = tapRadii(points, 3.6);
        points.forEach((a, i) => {
          expect(radii[i]).toBeGreaterThan(0);
          expect(radii[i]).toBeLessThanOrEqual(TAP_RADIUS);
          expect(Math.hypot(a.x, a.y, a.z)).toBeGreaterThan(3.6 + radii[i]);
          points.forEach((b, j) => j > i && expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(radii[i] + radii[j]));
        });
      }
    }
    // Far apart, each keeps its whole tap area.
    expect(tapRadii([{ x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }], null)).toEqual([TAP_RADIUS, TAP_RADIUS]);
  });
});
