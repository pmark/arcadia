/**
 * The rover world's drawing (docs/design/zen/rover-world.md). It draws the
 * facts it is given (views/world.ts) and decides nothing, reads nothing and
 * sends nothing. three.js comes with this module, which only views/World.tsx
 * loads, and only once the world is on.
 */
import * as THREE from "three";
import type { Brand } from "../contract/operator.ts";
import { altitude, nightAt, phaseSince } from "../sky/sol-phase.ts";
import type { Rover, World } from "../views/world.ts";
import { edgeAt, featureAt, groundAt, makeTrail, RADIUS, TAP_RADIUS, tapRadii, type Feature, type Trail } from "./ground.ts";
import { makeBeacon, makeBot, makeHome, makeLandmark, makeRover, makeStorm, makeWish, Puffs, type Beacon, type RoverModel } from "./models.ts";

export interface SceneOptions {
  still: boolean;
  onPick: (slug: string | null) => void;
  /** Drawing stopped for good: the page shows the details instead. */
  onFail: () => void;
}

interface Unit {
  slug: string;
  trail: Trail;
  model: RoverModel;
  beacon: Beacon;
  storm: THREE.Group;
  crew: THREE.Group;
  lamps: THREE.Mesh[];
  hit: THREE.Mesh;
  landmark: THREE.Group;
  rover: Rover;
  /** Where it stands on its trail, 0 to 1; it drives toward its goal. */
  t: number;
  feature: Feature | null;
  hop: number;
}

const HOME = "";
/** Home base's tap area, around the middle of the world. */
const HOME_TAP = 3.6;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
/** Trail position after `n` of `total` steps. */
const along = (n: number, total: number) => 0.04 + 0.94 * (n / total);
/** A project with no goal waits partway along a trail with no lamps; one that reached its goal stands at its landmark. */
const NO_GOAL = 0.35;
const placeOf = (rover: Rover) => (rover.total > 0 ? along(rover.done, rover.total) : rover.state === "arrived" ? 0.98 : NO_GOAL);
const startOf = (rover: Rover) => (rover.total > 0 ? along(rover.from, rover.total) : rover.justArrived ? NO_GOAL : placeOf(rover));
const PALETTE = ["#ff7d5e", "#5fd0b5", "#a98bff", "#6cb4ff", "#c5d86d", "#ff9fc0", "#f0b46a"];
const DUST = "#f0c3ad";

