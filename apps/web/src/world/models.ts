/** The rover world's things, built from simple solids: no model or picture files. Each says one fact (docs/design/zen/rover-world.md). */
import * as THREE from "three";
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

/** One agent at work. */
export function makeBot(): THREE.Group {
  const group = new THREE.Group();
  group.add(part(ball(0.42), solid(WHITE), 0, 0.62, 0), part(box(0.2, 0.18, 0.5), solid(DARK), 0.33, 0.68, 0), part(tube(0.2, 0.34, 0.2, 10), solid(GREY), 0, 0.18, 0), part(ball(0.1), glow(CYAN), 0, 1.12, 0, false));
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
  const map = picture(128, (context) => {
    context.fillStyle = "#fffaf5";
    context.beginPath();
    context.arc(64, 64, 62, 0, 7);
    context.fill();
    context.translate(28, 28);
    sign(context, 72);
  });
  const board = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true }));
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

// ---- the beacon

export interface Beacon {
  group: THREE.Group;
  step(want: "off" | "lantern" | "beacon", clock: number, dt: number, night: number, close: boolean, still: boolean): void;
}

/** Gold, and only for the operator: a beam while something needs them, a small lantern once they put it off. */
export function makeBeacon(): Beacon {
  const group = new THREE.Group();
  const fade = picture(64, (context) => {
    const up = context.createLinearGradient(0, 0, 0, 64);
    up.addColorStop(0, "rgba(255,255,255,0)");
    up.addColorStop(1, "rgba(255,255,255,1)");
    context.fillStyle = up;
    context.fillRect(0, 0, 64, 64);
  });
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
