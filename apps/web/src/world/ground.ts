/**
 * The rover world's land as plain numbers: where each project's site lies on
 * the plain, the land between them, the ground of one site with its trail, and
 * what can open or rise across that. No drawing here.
 *
 * The land is modelled on Arcadia Planitia: a smooth lava plain with wide,
 * shallow craters floored with ice, ridges the wind carved, small cinder
 * cones, and Alba Mons, very broad and very low, on the horizon. None of that
 * says anything about a project; it is only where they are.
 */

/** Everything a project has stands within this of the middle of its site. */
export const SITE = 34;
/** The finely drawn ground of a site reaches this far; past it the land is only the plain. */
export const PATCH = 60;
/** From high up a site is drawn this much larger, as on a map. */
export const MAP_SCALE = 3;
/** Where the plain ends, far past what the haze lets anyone see. */
export const PLAIN = 8000;

/** A crevasse or a hill across a trail; `k` is how far it has opened, 0 to 1. */
export interface Feature {
  kind: "crevasse" | "hill";
  x: number;
  z: number;
  dx: number;
  dz: number;
  k: number;
}

export interface Spot {
  x: number;
  z: number;
  /** The way ahead, one unit long. */
  dx: number;
  dz: number;
}

export interface Trail {
  at(t: number): Spot;
  near(x: number, z: number, within: number): boolean;
  /** Where the project's landmark stands. */
  end: { x: number; z: number };
}

const step = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How the sites spread: a phone held upright sees farther than it sees wide. */
export interface Spread { x: number; z: number }
export const WIDE: Spread = { x: 1.3, z: 1.15 };
export const TALL: Spread = { x: 0.65, z: 2.1 };
const APART = 235;

/**
 * The middle of the site at `place`: 0 is home base, then the projects in the
 * portfolio's own order, spiralling outward. A place never depends on how many
 * there are, so a new project moves none of the others.
 */
export function siteAt(place: number, spread: Spread = WIDE): { x: number; z: number } {
  const r = APART * Math.sqrt(place);
  const angle = place * Math.PI * (3 - Math.sqrt(5)) + 0.5;
  return { x: Math.cos(angle) * r * spread.x, z: Math.sin(angle) * r * spread.z };
}

/** Which way a site lies: from its base toward its goal. Turned a little for each, so no two look alike. */
export const headingOf = (place: number) => ((place * 0.9 + 0.35) % 1.6) - 0.8;

/** A spot on a site: `u` from the base toward the goal, `v` across. */
export function onSite(place: number, u: number, v: number): { x: number; z: number } {
  const a = headingOf(place);
  return { x: Math.cos(a) * u - Math.sin(a) * v, z: Math.sin(a) * u + Math.cos(a) * v };
}

/** The base stands at one end of its site, the goal at the other. */
export const BASE_U = -18;
/** What the plans have built stands on one side of the trail, what is only marked out on the other. */
export const YARD_V = 13;

/** Where a project's finished changes stand ready to launch: past its goal, in sight from base and trail. */
export const padSpot = (place: number, n: number) => onSite(place, 25 - (n % 2) * 7.5, -15 - (n >> 1) * 7.5 - (n % 2) * 5);
/** Where its reached goals are kept, newest first. */
export const honorSpot = (place: number, n: number) => onSite(place, 14 + (n % 3) * 4.4, 11.5 + Math.floor(n / 3) * 4.6);

/** One project's trail across its own site, from its base to its goal. */
export function makeTrail(place: number): Trail {
  const bend = place % 2 ? 4 : -4;
  const point = (t: number) => onSite(place, -10.5 + 28 * t, Math.sin(t * Math.PI * 1.7) * bend);
  const at = (t: number): Spot => {
    const here = Math.min(1, Math.max(0, t));
    const spot = point(here);
    const a = point(here - 0.01);
    const b = point(here + 0.01);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    return { ...spot, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length };
  };
  const goal = at(1);
  const end = { x: goal.x + goal.dx * 4, z: goal.z + goal.dz * 4 };
  const samples = [...Array.from({ length: 18 }, (_, i) => point(i / 17)), end];
  return { at, end, near: (x, z, within) => samples.some((spot) => Math.hypot(spot.x - x, spot.z - z) < within) };
}

export function featureAt(kind: Feature["kind"], trail: Trail, t: number): Feature {
  const spot = trail.at(t);
  const ahead = kind === "crevasse" ? 1.75 : 3;
  return { kind, x: spot.x + spot.dx * ahead, z: spot.z + spot.dz * ahead, dx: spot.dx, dz: spot.dz, k: 0 };
}

/** A crater, `r` from its middle to its rim, or a cone, `r` from its middle to its foot. */
export interface Mound { x: number; z: number; r: number; h: number }
export interface Land {
  sites: readonly { x: number; z: number }[];
  /** Ground ice widened these long after they formed: broad, shallow and pale inside. */
  craters: readonly Mound[];
  cones: readonly Mound[];
}
const ALBA: Mound = { x: -1700, z: -5600, r: 4300, h: 330 };

export const chance = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