export class RoverScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 300);
  private readonly sun = new THREE.DirectionalLight("#fff0dc", 3);
  private readonly fill = new THREE.HemisphereLight("#cfe0f5", "#6b3a55", 1);
  private readonly ground = groundMesh();
  private readonly home = makeHome();
  private readonly homeBeacon = makeBeacon();
  private readonly homeHit = hitArea(HOME, HOME_TAP);
  private readonly puffs = new Puffs(150);
  private readonly wish = makeWish();
  private readonly observer: ResizeObserver;
  private readonly undo: (() => void)[] = [];
  private units: Unit[] = [];
  private world: World | null = null;
  private frame = 0;
  private gone = false;
  private last = 0;
  private clock = 0;
  private focus: string | null = null;
  private yaw = 0;
  private pitch: number | null = null;
  private zoom = 1;
  private dragging = false;
  private readonly at = { x: 0, y: 0, z: 0, distance: 0 };

  constructor(private readonly canvas: HTMLCanvasElement, private readonly options: SceneOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    Object.assign(this.sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 100 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.sun, this.sun.target, this.fill, this.ground.group, this.home.group, this.homeBeacon.group, this.homeHit, this.puffs.group);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.listen(canvas, "webglcontextlost", (event) => {
      event.preventDefault();
      this.fail();
    });
    this.listen(document, "visibilitychange", () => this.run());
    this.touch();
  }

  /** The newest facts. The first ones start from where the operator left off, and drive to now. */
  update(world: World, replay: boolean) {
    const places = world.rovers.map(({ slug, brand }) => `${slug}:${brand?.accent ?? ""}`).join("\n");
    const placed = this.units.map(({ slug, rover }) => `${slug}:${rover.brand?.accent ?? ""}`).join("\n");
    this.world = world;
    if (places !== placed) this.place(world.rovers, replay && !this.options.still);
    this.units.forEach((unit, i) => this.fit(unit, world.rovers[i]));
    this.shape();
    this.home.pads(world.rovers.reduce((n, rover) => n + rover.bots, 0));
    this.run();
  }

  /** What the operator last saw, at once: the next update then shows what changed, such as the ground closing. */
  restore(world: World) {
    this.update(world, false);
    this.settle();
  }

  /** Bring one rover close, or null for the whole world. */
  look(slug: string | null) {
    if (slug && slug !== this.focus && !this.options.still) {
      const unit = this.units.find((item) => item.slug === slug);
      if (unit) unit.hop = 1;
    }
    this.focus = slug;
    if (this.options.still) this.settle();
  }

  turn(by: number) {
    this.yaw += by;
    if (this.options.still) this.settle();
  }

  setStill(still: boolean) {
    this.options.still = still;
    if (still) this.settle();
    this.run();
  }

  dispose() {
    if (this.gone) return;
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.observer.disconnect();
    this.undo.forEach((off) => off());
    this.undo.length = 0;
    this.scene.traverse(free);
    this.wish.map?.dispose();
    this.wish.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // ---- building

  private place(rovers: readonly Rover[], replay: boolean) {
    for (const unit of this.units) {
      for (const object of [unit.model.group, unit.beacon.group, unit.storm, unit.crew, unit.hit, unit.landmark, ...unit.lamps]) {
        this.scene.remove(object);
        object.traverse(free);
      }
    }
    const scale = Math.min(1, Math.sqrt(6 / Math.max(1, rovers.length)));
    this.units = rovers.map((rover, i) => {
      const color = rover.brand?.accent ?? PALETTE[i % PALETTE.length];
      const trail = makeTrail(i, rovers.length);
      const model = makeRover(color);
      model.group.userData.scale = scale;
      const landmark = makeLandmark(i, color, signOf(rover.brand, rover.name));
      landmark.scale.setScalar(scale);
      landmark.position.set(trail.end.x, groundAt(trail.end.x, trail.end.z, []) - 0.15, trail.end.z);
      const unit: Unit = { slug: rover.slug, trail, model, beacon: makeBeacon(), storm: makeStorm(), crew: new THREE.Group(), lamps: [], hit: hitArea(rover.slug, TAP_RADIUS), landmark, rover, t: replay ? startOf(rover) : placeOf(rover), feature: null, hop: 0 };
      this.scene.add(model.group, unit.beacon.group, unit.storm, unit.crew, unit.hit, landmark);
      return unit;
    });
    this.ground.scatter(this.units.map(({ trail }) => trail));
  }

  private fit(unit: Unit, rover: Rover) {
    const before = unit.rover;
    unit.rover = rover;
    if (before.total !== rover.total || unit.lamps.length !== rover.total) {
      unit.lamps.forEach((lamp) => {
        this.scene.remove(lamp);
        free(lamp);
      });
      unit.lamps = Array.from({ length: rover.total }, (_, i) => {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ color: "#f4eee6", emissive: unit.model.color, emissiveIntensity: 0 }));
        lamp.userData.t = along(i + 1, rover.total);
        this.scene.add(lamp);
        return lamp;
      });
    }
    const bots = rover.state === "short" ? 0 : Math.min(rover.bots, 6);
    if (unit.crew.children.length !== bots || (rover.state === "short") !== !!unit.crew.userData.wish) {
      unit.crew.children.forEach((child) => !(child instanceof THREE.Sprite) && child.traverse(free));
      unit.crew.clear();
      unit.crew.userData.wish = rover.state === "short";
      for (let i = 0; i < bots; i++) unit.crew.add(makeBot());
      if (rover.state === "short") unit.crew.add(wishFor(this.wish));
    }
    const kind = rover.state === "crevasse" || rover.state === "hill" ? rover.state : null;
    if (kind && (unit.feature?.kind !== kind || before.done !== rover.done || before.total !== rover.total)) unit.feature = featureAt(kind, unit.trail, placeOf(rover));
  }

  private features = () => this.units.flatMap(({ feature }) => (feature && feature.k > 0 ? [feature] : []));

  private shape() {
    this.ground.shape(this.features());
    for (const { lamps, trail } of this.units) {
      for (const lamp of lamps) {
        const spot = trail.at(lamp.userData.t as number);
        lamp.position.set(spot.x, groundAt(spot.x, spot.z, this.features()) + 0.14, spot.z);
      }
    }
  }

  // ---- drawing

  /** Frames only while there is something to see: none hidden, none paused. */
  private run() {
    if (document.hidden || this.options.still || !this.world) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      if (this.world && !document.hidden) this.settle();
      return;
    }
    if (this.frame) return;
    this.last = performance.now();
    const next = (now: number) => {
      this.frame = requestAnimationFrame(next);
      this.guard(() => this.step(Math.min(0.05, (now - this.last) / 1000)));
      this.last = now;
    };
    this.frame = requestAnimationFrame(next);
  }

  /** Straight to the end state, in one drawing. */
  private settle() {
    this.guard(() => this.step(1000));
  }

  private guard(draw: () => void) {
    try {
      draw();
    } catch {
      this.fail();
    }
  }

  private fail() {
    this.dispose();
    this.options.onFail();
  }

  private step(dt: number) {
    if (!this.world || !this.canvas.clientWidth) return;
    const jump = dt > 1;
    if (!jump) this.clock += dt;
    const night = this.light();
    const tall = this.canvas.clientWidth < this.canvas.clientHeight;
    let moved = false;
    for (const unit of this.units) {
      if (!unit.feature) continue;
      const wanted = unit.rover.state === unit.feature.kind ? 1 : 0;
      if (unit.feature.k === wanted) continue;
      // The ground closes in front of the operator once their answer is in.
      unit.feature.k = jump ? wanted : clamp(unit.feature.k + Math.sign(wanted - unit.feature.k) * dt * 0.6, 0, 1);
      if (unit.feature.k === 0) unit.feature = null;
      moved = true;
    }
    if (moved) this.shape();
    this.units.forEach((unit, i) => this.drive(unit, i, jump ? 1000 : dt, night, tall));
    // Tap areas never overlap, however many rovers stand close together.
    const radii = tapRadii(this.units.map(({ hit }) => hit.position), this.world.home ? HOME_TAP : null);
    this.units.forEach(({ hit }, i) => hit.scale.setScalar(radii[i] / TAP_RADIUS));
    this.home.step(this.clock, night);
    const home = this.world.home;
    this.homeBeacon.group.position.set(0, 0.4, 0);
    this.homeBeacon.step(home ? (home.later ? "lantern" : "beacon") : "off", this.clock, dt, night, false, this.options.still);
    this.puffs.step(jump ? 1000 : dt);
    this.frameCamera(jump ? 1000 : dt, tall);
    this.renderer.render(this.scene, this.camera);
  }

  /** The sky behind is Arcadia's own (sky/): the world only borrows its hour. */
  private light(): number {
    let started = Date.now();
    try {
      started = Number(sessionStorage.getItem("sol-start")) || started;
    } catch {
      // Storage off: the sky opens at night, and so does this.
    }
    const phase = phaseSince(Math.max(0, Date.now() - started), matchMedia("(prefers-reduced-motion: reduce)").matches);
    const night = nightAt(phase);
    const low = 1 - smooth(Math.abs(altitude(phase)), 0.05, 0.5);
    const side = 2 * Math.PI * (phase - 0.5);
    this.sun.position.set(Math.sin(side) * 30 * (1 - night) - 8, 26, 14);
    this.sun.color.set("#fff0dc").lerp(new THREE.Color("#ffab7d"), low * (1 - night)).lerp(new THREE.Color("#a9b8ff"), night);
    this.sun.intensity = lerp(3, 1.5, night);
    this.fill.color.set("#cfe0f5").lerp(new THREE.Color("#6d78cf"), night);
    this.fill.intensity = lerp(1, 1.25, night);
    return night;
  }

  private drive(unit: Unit, order: number, dt: number, night: number, tall: boolean) {
    const { rover, model, trail } = unit;
    const { state } = rover;
    const jump = dt > 1;
    const still = this.options.still;
    const goal = placeOf(rover);
    const step = goal - unit.t;
    const go = jump ? step : Math.sign(step) * Math.min(Math.abs(step), dt * Math.max(0.05, Math.abs(step) * 0.6));
    unit.t += go;
    const arrived = Math.abs(goal - unit.t) < 0.004;
    const blocked = arrived && !!unit.feature && unit.feature.k > 0.5;
    const spin = state === "hill" && blocked && !still;
    const spot = trail.at(unit.t + (spin ? Math.max(0, Math.sin(this.clock * 0.9)) * 0.05 : 0));
    const features = this.features();
    const y = (x: number, z: number) => groundAt(x, z, features);
    const scale = (model.group.userData.scale as number) * (tall && !this.focus ? 1.4 : 1.12);
    const front = y(spot.x + spot.dx * 1.15, spot.z + spot.dz * 1.15);
    const back = y(spot.x - spot.dx * 1.15, spot.z - spot.dz * 1.15);
    const group = model.group;
    group.scale.setScalar(scale);
    group.position.set(spot.x, (front + back) / 2 + 0.02, spot.z);
    group.rotation.set(0, Math.atan2(-spot.dz, spot.dx), 0);
    const down = state === "crevasse" && blocked;
    const broken = state === "broken" && arrived;
    if (down) group.position.set(spot.x + spot.dx * 0.55, back - 0.35, spot.z + spot.dz * 0.55);
    group.rotateZ(down ? -0.62 : Math.atan2(front - back, 2.3));
    group.rotateX(down ? 0.12 : broken ? -0.2 : 0);
    if (unit.hop > 0) {
      unit.hop = Math.max(0, unit.hop - dt * 1.8);
      group.position.y += Math.sin(unit.hop * Math.PI) * 0.9;
    }
    const roll = (jump ? 0 : go * 26) + (spin ? dt * 7 : 0);
    const mine = rover.you && arrived;
    model.pose({ roll, broken, asleep: state === "parked", clock: this.clock + order * 2.3, still, lookAt: mine ? this.camera.position : null, watching: state === "drive" || state === "hill" });

    const here = group.position;
    if (!still && !jump) {
      const busy = state === "drive" || Math.abs(go) > 1e-4;
      if (busy && Math.random() < dt * (Math.abs(go) > 1e-4 ? 16 : 5)) this.puffs.add(here.x - spot.dx * 1.4, here.y + 0.3, here.z - spot.dz * 1.4, { color: DUST, life: 1.5, rise: 0.5, from: 0.5, to: 1.9, alpha: 0.4 });
      if (broken && Math.random() < dt * 7) this.puffs.add(here.x + spot.dx * 0.5, here.y + 1.7, here.z + spot.dz * 0.5, { color: "#35304a", life: 3.4, rise: 1.25, from: 0.9, to: 3.4, alpha: 0.75 });
      if (spin && Math.random() < dt * 14) this.puffs.add(here.x - spot.dx, here.y + 0.1, here.z - spot.dz, { color: DUST, life: 1, rise: 0.9, from: 0.3, to: 1.4, alpha: 0.5 });
      if (broken && rover.bots > 0 && Math.random() < dt * 22) this.puffs.add(here.x + (Math.random() - 0.5) * 1.6, here.y + 0.8, here.z + (Math.random() - 0.5) * 1.6, { color: "#b9f6ff", life: 0.5, rise: 2.4, from: 0.34, to: 0.05, alpha: 1, spread: 3, fall: 7 });
    }
    unit.crew.children.forEach((child, i) => {
      if (child instanceof THREE.Sprite) {
        child.position.set(here.x, here.y + 4.1 * scale * 0.8 + (still ? 0 : Math.sin(this.clock * 1.7 + order) * 0.18), here.z);
        return;
      }
      const side = i % 2 ? -1 : 1;
      const turn = i * 2.6 + 0.8;
      const behind = 0.2 + (i >> 1) * 1.3;
      const x = broken ? spot.x + Math.cos(turn) * 1.95 : spot.x - spot.dx * behind - spot.dz * side * 1.9;
      const z = broken ? spot.z + Math.sin(turn) * 1.95 : spot.z - spot.dz * behind + spot.dx * side * 1.9;
      child.position.set(x, y(x, z) + (still ? 0 : Math.abs(Math.sin(this.clock * (broken ? 6 : 3.4) + i * 1.7)) * 0.16), z);
      child.rotation.y = broken ? Math.atan2(z - spot.z, spot.x - x) : Math.atan2(-spot.dz, spot.dx);
    });
    for (const lamp of unit.lamps) {
      const lit = unit.t >= (lamp.userData.t as number) - 0.004;
      (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = lit ? 1.1 + night : 0;
      lamp.scale.setScalar(lit ? 1 : 0.5);
    }
    unit.beacon.group.position.set(here.x, here.y + 0.1, here.z);
    unit.beacon.step(mine ? (rover.later ? "lantern" : "beacon") : "off", this.clock, dt, night, !!this.focus, still);
    unit.storm.visible = state === "storm";
    if (unit.storm.visible) {
      unit.storm.position.copy(here);
      unit.storm.rotation.y = still ? 0 : this.clock * 0.4;
    }
    unit.hit.position.set(here.x, here.y + 1, here.z);
  }

  /** A slow sway and never an orbit, so each project stays where the operator left it. */
  private frameCamera(dt: number, tall: boolean) {
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
    const focused = this.focus === null ? null : this.units.find((unit) => unit.slug === this.focus)?.model.group.position ?? null;
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const whole = (tall ? 19.2 : RADIUS + 1.2) / (half * Math.min(aspect, 1.75)) * (tall ? 1 : 1.42);
    const to = focused ? { x: focused.x, y: focused.y + (tall ? -1.6 : 0), z: focused.z, distance: 27 } : { x: 0, y: tall ? 1.5 : -1.2, z: 0, distance: whole * this.zoom };
    const ease = this.at.distance === 0 || dt > 1 ? 1 : 1 - Math.exp(-dt * 2.6);
    for (const key of ["x", "y", "z", "distance"] as const) this.at[key] = lerp(this.at[key], to[key], ease);
    const yaw = this.yaw + (this.options.still || this.dragging ? 0 : Math.sin(this.clock * 0.11) * 0.13);
    const pitch = this.pitch ?? (tall ? 0.92 : 0.72);
    const { x, y, z, distance } = this.at;
    this.camera.position.set(x + Math.sin(yaw) * Math.cos(pitch) * distance, y + Math.sin(pitch) * distance, z + Math.cos(yaw) * Math.cos(pitch) * distance);
    this.camera.lookAt(x, y, z);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.at.distance = 0;
    if (this.world) this.guard(() => this.step(this.options.still ? 1000 : 0));
  }

  // ---- touch: drag to turn, pinch or scroll to come closer, tap to visit

  private listen<K extends string>(target: EventTarget, type: K, run: (event: Event) => void, options?: AddEventListenerOptions) {
    target.addEventListener(type, run, options);
    this.undo.push(() => target.removeEventListener(type, run, options));
  }

  private touch() {
    const points = new Map<number, PointerEvent>();
    const ray = new THREE.Raycaster();
    let travel = 0;
    let gap = 0;
    const picked = (event: PointerEvent): string | null => {
      const box = this.canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
      const areas = [...this.units.map(({ hit }) => hit), ...(this.world?.home ? [this.homeHit] : [])];
      return (ray.intersectObjects(areas, false)[0]?.object.userData.slug as string | undefined) ?? null;
    };
    const redraw = () => this.options.still && this.settle();
    const closer = (by: number) => {
      this.zoom = clamp(this.zoom * by, 0.45, 1.25);
      redraw();
    };
    this.listen(this.canvas, "pointerdown", (raw) => {
      const event = raw as PointerEvent;
      points.set(event.pointerId, event);
      this.canvas.setPointerCapture(event.pointerId);
      travel = points.size > 1 ? Infinity : 0;
      gap = 0;
    });
    this.listen(this.canvas, "pointermove", (raw) => {
      const event = raw as PointerEvent;
      const before = points.get(event.pointerId);
      if (!before) {
        this.canvas.style.cursor = picked(event) === null ? "grab" : "pointer";
        return;
      }
      points.set(event.pointerId, event);
      if (points.size === 2) {
        const [a, b] = [...points.values()];
        const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (gap && now) closer(gap / now);
        gap = now;
        return;
      }
      const dx = event.clientX - before.clientX;
      const dy = event.clientY - before.clientY;
      travel += Math.abs(dx) + Math.abs(dy);
      if (travel <= 6) return;
      this.dragging = true;
      this.yaw -= dx * 0.006;
      this.pitch = clamp((this.pitch ?? (this.canvas.clientWidth < this.canvas.clientHeight ? 0.92 : 0.72)) + dy * 0.004, 0.32, 1.25);
      redraw();
    });
    const lift = (raw: Event) => {
      const event = raw as PointerEvent;
      if (!points.delete(event.pointerId)) return;
      if (event.type === "pointerup" && travel <= 6) this.options.onPick(picked(event));
      if (!points.size) this.dragging = false;
    };
    this.listen(this.canvas, "pointerup", lift);
    this.listen(this.canvas, "pointercancel", lift);
    this.listen(this.canvas, "wheel", (raw) => {
      raw.preventDefault();
      closer(Math.exp((raw as WheelEvent).deltaY * 0.0012));
    }, { passive: false });
  }
}

