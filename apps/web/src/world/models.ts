/** The rover world's things, built from simple solids: no model or picture files. Each says one fact (docs/design/zen/rover-world.md). */
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PersonaId } from "../contract/operator.ts";
import { INSIGNIA_STROKE, INSIGNIAS } from "../design/insignia.ts";
import type { Base } from "../views/world.ts";
import { groundAt } from "./ground.ts";

const solid = (color: THREE.ColorRepresentation, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true, ...extra });
const glow = (color: THREE.ColorRepresentation, strength = 1.6) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: strength, roughness: 0.5 });
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const tube = (top: number, bottom: number, height: number, sides = 14) => new THREE.CylinderGeometry(top, bottom, height, sides);
const ball = (r: number) => new THREE.SphereGeometry(r, 14, 10);
function part(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, shadow = true): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = shadow;
  return mesh;
}
const WHITE = "#f4eee6";
const DARK = "#2b2740";
const GREY = "#8d86a0";
const CYAN = "#8ff3ff";
const GOLD = "#ffc648";

export function picture(size: number, draw: (context: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// ---- rover

export interface RoverPose {
  roll: number;
  broken: boolean;
  asleep: boolean;
  clock: number;
  still: boolean;
  /** Look up at whoever is watching: only they can help. */
  lookAt: THREE.Vector3 | null;
  /** Eyes on the road. */
  watching: boolean;
}
export interface RoverModel {
  group: THREE.Group;
  color: THREE.Color;
  pose(pose: RoverPose): void;
}

export function makeRover(accent: string): RoverModel {
  const group = new THREE.Group();
  group.rotation.order = "YXZ";
  const paint = solid(accent, { roughness: 0.5 });
  const white = solid(WHITE);
  const body = new THREE.Group();
  body.add(part(box(2.3, 0.62, 1.35), paint, 0, 0.92, 0), part(box(1.7, 0.2, 1.5), white, -0.1, 1.28, 0), part(box(0.5, 0.34, 1.1), white, 1.2, 0.85, 0));
  const wings = [1, -1].map((side) => {
    const wing = new THREE.Group();
    wing.position.set(-0.35, 1.42, side * 0.7);
    wing.add(part(box(1.35, 0.07, 1), solid("#31508f", { roughness: 0.25, metalness: 0.4 }), 0, 0, side * 0.5));
    body.add(wing);
    return wing;
  });
  const neck = new THREE.Group();
  neck.position.set(0.72, 1.35, 0);
  neck.add(part(tube(0.08, 0.1, 0.75, 8), solid(GREY), 0, 0.35, 0));
  const head = new THREE.Group();
  head.position.y = 0.88;
  head.add(part(box(0.52, 0.48, 0.95), white));
  const light = glow("#bff8ff", 1.8);
  const eyes = [0.24, -0.24].map((z) => part(ball(0.155), light, 0.28, 0, z, false));
  head.add(...eyes);
  neck.add(head);
  body.add(neck);
  group.add(body);
  const places = [-0.9, 0.05, 1].flatMap((x) => [0.86, -0.86].map((z) => [x, z] as const));
  const wheels = places.map(([x, z]) => {
    const wheel = part(tube(0.42, 0.42, 0.36, 12), solid(DARK), x, 0.42, z);
    wheel.rotation.x = Math.PI / 2;
    wheel.add(part(tube(0.17, 0.17, 0.4, 6), paint));
    group.add(wheel);
    return wheel;
  });
  const look = new THREE.Vector3();
  return {
    group,
    color: paint.color,
    pose({ roll, broken, asleep, clock, still, lookAt, watching }) {
      wheels.forEach((wheel, i) => {
        const [x, z] = places[i];
        const off = broken && i === 4;
        wheel.position.set(x, off ? 0.18 : 0.42, off ? 1.75 : z);
        wheel.rotation.x = off ? 0.12 : Math.PI / 2;
        wheel.rotation.y -= roll;
      });
      wings.forEach((wing, i) => (wing.rotation.x = asleep ? (i ? 1.45 : -1.45) : 0));
      neck.scale.y = asleep ? 0.45 : 1;
      head.scale.y = asleep ? 2.2 : 1;
      light.color.set(asleep ? "#5b5670" : "#bff8ff");
      light.emissiveIntensity = asleep ? 0.05 : 1.8;
      const blink = !still && (clock * 0.45) % 1 > 0.965;
      eyes.forEach((eye) => (eye.scale.y = blink ? 0.12 : 1));
      head.rotation.set(0, 0, 0);
      if (lookAt) {
        group.updateWorldMatrix(true, true);
        neck.worldToLocal(look.copy(lookAt));
        head.rotation.y = Math.atan2(-look.z, look.x);
        head.rotateZ(0.35);
      } else if (!watching && !asleep && !still) head.rotation.y = Math.sin(clock * 0.5) * 0.7;
    }
  };
}

/** How tall an insignia's 24-unit grid stands on a robot. */
const SIGN = 0.78;

/** An agent's insignia as one solid, upright and facing +z, its foot at the origin: round rods along the same stroke the screens draw. */
export function insigniaGeometry(persona: PersonaId): THREE.BufferGeometry {
  const { path, dot } = INSIGNIAS[persona];
  const scale = SIGN / 24;
  const at = (x: number, y: number) => new THREE.Vector3((x - 12) * scale, (24 - y) * scale, 0);
  const rod = (INSIGNIA_STROKE / 2) * scale;
  const parts: THREE.BufferGeometry[] = [];
  const knob = (point: THREE.Vector3, r: number) => parts.push(new THREE.SphereGeometry(r, 8, 6).translate(point.x, point.y, point.z));
  for (const { subPaths } of new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`).paths) {
    for (const line of subPaths) {
      const points = line.getPoints(6).map(({ x, y }) => at(x, y));
      points.forEach((point, i) => {
        knob(point, rod);
        const from = points[i - 1];
        if (!from || from.distanceTo(point) < 1e-4) return;
        const way = point.clone().sub(from);
        const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize());
        const middle = from.clone().add(point).multiplyScalar(0.5);
        parts.push(tube(rod, rod, way.length(), 8).applyQuaternion(turn).translate(middle.x, middle.y, middle.z));
      });
    }
  }
  if (dot) knob(at(dot[0], dot[1]), dot[2] * scale);
  const whole = mergeGeometries(parts);
  parts.forEach((one) => one.dispose());
  return whole;
}

/** One agent at work. All are the same robot; a named agent's carries its insignia on its antenna (`userData.sign`), where any other has a plain light. */
export function makeBot(persona: PersonaId | null): THREE.Group {
  const group = new THREE.Group();
  group.add(part(ball(0.42), solid(WHITE), 0, 0.62, 0), part(box(0.2, 0.18, 0.5), solid(DARK), 0.33, 0.68, 0), part(tube(0.2, 0.34, 0.2, 10), solid(GREY), 0, 0.18, 0));
  if (persona) {
    const sign = part(insigniaGeometry(persona), glow(CYAN), 0, 1.1, 0, false);
    group.add(part(tube(0.025, 0.025, 0.2, 6), solid(GREY), 0, 1.08, 0), sign);
    group.userData.sign = sign;
  } else group.add(part(ball(0.1), glow(CYAN), 0, 1.12, 0, false));
  for (const z of [0.11, -0.11]) group.add(part(ball(0.06), glow(CYAN), 0.44, 0.7, z, false));
  return group;
}

/** The bubble over a rover that is ready but has no agent, the way characters ask in games. */
export function makeWish(): THREE.SpriteMaterial {
  const map = picture(256, (context) => {
    const disc = (x: number, y: number, r: number, color: string) => {
      context.fillStyle = color;
      context.beginPath();
      context.arc(x, y, r, 0, 7);
      context.fill();
    };
    disc(128, 108, 100, "#fffaf5");
    context.beginPath();
    context.moveTo(98, 196);
    context.lineTo(158, 196);
    context.lineTo(128, 246);
    context.fill();
    context.strokeStyle = DARK;
    context.lineWidth = 9;
    context.setLineDash([20, 13]);
    context.beginPath();
    context.arc(128, 112, 52, 0, 7);
    context.stroke();
    context.fillStyle = DARK;
    context.fillRect(94, 92, 68, 32);
    disc(113, 108, 7, CYAN);
    disc(143, 108, 7, CYAN);
    disc(128, 44, 8, DARK);
  });
  return new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, toneMapped: false });
}

// ---- places

/** Home base, and a dark pad outside it for each agent that is out working. */
export function makeHome() {
  const group = new THREE.Group();
  const core = part(new THREE.OctahedronGeometry(0.62), glow("#aef7ff", 1.5), 0, 1.05, 0, false);
  const lamp = new THREE.PointLight("#9beeff", 0, 14, 1.6);
  lamp.position.y = 2.4;
  const pads = new THREE.Group();
  const pad = tube(0.5, 0.55, 0.14, 16);
  const dark = solid(DARK);
  group.add(part(tube(3.1, 3.4, 0.35, 28), solid(WHITE), 0, 0.1, 0), part(new THREE.IcosahedronGeometry(1.9, 2), solid("#dff6ff", { roughness: 0.15, transparent: true, opacity: 0.55 }), 0, 0.3, 0), core, part(tube(0.5, 0.7, 0.5), solid(GREY), 0, 0.5, 0), lamp, pads);
  return {
    group,
    pads(out: number) {
      const count = Math.min(out, 8);
      if (pads.children.length === count) return;
      // One shape and one material serve every pad, so changing their number makes and leaks nothing.
      pads.clear();
      for (let i = 0; i < count; i++) {
        const angle = Math.PI / 2 + (i - (count - 1) / 2) * 0.45;
        const x = Math.cos(angle) * 3.95;
        const z = Math.sin(angle) * 3.95;
        pads.add(part(pad, dark, x, groundAt(x, z, []) + 0.1, z));
      }
    },
    step(clock: number, night: number) {
      lamp.intensity = 22 * night;
      core.rotation.y = clock * 0.4;
    }
  };
}

const disc = (sign: (context: CanvasRenderingContext2D, size: number) => void) =>
  picture(128, (context) => {
    context.fillStyle = "#fffaf5";
    context.beginPath();
    context.arc(64, 64, 62, 0, 7);
    context.fill();
    context.translate(28, 28);
    sign(context, 72);
  });

/** What a project is driving to. The shapes only tell places apart; the sign carries the project's own mark. */
export function makeLandmark(place: number, accent: string, sign: (context: CanvasRenderingContext2D, size: number) => void): THREE.Group {
  const group = new THREE.Group();
  const paint = solid(accent);
  const white = solid(WHITE);
  const shapes = [
    () => group.add(part(box(1.4, 1.4, 1.4), paint, -1, 0.7, 0), part(box(1.5, 1.5, 1.5), white, 0.75, 0.75, 0.2)),
    () => {
      const roof = part(tube(0.01, 1.95, 1.2, 4), paint, 0, 2.1, 0);
      roof.rotation.y = Math.PI / 4;
      group.add(part(box(2.3, 1.5, 1.9), white, 0, 0.75, 0), roof);
    },
    () => [2.4, 3, 2.6].forEach((height, i) => group.add(part(box(0.75, height, 0.9), i === 1 ? paint : white, (i - 1) * 0.85, height / 2 - 0.1, 0))),
    () => group.add(part(tube(1.1, 1.4, 1.5, 10), white, 0, 0.7, 0), part(new THREE.SphereGeometry(1.15, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), paint, 0, 1.4, 0)),
    () => group.add(part(tube(0.7, 1.2, 2.4, 6), paint, 0, 1.1, 0), part(tube(0.01, 0.9, 0.9, 6), white, 0, 2.7, 0))
  ];
  shapes[place % shapes.length]();
  const board = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc(sign), transparent: true }));
  board.scale.setScalar(1.55);
  board.position.y = 4.4;
  group.add(part(tube(0.06, 0.06, 1.6, 6), solid(GREY), 0, 2.9, 0), board);
  return group;
}

/** Dust over a project Arcadia can't read. */
export function makeStorm(): THREE.Group {
  const group = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(), color: i % 3 ? "#e7b9a4" : "#c98f8c", transparent: true, opacity: 0.55, depthWrite: false }));
    const angle = i * 2.4;
    const r = 0.6 + ((i * 7) % 26) / 7;
    puff.position.set(Math.cos(angle) * r, 0.6 + ((i * 11) % 26) / 7.5, Math.sin(angle) * r);
    puff.scale.setScalar(3.4 + (i % 5) * 0.5);
    group.add(puff);
  }
  return group;
}

let shared: THREE.CanvasTexture | null = null;
/** One soft round dot, shared by all the dust, smoke and sparks. */
export function dot(): THREE.CanvasTexture {
  return (shared ??= picture(64, (context) => {
    const fade = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, "rgba(255,255,255,1)");
    fade.addColorStop(0.4, "rgba(255,255,255,.55)");
    fade.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = fade;
    context.fillRect(0, 0, 64, 64);
  }));
}

/** At most this many buildings stand at one base; the list says how many parts there are. */
const BUILDINGS = 24;

/** Where buildings stand round the middle of a base, nearest first: beside and behind it, clear of the trail that leaves it. */
const LOTS = (() => {
  const lots: { x: number; z: number }[] = [];
  for (let row = -3; row <= 3; row++)
    for (let n = -4; n <= 1; n++) {
      const x = n * 4.5 + (row % 2 ? 2.25 : 0);
      const z = row * 4.1;
      const r = Math.hypot(x, z);
      if (r > 5 && x < 5.5 && Math.hypot(x - 18, z) < 33 && !(x > 0 && Math.abs(z) < 5)) lots.push({ x, z });
    }
  return lots.sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z)).slice(0, BUILDINGS);
})();

/** One mesh for all that shares a material, so a city costs no more to draw than a camp. */
function joined(meshes: readonly THREE.Mesh[]): THREE.Group {
  const group = new THREE.Group();
  for (const material of new Set(meshes.map((mesh) => mesh.material as THREE.Material))) {
    const shapes = meshes.filter((mesh) => mesh.material === material).map((mesh) => {
      mesh.updateMatrix();
      return mesh.geometry.applyMatrix4(mesh.matrix);
    });
    group.add(part(mergeGeometries(shapes), material));
    shapes.forEach((shape) => shape.dispose());
  }
  return group;
}

/**
 * A project's base, by how developed it is (views/world.ts baseOf): a tent
 * for one just begun, a dome that grows with it, and a building for each
 * separate part, taller for a bigger one.
 */
export function makeBase(accent: string, { stage, parts }: Base): THREE.Group {
  const paint = solid(accent, { roughness: 0.5 });
  const white = solid(WHITE);
  const grey = solid(GREY);
  const glass = solid("#31508f", { roughness: 0.25, metalness: 0.4 });
  const light = glow(CYAN);
  const dome = (r: number, material: THREE.Material, x = 0, y = 0, z = 0) => part(new THREE.SphereGeometry(r, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), material, x, y, z);
  const meshes: THREE.Mesh[] = [];
  if (stage === "camp") {
    const tent = part(new THREE.ConeGeometry(2, 2.1, 4), paint, 0, 1.05, 0);
    tent.rotation.y = Math.PI / 4;
    meshes.push(tent, part(tube(0.05, 0.05, 3, 5), grey, 0, 1.5, 0), part(ball(0.13), light, 0, 3, 0), part(box(0.9, 0.7, 0.9), white, 2.1, 0.35, 1.3));
  } else {
    const r = { outpost: 1.9, station: 2.6, settlement: 3.1, city: 3.5 }[stage];
    meshes.push(part(tube(r + 0.6, r + 0.9, 0.5, 24), white, 0, 0.2, 0), dome(r, paint), part(box(1.2, 1.1, 1), white, r + 0.1, 0.7, 0), part(ball(0.16), light, 0, r + 0.2, 0));
    if (stage === "settlement" || stage === "city") meshes.push(part(tube(r + 0.12, r + 0.12, 0.35, 24), glass, 0, 0.75, 0));
    if (stage === "city") meshes.push(part(tube(0.1, 0.28, 5, 8), white, 0, r + 2.3, 0), part(ball(0.24), light, 0, r + 4.9, 0));
  }
  parts.slice(0, LOTS.length).forEach((files, i) => {
    const { x, z } = LOTS[i];
    const size = Math.log2(files + 1);
    const tall = 0.35 + 0.78 * size;
    const wide = 1.3 + 0.13 * size;
    if (i % 4 === 0) meshes.push(part(box(wide * 1.5, tall, wide * 1.3), white, x, tall / 2, z), part(box(wide * 1.56, 0.28, wide * 1.36), paint, x, tall * 0.8, z), part(box(wide * 1.53, 0.3, wide * 1.33), glass, x, tall * 0.45, z));
    else if (i % 4 === 1) meshes.push(part(tube(wide * 0.72, wide * 0.78, tall, 14), white, x, tall / 2, z), dome(wide * 0.72, paint, x, tall, z));
    else if (i % 4 === 2) meshes.push(part(tube(wide * 0.5, wide * 0.5, tall, 12), white, x, tall / 2, z - wide * 0.5), part(tube(wide * 0.5, wide * 0.5, tall * 0.75, 12), white, x, tall * 0.375, z + wide * 0.6), part(tube(wide * 0.52, wide * 0.52, 0.28, 12), paint, x, tall * 0.8, z - wide * 0.5));
    else meshes.push(part(box(wide * 1.7, tall * 0.55, wide * 1.4), white, x, tall * 0.275, z), part(box(wide, tall * 0.45, wide), white, x, tall * 0.775, z), part(box(wide * 1.05, 0.26, wide * 1.05), glass, x, tall * 0.75, z), part(box(wide * 1.04, 0.2, wide * 1.04), paint, x, tall, z));
    if (stage !== "camp") {
      const r = Math.hypot(x, z);
      const pipe = part(box(r - 3, 0.22, 0.34), grey, x / 2 + x / r, 0.18, z / 2 + z / r);
      pipe.rotation.y = -Math.atan2(z, x);
      meshes.push(pipe);
    }
  });
  return joined(meshes);
}

/** A plan as something being built: a tower with a crane while it runs, a laid foundation when it is up next, stakes and a flag while it is only a draft. */
export function makePlan(kind: "running" | "next" | "draft", accent: string): THREE.Group {
  const group = new THREE.Group();
  const paint = solid(accent);
  const white = solid(WHITE);
  const grey = solid(GREY);
  const corners = [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]] as const;
  if (kind === "draft") {
    for (const [x, z] of corners) group.add(part(tube(0.07, 0.07, 0.9, 5), white, x, 0.45, z));
    for (const side of [-1.7, 1.7]) group.add(part(box(3.4, 0.05, 0.05), white, 0, 0.8, side, false), part(box(0.05, 0.05, 3.4), white, side, 0.8, 0, false));
    group.add(part(tube(0.06, 0.06, 3, 5), grey, 0, 1.5, 0), part(box(1.2, 0.7, 0.05), white, 0.6, 2.6, 0));
    return group;
  }
  group.add(part(box(4.4, 0.35, 4.4), solid("#b9b0c4"), 0, 0.15, 0));
  if (kind === "next") {
    group.add(part(box(3.4, 0.5, 0.25), paint, 0, 0.5, -1.7), part(box(0.25, 0.5, 3.4), paint, -1.7, 0.5, 0));
    return group;
  }
  group.add(part(box(3, 2, 3), white, 0, 1.3, 0), part(box(3.05, 0.25, 3.05), paint, 0, 2.3, 0));
  for (const [x, z] of corners) group.add(part(tube(0.07, 0.07, 5.2, 5), grey, x, 2.7, z));
  for (const y of [2.9, 5.2]) for (const side of [-1.7, 1.7]) group.add(part(box(3.5, 0.09, 0.09), grey, 0, y, side), part(box(0.09, 0.09, 3.5), grey, side, y, 0));
  const crane = new THREE.Group();
  crane.position.set(-3, 0, -0.5);
  crane.add(part(tube(0.16, 0.22, 7.4, 6), paint, 0, 3.7, 0), part(box(6.2, 0.22, 0.22), paint, 1.9, 7.4, 0), part(box(0.7, 0.6, 0.6), grey, -1.1, 7.2, 0), part(box(0.04, 2, 0.04), grey, 4.4, 6.4, 0, false), part(box(0.8, 0.5, 0.8), white, 4.4, 5.3, 0));
  group.userData.crane = crane;
  group.add(crane);
  return group;
}

// ---- launches, and what lasts

/** Light that fades as it rises. */
const rising = () =>
  picture(64, (context) => {
    const up = context.createLinearGradient(0, 0, 0, 64);
    up.addColorStop(0, "rgba(255,255,255,0)");
    up.addColorStop(1, "rgba(255,255,255,1)");
    context.fillStyle = up;
    context.fillRect(0, 0, 64, 64);
  });

export interface RocketModel {
  group: THREE.Group;
  /** `lift` is how high it has gone, `burn` how hard its engines run, 0 to 1. `gold`: the operator's merge would launch it. `phase`: its merge is sent (white lamp, blinking), unconfirmed (blue, steady) or refused (red, steady, and the rocket leans on its tower). */
  step(lift: number, burn: number, gold: "off" | "lantern" | "beacon", clock: number, still: boolean, phase?: "go" | "wait" | "held"): void;
}

/** A finished change on its launch pad. While it waits for the operator, gold searchlights cross behind it. */
export function makeRocket(accent: string): RocketModel {
  const group = new THREE.Group();
  const ship = new THREE.Group();
  const paint = solid(accent, { roughness: 0.5 });
  const white = solid(WHITE);
  const grey = solid(GREY);
  ship.add(part(tube(1, 1.12, 4.6, 16), white, 0, 3.6, 0), part(tube(0.62, 1, 1.3, 16), white, 0, 6.55, 0), part(tube(0.02, 0.62, 1.5, 16), paint, 0, 7.95, 0), part(tube(1.13, 1.13, 0.4, 16), paint, 0, 2.3, 0), part(tube(0.55, 0.85, 0.7, 12), solid(DARK), 0, 0.95, 0));
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Group();
    fin.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
    const blade = part(box(1.1, 1.9, 0.18), paint, 1.35, 1.75, 0);
    blade.rotation.z = 0.35;
    fin.add(blade, part(ball(0.34), solid("#31508f", { roughness: 0.25, metalness: 0.4 }), 0.86, 5, 0));
    ship.add(fin);
  }
  const flame = part(new THREE.ConeGeometry(0.75, 4.4, 14, 1, true), new THREE.MeshBasicMaterial({ color: "#fff1dc", transparent: true, opacity: 0.9, toneMapped: false, depthWrite: false, side: THREE.DoubleSide }), 0, -1.6, 0, false);
  flame.rotation.x = Math.PI;
  ship.add(flame);
  const tower = new THREE.Group();
  for (const [x, z] of [[-2.5, -0.5], [-2.5, 0.5], [-3.5, -0.5], [-3.5, 0.5]] as const) tower.add(part(tube(0.08, 0.08, 7.4, 5), grey, x, 3.7, z));
  for (const y of [1.4, 3.2, 5, 6.8]) tower.add(part(box(1.1, 0.1, 1.1), grey, -3, y, 0));
  tower.add(part(box(1.5, 0.16, 0.3), paint, -1.8, 5, 0));
  const light = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, fog: false, map: rising() });
  const beams = [1, -1].map((side) => {
    const beam = part(new THREE.CylinderGeometry(1.25, 0.3, 17, 14, 1, true), light, side * 0.2, 8.2, -1.6, false);
    beam.rotation.z = side * 0.42;
    return beam;
  });
  const ring = part(new THREE.RingGeometry(2.45, 2.8, 40), new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, fog: false }), 0, 0.42, 0, false);
  ring.rotation.x = -Math.PI / 2;
  const lantern = part(new THREE.OctahedronGeometry(0.34), glow(GOLD, 2.2), -3, 8, 0, false);
  const lamps = { go: "#ffffff", wait: "#6cb4ff", held: "#ff3b2f" } as const;
  const signal = (["go", "wait", "held"] as const).map((phase) => ({ phase, lamp: part(ball(phase === "held" ? 0.75 : 0.5), new THREE.MeshBasicMaterial({ color: lamps[phase], toneMapped: false }), -3, 8.1, 0, false) }));
  group.add(part(tube(2.9, 3.2, 0.4, 24), solid("#b9b0c4"), 0, 0.15, 0), ship, tower, ...beams, ring, lantern, ...signal.map(({ lamp }) => lamp));
  return {
    group,
    step(lift, burn, gold, clock, still, phase) {
      signal.forEach((one) => { one.lamp.visible = one.phase === phase && (phase !== "go" || still || Math.sin(clock * 9) > -0.2); });
      ship.rotation.z = phase === "held" ? 0.14 : 0;
      ship.position.y = lift + 0.3;
      ship.visible = lift < 900;
      flame.visible = burn > 0.01;
      flame.scale.set(1, burn * (still ? 1 : 0.85 + Math.sin(clock * 41) * 0.15), 1);
      const on = gold === "beacon";
      light.opacity = still ? 0.34 : 0.3 + Math.sin(clock * 1.6) * 0.05;
      beams.forEach((beam, i) => {
        beam.visible = on;
        beam.rotation.z = (i ? -1 : 1) * (0.42 + (still ? 0 : Math.sin(clock * 0.5) * 0.08));
      });
      ring.visible = on;
      lantern.visible = gold === "lantern";
    }
  };
}

/** A goal that was reached, for good: an obelisk in the project's own color. The newest is the tallest. */
export function makeMonument(accent: string, newest: boolean): THREE.Group {
  const group = new THREE.Group();
  const paint = solid(accent, { roughness: 0.45 });
  const white = solid(WHITE);
  const height = newest ? 6.4 : 4.2;
  const shaft = part(tube(0.42, 0.72, height, 4), white, 0, 0.7 + height / 2, 0);
  const tip = part(tube(0.01, 0.42, 0.8, 4), paint, 0, 1.1 + height, 0);
  const halo = part(new THREE.TorusGeometry(newest ? 1.15 : 0.85, 0.13, 8, 28), paint, 0, 0.7 + height * 0.72, 0);
  for (const one of [shaft, tip]) one.rotation.y = Math.PI / 4;
  group.add(part(box(2.6, 0.4, 2.6), white, 0, 0.2, 0), part(box(1.9, 0.4, 1.9), paint, 0, 0.55, 0), shaft, tip, halo);
  return group;
}

/** A release customers have: a satellite over its project. */
export function makeSatellite(accent: string): THREE.Group {
  const group = new THREE.Group();
  const glass = solid("#31508f", { roughness: 0.25, metalness: 0.4 });
  group.add(part(box(1, 1, 1.3), solid(WHITE), 0, 0, 0, false), part(box(1.04, 0.24, 1.34), solid(accent), 0, 0.1, 0, false), part(tube(0.5, 0.1, 0.35, 12), solid(WHITE), 0, -0.75, 0, false), part(ball(0.2), glow(CYAN, 2.4), 0, 0.68, 0, false));
  for (const side of [1, -1]) group.add(part(box(2.3, 0.07, 1), glass, side * 1.9, 0, 0, false));
  return group;
}

/** A project's own mark, standing over its site when it is seen from high up. The same size however far it is. */
export function makePin(sign: (context: CanvasRenderingContext2D, size: number) => void): THREE.Sprite {
  const pin = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc(sign), transparent: true, sizeAttenuation: false, depthTest: false, fog: false, toneMapped: false }));
  pin.renderOrder = 6;
  return pin;
}

// ---- the beacon

export interface Beacon {
  group: THREE.Group;
  step(want: "off" | "lantern" | "beacon", clock: number, dt: number, night: number, close: boolean, still: boolean): void;
}

/** Gold, and only for the operator: a beam while something needs them, a small lantern once they put it off. */
export function makeBeacon(): Beacon {
  const group = new THREE.Group();
  const fade = rising();
  const light = (extra: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, fog: false, ...extra });
  const beams = [0.22, 0.75].map((r) => part(new THREE.CylinderGeometry(r * 1.9, r, 26, 20, 1, true), light({ map: fade }), 0, 13, 0, false));
  const rings = [0, 0.5].map((offset) => {
    const ring = part(new THREE.RingGeometry(0.93, 1, 48), light({}), 0, 0.5, 0, false);
    ring.rotation.x = -Math.PI / 2;
    ring.userData.offset = offset;
    return ring;
  });
  const lamp = new THREE.PointLight(GOLD, 0, 9, 1.4);
  lamp.position.y = 2.6;
  const lantern = part(new THREE.OctahedronGeometry(0.34), glow(GOLD, 2.2), 0, 3.4, 0, false);
  group.add(...beams, ...rings, lamp, lantern);
  let power = 0;
  return {
    group,
    step(want, clock, dt, night, close, still) {
      const wanted = want === "beacon" ? 1 : 0;
      power = still || dt > 1 ? wanted : THREE.MathUtils.lerp(power, wanted, Math.min(1, dt * 2.5));
      group.visible = want !== "off" || power > 0.01;
      const pulse = still ? 1 : 0.86 + Math.sin(clock * 1.6) * 0.14;
      beams.forEach((beam, i) => {
        beam.visible = power > 0.01;
        (beam.material as THREE.MeshBasicMaterial).opacity = (i ? 0.42 : 0.95) * power * pulse * (close ? 0.35 : 1);
      });
      rings.forEach((ring) => {
        const out = still ? 0.4 + (ring.userData.offset as number) : (clock * 0.3 + (ring.userData.offset as number)) % 1;
        ring.visible = power > 0.01;
        ring.scale.setScalar(1.5 + out * 2.3);
        (ring.material as THREE.MeshBasicMaterial).opacity = (still ? 0.5 : (1 - out) * 0.8) * power;
      });
      lamp.intensity = (14 * power + (want === "lantern" ? 1.2 : 0)) * (0.6 + night) * pulse;
      lantern.visible = want === "lantern";
    }
  };
}

// ---- dust, smoke and sparks

interface PuffLook {
  color: string;
  life: number;
  rise: number;
  from: number;
  to: number;
  alpha: number;
  spread?: number;
  fall?: number;
}

export class Puffs {
  readonly group = new THREE.Group();
  private readonly live: { sprite: THREE.Sprite; look: PuffLook | null; age: number; speed: THREE.Vector3 }[];
  private next = 0;

  constructor(count: number) {
    this.live = Array.from({ length: count }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(), transparent: true, depthWrite: false }));
      sprite.visible = false;
      this.group.add(sprite);
      return { sprite, look: null, age: 0, speed: new THREE.Vector3() };
    });
  }

  add(x: number, y: number, z: number, look: PuffLook) {
    const puff = this.live[(this.next = (this.next + 1) % this.live.length)];
    const spread = look.spread ?? 0.4;
    puff.look = look;
    puff.age = 0;
    puff.speed.set((Math.random() - 0.5) * spread, look.rise, (Math.random() - 0.5) * spread);
    puff.sprite.position.set(x, y, z);
    puff.sprite.material.color.set(look.color);
    puff.sprite.visible = true;
  }

  step(dt: number) {
    for (const puff of this.live) {
      if (!puff.look) continue;
      puff.age += dt;
      const k = puff.age / puff.look.life;
      if (k >= 1) {
        puff.look = null;
        puff.sprite.visible = false;
        continue;
      }
      puff.speed.y -= (puff.look.fall ?? 0) * dt;
      puff.sprite.position.addScaledVector(puff.speed, dt);
      puff.sprite.scale.setScalar(THREE.MathUtils.lerp(puff.look.from, puff.look.to, k));
      puff.sprite.material.opacity = puff.look.alpha * (1 - k) * Math.min(1, k * 8);
    }
  }
}