/** The plain around these sites. Craters and cones keep clear of every site and of each other. */
export function makeLand(sites: Land["sites"]): Land {
  const taken: Mound[] = [];
  const spread = (from: number, count: number, near: number, far: number, size: (k: number) => number, height: (r: number) => number) => {
    const made: Mound[] = [];
    for (let i = 0; made.length < count && i < 400; i++) {
      const angle = chance(from + i) * Math.PI * 2;
      const away = near + (far - near) * chance(from + i + 0.5);
      const r = size(chance(from + i + 0.25));
      const mound = { x: Math.cos(angle) * away, z: Math.sin(angle) * away, r, h: height(r) };
      if (sites.some((site) => Math.hypot(site.x - mound.x, site.z - mound.z) < r * 1.7 + 100)) continue;
      if (taken.some((other) => Math.hypot(other.x - mound.x, other.z - mound.z) < (other.r + r) * 1.6)) continue;
      made.push(mound);
      taken.push(mound);
    }
    return made;
  };
  return { sites, craters: spread(1, 26, 150, 2600, (k) => 42 + 140 * k ** 2.2, (r) => 3 + r * 0.09), cones: spread(700, 11, 900, 3200, (k) => 60 + 90 * k, (r) => r * 0.42) };
}

/** The plain between the sites. Under each site it is level, and out of the way of the finer ground drawn there. */
export function landAt(x: number, z: number, land: Land): number {
  let y = Math.sin(x * 0.0105 + 1.3) * Math.cos(z * 0.0092 - 0.6) * 5 + Math.sin(x * 0.031 - z * 0.026) * 1.3 + Math.sin(x * 0.11 + 2) * Math.cos(z * 0.13) * 0.35;
  for (const crater of land.craters) {
    const d = Math.hypot(x - crater.x, z - crater.z) / crater.r;
    if (d < 2) y += crater.h * (0.5 * Math.exp(-(((d - 1) / 0.2) ** 2)) - step(0.98, 0.62, d));
  }
  for (const cone of land.cones) {
    const d = Math.hypot(x - cone.x, z - cone.z) / cone.r;
    if (d < 1) y += cone.h * (Math.min(1 - d, 0.8) ** 1.2 - 0.25 * step(0.16, 0.02, d));
  }
  // Yardangs: long ridges, all lying the way the wind blows.
  const wind = step(0.35, 0.8, Math.sin(x * 0.0031 + 0.8) * Math.sin(z * 0.0037 - 1.1));
  if (wind > 0) y += wind * 5 * Math.max(0, Math.sin((z - x * 0.3) * 0.075)) ** 2;
  const alba = Math.hypot(x - ALBA.x, (z - ALBA.z) * 1.25) / ALBA.r;
  if (alba < 1) y += ALBA.h * step(1, 0.12, alba);
  const near = Math.min(Infinity, ...land.sites.map((site) => Math.hypot(site.x - x, site.z - z)));
  return y * step(PATCH + 14, 150, near) - 8 * step(48, 34, near);
}

/** The ground of a site as it lies, from its own middle; its rim sinks under the plain. */
export const flatAt = (x: number, z: number): number => {
  const r = Math.hypot(x, z);
  return 0.3 + (Math.sin(x * 0.42 + 1.3) * Math.cos(z * 0.37 - 0.6) * 0.16 + Math.sin(x * 0.93 - z * 0.71) * 0.07) * step(48, 40, r) - 3.5 * step(PATCH - 9, PATCH, r);
};

/** How far outside a feature the land is as it was. */
export const FEATURE_REACH = 9;

/** The ground of one site, with what opened or rose on it. */
export function groundAt(x: number, z: number, features: readonly Feature[]): number {
  let y = flatAt(x, z);
  for (const { kind, x: fx, z: fz, dx, dz, k } of features) {
    if (Math.abs(x - fx) > FEATURE_REACH || Math.abs(z - fz) > FEATURE_REACH) continue;
    const ahead = (x - fx) * dx + (z - fz) * dz;
    const side = (z - fz) * dx - (x - fx) * dz;
    if (kind === "crevasse") y -= 3.6 * k * step(1.35, 0.5, Math.abs(ahead + Math.sin(side * 1.9) * 0.28)) * step(4.6, 3, Math.abs(side));
    else y += 4.3 * k * Math.exp(-(ahead * ahead) / 3.6 - (side * side) / 8);
  }
  return y;
}

/**
 * How far off the view stands so that every spot is in the picture, the near
 * ones included: they need more room than those at the distance looked at.
 * `aim` says what is looked at from a given distance. Never closer than `base`.
 */
export function fitDistance(spots: readonly { x: number; z: number }[], base: number, aim: (far: number) => { x: number; z: number }, { pitch, yaw, half, aspect, low }: { pitch: number; yaw: number; half: number; aspect: number; /** How far below the middle a spot may be, as a share of the way down: on a phone the words cover the rest. */ low: number }): number {
  const fits = (far: number) => {
    const to = aim(far);
    return spots.every(({ x, z }) => {
      const dx = x - to.x;
      const dz = z - to.z;
      const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const toward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      const depth = far - toward * Math.cos(pitch);
      // A little room is kept for the site itself.
      return depth > 0 && Math.abs(side) <= depth * half * aspect * 0.9 && toward * Math.sin(pitch) <= depth * half * low && -toward * Math.sin(pitch) <= depth * half * 0.9;
    });
  };
  if (fits(base)) return base;
  let near = base;
  let far = base * 2;
  for (let i = 0; i < 6 && !fits(far); i++) far *= 2;
  for (let i = 0; i < 16; i++) {
    const middle = (near + far) / 2;
    if (fits(middle)) far = middle;
    else near = middle;
  }
  return far;
}
