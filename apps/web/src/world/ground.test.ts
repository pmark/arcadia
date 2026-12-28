import { describe, expect, it } from "vitest";
import { BASE_U, featureAt, fitDistance, flatAt, groundAt, landAt, makeLand, makeTrail, MAP_SCALE, onSite, SITE, siteAt, TALL, WIDE, YARD_V } from "./ground.ts";

const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe("the land", () => {
  it("keeps every project's site far from the others, also as large as the map draws it", () => {
    for (const spread of [WIDE, TALL]) {
      const sites = Array.from({ length: 30 }, (_, place) => siteAt(place, spread));
      sites.forEach((a, i) => sites.slice(i + 1).forEach((b) => expect(apart(a, b)).toBeGreaterThan(2 * 30 * MAP_SCALE)));
    }
    expect(siteAt(0)).toEqual({ x: 0, z: 0 });
  });

  it("stands far enough off for every site to be in the picture, however many there are", () => {
    for (const [spread, aspect, pitch, fov] of [[WIDE, 16 / 9, 0.27, 38], [TALL, 390 / 844, 0.36, 50]] as const) {
      for (const count of [1, 4, 8, 12]) {
        const spots = Array.from({ length: count + 1 }, (_, place) => siteAt(place, spread));
        const half = Math.tan((fov * Math.PI) / 360);
        const far = fitDistance(spots, 300, () => ({ x: 0, z: 0 }), { pitch, yaw: 0, half, aspect, low: 0.25 });
        for (const { x, z } of spots) {
          const depth = far - z * Math.cos(pitch);
          expect(Math.abs(x) / (depth * half * aspect)).toBeLessThan(0.91);
          expect((z * Math.sin(pitch)) / (depth * half)).toBeLessThan(0.26);
          expect((-z * Math.sin(pitch)) / (depth * half)).toBeLessThan(0.91);
        }
      }
    }
  });

  it("keeps all of a project on its own site", () => {
    for (let place = 1; place < 14; place++) {
      const trail = makeTrail(place);
      const spots = [...[-1, 0, 0.5, 1, 2].map((t) => trail.at(t)), trail.end, onSite(place, BASE_U - 10, 0), onSite(place, 15.2, YARD_V), onSite(place, -7, -YARD_V)];
      for (const { x, z } of spots) expect(Math.hypot(x, z)).toBeLessThan(SITE);
      expect(Math.hypot(trail.at(0.5).dx, trail.at(0.5).dz)).toBeCloseTo(1);
    }
  });

  it("is a vast plain with its craters, cones and volcano clear of every site", () => {
    const land = makeLand(Array.from({ length: 13 }, (_, place) => siteAt(place)));
    expect(land.craters.length).toBeGreaterThan(10);
    expect(land.cones.length).toBeGreaterThan(4);
    for (const mound of [...land.craters, ...land.cones]) for (const site of land.sites) expect(apart(mound, site)).toBeGreaterThan(mound.r + 100);
    // Level at the rim of a site, and under its finer ground in the middle.
    for (const { x, z } of land.sites) {
      expect(landAt(x + 60, z, land)).toBeCloseTo(0);
      expect(landAt(x, z, land)).toBeLessThan(flatAt(0, 0) - 5);
    }
    expect(landAt(-1700, -5600, land)).toBeGreaterThan(300);
  });

  it("opens a crevasse and raises a hill across the way ahead, and closes them again", () => {
    const trail = makeTrail(1);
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
