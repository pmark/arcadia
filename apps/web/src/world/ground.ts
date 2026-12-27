/**
 * The rover world's land as plain numbers: its height, each project's trail,
 * and what can open or rise across one. No drawing here.
 *
 * The land is modelled on Arcadia Planitia: a smooth lava plain with wide,
 * shallow craters floored with ice, ridges the wind carved, small cinder
 * cones, and Alba Mons, very broad and very low, on the horizon. None of that
 * says anything about a project; it is only where they are.
 */

/** Everything that means something stands within this of home base. */
export const RADIUS = 48;
/** Where the plain ends, far past what the haze lets anyone see. */
export const PLAIN = 1000;
const HOME_RADIUS = 4.6;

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

/** How the trails spread: a phone held upright sees farther than it sees wide. */
export interface Spread { x: number; z: number }
export const WIDE: Spread = { x: 1, z: 0.92 };
export const TALL: Spread = { x: 0.5, z: 1 };

/** How much wider the projects stand when there are many, so there is always open ground between them. */
export const roomFor = (count: number): number => Math.min(1.7, Math.max(1, count / 7));

/** Each project's trail, by its place in the portfolio's own order: it stays there whatever its state. */
export function makeTrail(place: number, count: number, spread: Spread = WIDE): Trail {
  const angle = Math.PI / 2 + ((place + 0.5) * 2 * Math.PI) / Math.max(1, count);
  // Trails bend one way each, less when they stand closer together.
  const bend = (place % 2 ? 0.26 : -0.26) * Math.min(1, 5 / Math.max(1, count));
  const room = roomFor(count);
  const first = (HOME_RADIUS + 4) * room;
  const last = 29.8 * (1 + (room - 1) * 0.7);
  const point = (t: number) => {
    const r = first + (last - first) * t;
    const a = angle + Math.sin(t * Math.PI * 1.6) * bend;
    return { x: Math.cos(a) * r * spread.x, z: Math.sin(a) * r * spread.z };
  };
  const at = (t: number): Spot => {
    const here = Math.min(1, Math.max(0, t));
    const spot = point(here);
    const a = point(here - 0.01);
    const b = point(here + 0.01);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    return { ...spot, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length };
  };
  const goal = point(1);
  const r = Math.hypot(goal.x, goal.z);
  const end = { x: (goal.x / r) * (r + 2.7), z: (goal.z / r) * (r + 2.7) };
  const samples = [...Array.from({ length: 18 }, (_, i) => point(i / 17)), end];
  return { at, end, near: (x, z, within) => samples.some((spot) => Math.hypot(spot.x - x, spot.z - z) < within) };
}

export function featureAt(kind: Feature["kind"], trail: Trail, t: number): Feature {
  const spot = trail.at(t);
  const ahead = kind === "crevasse" ? 1.75 : 3;
  return { kind, x: spot.x + spot.dx * ahead, z: spot.z + spot.dz * ahead, dx: spot.dx, dz: spot.dz, k: 0 };
}

/** A crater, `r` from its middle to its rim, or a cone, `r` from its middle to its foot. */
interface Mound { x: number; z: number; r: number; h: number }
/** Ground ice widened these long after they formed: broad, shallow and pale inside. */
export const CRATERS: readonly Mound[] = [
  { x: 62, z: -34, r: 13, h: 2.4 },
  { x: -70, z: -66, r: 22, h: 3.4 },
  { x: -58, z: 38, r: 9, h: 1.7 },
  { x: 118, z: -128, r: 34, h: 4.6 },
  { x: 74, z: 62, r: 15, h: 2.6 },
  { x: -168, z: 20, r: 30, h: 4 }
];
const CONES: readonly Mound[] = [
  { x: 150, z: -245, r: 30, h: 15 },
  { x: 205, z: -290, r: 22, h: 10 },
  { x: -262, z: -120, r: 26, h: 12 },
  { x: -120, z: 250, r: 30, h: 14 },
  { x: 285, z: 90, r: 34, h: 15 }
];
const ALBA: Mound = { x: -210, z: -720, r: 560, h: 40 };

/** The land itself, before anything opens or rises on it. */
export function plainAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const swell = Math.sin(x * 0.055 + 1.3) * Math.cos(z * 0.048 - 0.6) * 0.75;
  const rough = Math.sin(x * 0.42 + 1.3) * Math.cos(z * 0.37 - 0.6) * 0.16 + Math.sin(x * 0.93 - z * 0.71) * 0.07;
  let y = (swell + rough) * step(HOME_RADIUS - 0.5, HOME_RADIUS + 7, r);
  for (const crater of CRATERS) {
    const d = Math.hypot(x - crater.x, z - crater.z) / crater.r;
    if (d < 2) y += crater.h * (0.42 * Math.exp(-(((d - 1) / 0.2) ** 2)) - step(0.98, 0.62, d));
  }
  // Yardangs: long ridges, all lying the way the wind blows.
  const wind = step(70, 110, x) * step(210, 160, x) * step(-40, 0, z) * step(150, 110, z);
  if (wind > 0) y += wind * 3.2 * Math.max(0, Math.sin((z - x * 0.3) * 0.32)) ** 2 * (0.6 + 0.4 * Math.sin(x * 0.09 + z * 0.02));
  for (const cone of CONES) {
    const d = Math.hypot(x - cone.x, z - cone.z) / cone.r;
    if (d < 1) y += cone.h * (Math.min(1 - d, 0.8) ** 1.2 - 0.25 * step(0.16, 0.02, d));
  }
  const alba = Math.hypot(x - ALBA.x, (z - ALBA.z) * 1.25) / ALBA.r;
  if (alba < 1) y += ALBA.h * step(1, 0.12, alba);
  return y;
}

/** How far outside a feature the land is as it was. */
export const FEATURE_REACH = 9;

export function groundAt(x: number, z: number, features: readonly Feature[]): number {
  let y = plainAt(x, z);
  for (const { kind, x: fx, z: fz, dx, dz, k } of features) {
    if (Math.abs(x - fx) > FEATURE_REACH || Math.abs(z - fz) > FEATURE_REACH) continue;
    const ahead = (x - fx) * dx + (z - fz) * dz;
    const side = (z - fz) * dx - (x - fx) * dz;
    if (kind === "crevasse") y -= 3.6 * k * step(1.35, 0.5, Math.abs(ahead + Math.sin(side * 1.9) * 0.28)) * step(4.6, 3, Math.abs(side));
    else y += 4.3 * k * Math.exp(-(ahead * ahead) / 3.6 - (side * side) / 8);
  }
  return y;
}

/** The largest tap area any rover has. */
export const TAP_RADIUS = 2.5;

/**
 * How large each rover's tap area may be where they stand now, so no two
 * overlap and none reaches into home base's (`home`, when it is lit): each
 * takes at most just under half the way to its nearest neighbour. With many
 * projects close together, a tap still means exactly one of them.
 */
export function tapRadii(points: readonly { x: number; y: number; z: number }[], home: number | null): number[] {
  return points.map((point, i) => {
    let room = TAP_RADIUS;
    points.forEach((other, j) => {
      if (j !== i) room = Math.min(room, 0.48 * Math.hypot(point.x - other.x, point.y - other.y, point.z - other.z));
    });
    if (home !== null) room = Math.min(room, 0.96 * (Math.hypot(point.x, point.y, point.z) - home));
    return Math.max(0.01, room);
  });
}