function free(object: THREE.Object3D) {
  if (object instanceof THREE.Sprite) {
    object.material.map?.dispose();
    object.material.dispose();
  }
  if (!(object instanceof THREE.Mesh)) return;
  (object.geometry as THREE.BufferGeometry).dispose();
  const material = object.material as THREE.Material | THREE.Material[];
  (Array.isArray(material) ? material : [material]).forEach((one) => one.dispose());
}

function hitArea(slug: string, radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  mesh.userData.slug = slug;
  return mesh;
}

function wishFor(material: THREE.SpriteMaterial): THREE.Sprite {
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(3.1);
  sprite.renderOrder = 5;
  return sprite;
}

/** The project's own mark for its landmark's sign, so a place is known without a word: its emoji or path, else its initial. */
function signOf(brand: Brand | null, name: string): (context: CanvasRenderingContext2D, size: number) => void {
  return (context, size) => {
    context.fillStyle = "#2a2140";
    if (brand?.mark.kind === "path") {
      context.scale(size / 24, size / 24);
      context.fill(new Path2D(brand.mark.d), "evenodd");
      return;
    }
    context.font = `${size * 0.8}px system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(brand?.mark.kind === "emoji" ? brand.mark.value : name.slice(0, 1).toUpperCase(), size / 2, size * 0.54);
  };
}

/** The ground, the rock it floats on and the stones between the trails. */
function groundMesh() {
  const RINGS = 92;
  const SEGMENTS = 190;
  const group = new THREE.Group();
  const count = (RINGS + 1) * SEGMENTS;
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const color = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  // Flat shading ignores normals, but shadows need one to push away from the surface.
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3);
  const index: number[] = [];
  for (let i = 0; i < RINGS; i++) {
    for (let j = 0; j < SEGMENTS; j++) {
      const a = i * SEGMENTS + j;
      const b = i * SEGMENTS + ((j + 1) % SEGMENTS);
      index.push(a, b, a + SEGMENTS, b, b + SEGMENTS, a + SEGMENTS);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", color);
  geometry.setAttribute("normal", normal);
  geometry.setIndex(index);
  const surface = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide }));
  surface.receiveShadow = surface.castShadow = true;
  surface.frustumCulled = false;
  const [low, middle, high, pit, mix] = ["#8d4560", "#cf7f7a", "#f3bfa0", "#2a1236", "#000"].map((value) => new THREE.Color(value));
  const shape = (features: readonly Feature[]) => {
    for (let i = 0; i <= RINGS; i++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const angle = (j / SEGMENTS) * Math.PI * 2;
        const r = (i / RINGS) * edgeAt(angle);
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        const y = groundAt(x, z, features);
        const up = y + r * r * 0.0085;
        mix.copy(low).lerp(middle, smooth(up, -0.7, 0.1)).lerp(high, smooth(up, 0.15, 1.9)).lerp(pit, smooth(-up, 0.7, 2.1));
        position.setXYZ(i * SEGMENTS + j, x, y, z);
        color.setXYZ(i * SEGMENTS + j, mix.r, mix.g, mix.b);
      }
    }
    position.needsUpdate = color.needsUpdate = true;
  };
  shape([]);

  const rock = new THREE.ConeGeometry(RADIUS * 0.97, 11, 40, 5, true);
  const points = rock.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    const wobble = 1 + Math.sin(points.getX(i) * 2.1 + points.getZ(i) * 1.7) * 0.07;
    points.setXYZ(i, points.getX(i) * wobble, -points.getY(i), points.getZ(i) * wobble);
  }
  const under = new THREE.Mesh(rock, new THREE.MeshStandardMaterial({ color: "#6e3552", flatShading: true, side: THREE.DoubleSide }));
  under.position.y = -8.6;
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: "#a95c68", flatShading: true }), 150);
  stones.castShadow = stones.receiveShadow = true;
  group.add(surface, under, stones);
  const chance = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const scatter = (trails: readonly Trail[]) => {
    const spot = new THREE.Object3D();
    let n = 0;
    for (let i = 0; n < 150 && i < 1500; i++) {
      const angle = chance(i) * Math.PI * 2;
      const r = lerp(6.6, RADIUS - 0.6, Math.sqrt(chance(i + 900)));
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (trails.some((trail) => trail.near(x, z, 2.1))) continue;
      const size = 0.12 + chance(i + 55) ** 3 * 0.75;
      spot.position.set(x, groundAt(x, z, []) + size * 0.25, z);
      spot.rotation.set(i, i * 2, i * 3);
      spot.scale.set(size, size * 0.8, size);
      spot.updateMatrix();
      stones.setMatrixAt(n++, spot.matrix);
    }
    stones.count = n;
    stones.instanceMatrix.needsUpdate = true;
  };
  return { group, shape, scatter };
}
