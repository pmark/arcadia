/**
 * The air over the plain (docs/design/zen/rover-world.md, "The weather"). It
 * is given one number, how dusty it is, and one place for each project in
 * trouble; views/world.ts decides both. Haze also hides where the land ends.
 */
import * as THREE from "three";
import { mix, nightAt, skyAt, type RGB } from "../sky/sol-phase.ts";
import { dot, picture } from "./models.ts";

const lerp = THREE.MathUtils.lerp;
const DUST_DAY: RGB = [205, 140, 102];
const DUST_NIGHT: RGB = [92, 66, 84];
/** The box of air that moves with the view. */
const AIR = { x: 90, y: 15, z: 90 };
/** How far off the haze on the horizon stands. */
const BAND = 8400;
const wrap = (value: number, size: number) => ((value % size) + size) % size;

export class Weather {
  readonly group = new THREE.Group();
  readonly fog = new THREE.Fog("#000", 100, 900);
  /** How dusty it looks now; it drifts to what it is told. */
  now = 0;
  private readonly band: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  private readonly grains: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly clouds: THREE.Sprite[];
  private readonly devils: THREE.Group[] = [];

  constructor() {
    const map = picture(128, (context) => {
      const up = context.createLinearGradient(0, 128, 0, 0);
      up.addColorStop(0, "rgba(255,255,255,1)");
      up.addColorStop(0.3, "rgba(255,255,255,1)");
      up.addColorStop(0.55, "rgba(255,255,255,.45)");
      up.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = up;
      context.fillRect(0, 0, 128, 128);
    });
    this.band = new THREE.Mesh(new THREE.CylinderGeometry(BAND, BAND, 1, 48, 1, true), new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    this.band.renderOrder = -2;
    this.band.frustumCulled = false;
    const spots = new Float32Array(420 * 3).map((_, i) => Math.random() * [AIR.x, AIR.y, AIR.z][i % 3]);
    const air = new THREE.BufferGeometry();
    air.setAttribute("position", new THREE.BufferAttribute(spots, 3));
    this.grains = new THREE.Points(air, new THREE.PointsMaterial({ map: dot(), size: 0.34, transparent: true, depthWrite: false, fog: false }));
    this.grains.frustumCulled = false;
    this.clouds = Array.from({ length: 12 }, () => {
      const cloud = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(), transparent: true, depthWrite: false, fog: false }));
      return cloud;
    });
    this.group.add(this.band, this.grains, ...this.clouds);
  }

  /** `phase` and `dark` are the sky's own (sky/), so the haze is the color of the horizon behind it. */
  step({ dust, troubles, phase, dark, clock, dt, still, around, high }: { dust: number; troubles: readonly { x: number; z: number }[]; phase: number; dark: boolean; clock: number; dt: number; still: boolean; around: THREE.Vector3; /** How far up the view is, 0 at a site to 1 over the whole plain. */ high: number }) {
    this.now = still || dt > 1 ? dust : lerp(this.now, dust, 1 - Math.exp(-dt * 0.7));
    const d = this.now;
    const horizon = mix(skyAt(phase, dark)[2], mix(DUST_DAY, DUST_NIGHT, nightAt(phase)), Math.min(1, d * 1.25));
    this.fog.color.setRGB(horizon[0] / 255, horizon[1] / 255, horizon[2] / 255, THREE.SRGBColorSpace);
    const reach = 1 + 3 * high;
    this.fog.near = lerp(260, 34, Math.sqrt(d)) * reach;
    this.fog.far = lerp(4600, 340, Math.sqrt(d)) * reach;
    const height = lerp(0.2, 0.9, d) * BAND;
    this.band.material.color.copy(this.fog.color);
    this.band.scale.y = height;
    this.band.position.set(around.x, height * 0.2, around.z);
    const color = this.fog.color.clone().lerp(new THREE.Color("#ffd9bd"), 0.35);
    this.grains.visible = d > 0.02 && high < 0.6;
    this.grains.material.color.copy(color);
    this.grains.material.opacity = Math.min(0.85, d * 1.1) * (1 - high);
    const at = this.grains.geometry.getAttribute("position") as THREE.BufferAttribute;
    const blow = still || dt > 1 ? 0 : dt * (3 + 15 * d);
    for (let i = 0; i < at.count; i++) at.setXYZ(i, wrap(at.getX(i) + blow * (0.7 + (i % 5) * 0.12), AIR.x), at.getY(i), wrap(at.getZ(i) + blow * 0.3, AIR.z));
    at.needsUpdate = blow > 0;
    this.grains.position.set(around.x - AIR.x / 2, 0, around.z - AIR.z / 2);
    this.clouds.forEach((cloud, i) => {
      cloud.visible = d > 0.02;
      cloud.material.color.copy(color);
      cloud.material.opacity = 0.3 * d;
      const wide = 1 + 9 * high;
      cloud.scale.set((46 + (i % 4) * 9) * wide, (15 + (i % 3) * 5) * wide, 1);
      cloud.position.set(around.x + (wrap(i * 47 + clock * (2 + 7 * d), 180) - 90) * wide, (4 + (i % 4) * 2.4) * wide, around.z + (((i * 31) % 110) - 60) * wide);
    });
    while (this.devils.length > troubles.length) {
      const devil = this.devils.pop()!;
      this.group.remove(devil);
      devil.children.forEach((child) => (child as THREE.Sprite).material.dispose());
    }
    while (this.devils.length < troubles.length) {
      const devil = makeDevil();
      this.devils.push(devil);
      this.group.add(devil);
    }
    this.devils.forEach((devil, i) => {
      const t = still ? i : clock * 0.09 + i * 2;
      devil.scale.setScalar(1 + 4.5 * high);
      devil.position.set(troubles[i].x + Math.sin(t) * 5, 0, troubles[i].z + Math.cos(t * 1.3) * 5);
      devil.children.forEach((child, n) => {
        const k = n / devil.children.length;
        const turn = n * 1.9 + (still ? 0 : clock * (4 - 2 * k));
        const lean = still ? 0 : Math.sin(clock * 0.5 + k * 2 + i) * 2 * k;
        child.position.set(Math.cos(turn) * (0.3 + k * 1.5) + lean, 0.5 + k * 17, Math.sin(turn) * (0.3 + k * 1.5));
        (child as THREE.Sprite).material.color.copy(color);
      });
    });
  }
}

/** A dust devil: a narrow foot and a wide top. */
function makeDevil(): THREE.Group {
  const group = new THREE.Group();
  for (let i = 0; i < 22; i++) {
    const k = i / 22;
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(), transparent: true, depthWrite: false, opacity: 0.5 - 0.32 * k }));
    puff.scale.setScalar(1.6 + k * 4.4);
    group.add(puff);
  }
  return group;
}
