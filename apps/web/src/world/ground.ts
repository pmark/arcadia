/** The rover world's land as plain numbers: its height, each project's trail, and what can open or rise across one. No drawing here. */

export const RADIUS = 20;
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

/** Each project's trail, by its place in the portfolio's own order: it stays there whatever its state. */
export function makeTrail(place: number, count: number): Trail {
  const angle = Math.PI / 2 + ((place + 0.5) * 2 * Math.PI) / Math.max(1, count);
  // Trails bend one way each, less when they stand closer together.
  const bend = (place % 2 ? 0.26 : -0.26) * Math.min(1, 5 / Math.max(1, count));
  const point = (t: number) => {
    const r = HOME_RADIUS + 1 + (RADIUS - 5.6 - HOME_RADIUS) * t;
    const a = angle + Math.sin(t * Math.PI * 1.6) * bend;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r };
  };
  const at = (t: number): Spot => {
    const here = Math.min(1, Math.max(0, t));
    const spot = point(here);
    const a = point(here - 0.01);
    const b = point(here + 0.01);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    return { ...spot, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length };
  };
  const last = point(1);
  const r = Math.hypot(last.x, last.z);
  const end = { x: (last.x / r) * (r + 2.7), z: (last.z / r) * (r + 2.7) };
  const samples = [...Array.from({ length: 18 }, (_, i) => point(i / 17)), end];
  return { at, end, near: (x, z, within) => samples.some((spot) => Math.hypot(spot.x - x, spot.z - z) < within) };
}

export function featureAt(kind: Feature["kind"], trail: Trail, t: number): Feature {
  const spot = trail.at(t);
  const ahead = kind === "crevasse" ? 1.75 : 3;
  return { kind, x: spot.x + spot.dx * ahead, z: spot.z + spot.dz * ahead, dx: spot.dx, dz: spot.dz, k: 0 };
}

export function edgeAt(angle: number): number {
  return RADIUS + Math.sin(angle * 7) * 0.35 + Math.sin(angle * 17) * 0.18;
}

export function groundAt(x: number, z: number, features: readonly Feature[]): number {
  const r = Math.hypot(x, z);
  const rough = Math.sin(x * 0.42 + 1.3) * Math.cos(z * 0.37 - 0.6) * 0.42 + Math.sin(x * 0.93 - z * 0.71) * 0.16 + Math.sin(z * 1.7 + x * 0.4) * 0.07;
  let y = -r * r * 0.0085 + rough * step(HOME_RADIUS - 0.5, HOME_RADIUS + 2.5, r) * (1 - 0.6 * step(RADIUS - 4, RADIUS, r));
  for (const { kind, x: fx, z: fz, dx, dz, k } of features) {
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
