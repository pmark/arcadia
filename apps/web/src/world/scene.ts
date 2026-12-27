/**
 * The rover world's drawing (docs/design/zen/rover-world.md). It draws the
 * facts it is given (views/world.ts) and decides nothing, reads nothing and
 * sends nothing. three.js comes with this module, which only views/World.tsx
 * loads, and only once the world is on.
 */
import * as THREE from "three";
import type { Brand } from "../contract/operator.ts";
import { altitude, nightAt, phaseSince } from "../sky/sol-phase.ts";
import { inTrouble, type Rover, type World } from "../views/world.ts";
import { CRATERS, FEATURE_REACH, featureAt, groundAt, makeTrail, PLAIN, plainAt, roomFor, TALL, TAP_RADIUS, tapRadii, WIDE, type Feature, type Trail } from "./ground.ts";
import { makeBeacon, makeBot, makeHome, makeLandmark, makeRover, makeStorm, makeWish, Puffs, type Beacon, type RoverModel } from "./models.ts";
import { Weather } from "./weather.ts";

export interface SceneOptions {
  still: boolean;
  onPick: (slug: string | null) => void;
  /** The operator took hold of the view. */
  onTouch: () => void;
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
  /** Its wheel tracks, from home base to where it stands. */
  tracks: THREE.Mesh;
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
/** How long the view glides from one place to the next. */
const GLIDE_S = 3.4;
/** Where the view may stand beside a rover, turned from straight behind it: the first of the clearest is taken. */
const SIDES = [0.85, -0.85, 0.35, -0.35, 1.5, -1.5];

export class RoverScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.5, 1600);
  private readonly sun = new THREE.DirectionalLight("#fff0dc", 3);
  private readonly fill = new THREE.HemisphereLight("#cfe0f5", "#6b3a55", 1);
  private readonly ground = groundMesh();
  private readonly home = makeHome();
  private readonly homeBeacon = makeBeacon();
  private readonly homeHit = hitArea(HOME, HOME_TAP);
  private readonly puffs = new Puffs(150);
  private readonly wish = makeWish();
  private readonly weather = new Weather();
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
  /** Held upright, as a phone is: the trails run deeper than wide. */
  private tall = false;
  private basePitch = 0.3;
  private readonly eye = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly fromEye = new THREE.Vector3();
  private readonly fromTarget = new THREE.Vector3();
  /** How far the present glide has come, 0 to 1. */
  private glide = 1;
  /** Which side of the rover in focus the view stands on. */
  private side = SIDES[0];

  constructor(private readonly canvas: HTMLCanvasElement, private readonly options: SceneOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    Object.assign(this.sun.shadow.camera, { left: -54, right: 54, top: 54, bottom: -54, near: 1, far: 140 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.sun, this.sun.target, this.fill, this.ground.group, this.home.group, this.homeBeacon.group, this.homeHit, this.puffs.group, this.weather.group);
    this.scene.fog = this.weather.fog;
    this.tall = canvas.clientWidth < canvas.clientHeight;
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
    if (this.gone) return;
    const looks = ({ slug, name, brand }: Rover) => JSON.stringify([slug, name, brand?.accent, brand?.mark]);
    const places = world.rovers.map(looks).join();
    const placed = this.units.map(({ rover }) => looks(rover)).join();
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

  /** Bring one rover close (home base is ""), or null for the whole plain. A rover the operator tapped answers with a hop. */
  look(slug: string | null, tapped = false) {
    if (slug && tapped && !this.options.still) {
      const unit = this.units.find((item) => item.slug === slug);
      if (unit) unit.hop = 1;
    }
    if (slug === this.focus) return;
    this.focus = slug;
    this.side = this.clearSide();
    this.yaw = 0;
    this.pitch = null;
    this.zoom = 1;
    this.fromEye.copy(this.eye);
    this.fromTarget.copy(this.target);
    this.glide = 0;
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
    const before = new Map(this.units.map((unit) => [unit.slug, unit]));
    for (const unit of this.units) {
      for (const object of [unit.model.group, unit.beacon.group, unit.storm, unit.crew, unit.hit, unit.landmark, unit.tracks, ...unit.lamps]) {
        this.scene.remove(object);
        object.traverse(free);
      }
    }
    this.units = rovers.map((rover, i) => {
      // What was here goes on where it was: how far it came, and the ground opening or closing before it.
      const was = before.get(rover.slug);
      const color = rover.brand?.accent ?? PALETTE[i % PALETTE.length];
      const trail = makeTrail(i, rovers.length, this.tall ? TALL : WIDE);
      const model = makeRover(color);
      const landmark = makeLandmark(i, color, signOf(rover.brand, rover.name));
      landmark.scale.setScalar(1.35);
      landmark.position.set(trail.end.x, groundAt(trail.end.x, trail.end.z, []) - 0.15, trail.end.z);
      const unit: Unit = { slug: rover.slug, trail, model, beacon: makeBeacon(), storm: makeStorm(), crew: new THREE.Group(), lamps: [], tracks: tracksOf(trail), hit: hitArea(rover.slug, TAP_RADIUS), landmark, rover, t: replay ? startOf(rover) : was?.t ?? placeOf(rover), feature: was?.feature ? { ...featureAt(was.feature.kind, trail, placeOf(was.rover)), k: was.feature.k } : null, hop: 0 };
      this.scene.add(model.group, unit.beacon.group, unit.storm, unit.crew, unit.hit, unit.tracks, landmark);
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
    if (unit.crew.children.length !== (rover.state === "short" ? 1 : bots) || (rover.state === "short") !== !!unit.crew.userData.wish) {
      unit.crew.children.forEach((child) => !(child instanceof THREE.Sprite) && child.traverse(free));
      unit.crew.clear();
      unit.crew.userData.wish = rover.state === "short";
      for (let i = 0; i < bots; i++) unit.crew.add(makeBot());
      if (rover.state === "short") unit.crew.add(wishFor(this.wish));
    }
    const kind = rover.state === "crevasse" || rover.state === "hill" ? rover.state : null;
    if (kind && (unit.feature?.kind !== kind || before.done !== rover.done || before.total !== rover.total)) {
      // Moved on but still stuck: the same trouble, already open, at the new place.
      const open = unit.feature?.kind === kind ? unit.feature.k : 0;
      unit.feature = { ...featureAt(kind, unit.trail, placeOf(rover)), k: open };
    }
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
    if (this.gone) return;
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
    if (this.gone || !this.world || !this.canvas.clientWidth) return;
    const jump = dt > 1;
    if (!jump) this.clock += dt;
    const night = this.light(jump ? 1000 : dt);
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
    this.units.forEach((unit, i) => this.drive(unit, i, jump ? 1000 : dt, night));
    // Tap areas never overlap, however many rovers stand close together.
    const radii = tapRadii(this.units.map(({ hit }) => hit.position), this.world.home ? HOME_TAP : null);
    this.units.forEach(({ hit }, i) => hit.scale.setScalar(radii[i] / TAP_RADIUS));
    this.home.step(this.clock, night);
    const home = this.world.home;
    this.homeBeacon.group.position.set(0, 0.4, 0);
    this.homeBeacon.step(home ? (home.later ? "lantern" : "beacon") : "off", this.clock, dt, night, false, this.options.still);
    this.puffs.step(jump ? 1000 : dt);
    this.frameCamera(jump ? 1000 : dt);
    this.renderer.render(this.scene, this.camera);
  }

  /** The sky behind is Arcadia's own (sky/): the world only borrows its hour. */
  private light(dt: number): number {
    let started = Date.now();
    try {
      started = Number(sessionStorage.getItem("sol-start")) || started;
    } catch {
      // Storage off: the sky opens at night, and so does this.
    }
    const phase = phaseSince(Math.max(0, Date.now() - started), matchMedia("(prefers-reduced-motion: reduce)").matches);
    const night = nightAt(phase);
    const scheme = this.canvas.closest<HTMLElement>("[data-scheme]")?.dataset.scheme;
    const dark = scheme ? scheme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    const troubles = this.units.filter(({ rover }) => inTrouble(rover)).slice(0, 5).map(({ trail }) => ({ x: trail.end.x * 1.45, z: trail.end.z * 1.45 }));
    this.weather.step({ dust: this.world?.weather.dust ?? 0, troubles, phase, dark, clock: this.clock, dt, still: this.options.still, around: this.target });
    const dust = this.weather.now;
    const low = 1 - smooth(Math.abs(altitude(phase)), 0.05, 0.5);
    const side = 2 * Math.PI * (phase - 0.5);
    this.sun.position.set(Math.sin(side) * 42 * (1 - night) - 14, 30, 22);
    this.sun.color.set("#fff0dc").lerp(new THREE.Color("#ffab7d"), low * (1 - night)).lerp(new THREE.Color("#a9b8ff"), night);
    this.sun.intensity = lerp(3, 1.5, night) * (1 - 0.55 * dust);
    this.fill.color.set("#cfe0f5").lerp(new THREE.Color("#6d78cf"), night);
    this.fill.intensity = lerp(1, 1.25, night) * (1 + 0.25 * dust);
    return night;
  }

  private drive(unit: Unit, order: number, dt: number, night: number) {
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
    const scale = ROVER_SCALE;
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
    (unit.tracks.geometry).setDrawRange(0, Math.floor(clamp(unit.t, 0, 1) * TRACK_PARTS) * 12);
    unit.hit.position.set(here.x, here.y + 1, here.z);
  }

  /** Low over the plain, so the horizon is always there. A slow sway and never an orbit, so each project stays where the operator left it. */
  private frameCamera(dt: number) {
    const { tall } = this;
    const unit = this.focus ? this.units.find(({ slug }) => slug === this.focus) : undefined;
    const near = unit ? unit.model.group.position : this.focus === HOME ? this.home.group.position : null;
    const heading = unit?.trail.at(unit.t);
    // Beside the rover and a little behind it: its goal ahead, the plain beyond.
    const facing = heading ? Math.atan2(-heading.dx, -heading.dz) + this.side : 0;
    this.basePitch = near ? (tall ? 0.2 : 0.17) : tall ? 0.27 : 0.19;
    const pitch = this.pitch ?? this.basePitch;
    const distance = (near ? this.closeness() : (tall ? 86 : 74) * (1 + (roomFor(this.units.length) - 1) * 0.6)) * this.zoom;
    const yaw = facing + this.yaw + (this.options.still || this.dragging ? 0 : Math.sin(this.clock * 0.11) * 0.1);
    const to = near ? new THREE.Vector3(near.x, near.y + (tall ? 1 : 1.8), near.z) : new THREE.Vector3(0, tall ? 0 : 3, 0);
    const eye = new THREE.Vector3(to.x + Math.sin(yaw) * Math.cos(pitch) * distance, to.y + Math.sin(pitch) * distance, to.z + Math.cos(yaw) * Math.cos(pitch) * distance);
    this.glide = dt > 1 ? 1 : Math.min(1, this.glide + dt / GLIDE_S);
    const k = smooth(this.glide, 0, 1);
    this.eye.lerpVectors(this.fromEye, eye, k);
    this.target.lerpVectors(this.fromTarget, to, k);
    this.eye.y = Math.max(this.eye.y, groundAt(this.eye.x, this.eye.z, []) + 1.6);
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.target);
  }

  private closeness = () => (this.tall ? 25 : 19);

  /** The side from which nothing of another project's stands in the way. */
  private clearSide(): number {
    const unit = this.units.find(({ slug }) => slug === this.focus);
    if (!unit) return SIDES[0];
    const { x, z, dx, dz } = unit.trail.at(placeOf(unit.rover));
    const others = [...this.units.filter((other) => other !== unit).flatMap(({ trail, rover }) => [trail.at(placeOf(rover)), trail.end]), { x: 0, z: 0 }];
    const room = (side: number) => {
      const yaw = Math.atan2(-dx, -dz) + side;
      return Math.min(6, ...others.flatMap((other) => [0.35, 0.6, 0.85, 1.05].map((k) => Math.hypot(x + Math.sin(yaw) * this.closeness() * k - other.x, z + Math.cos(yaw) * this.closeness() * k - other.z))));
    };
    return SIDES.reduce((best, side) => (room(side) > room(best) + 0.5 ? side : best));
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const tall = width < height;
    this.camera.fov = tall ? 54 : 38;
    this.camera.updateProjectionMatrix();
    this.glide = 1;
    if (tall !== this.tall) {
      this.tall = tall;
      if (this.world) {
        const { rovers } = this.world;
        this.place(rovers, false);
        this.units.forEach((unit, i) => this.fit(unit, rovers[i]));
        this.shape();
      }
    }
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
      this.zoom = clamp(this.zoom * by, 0.4, 1.6);
      redraw();
    };
    this.listen(this.canvas, "pointerdown", (raw) => {
      const event = raw as PointerEvent;
      this.options.onTouch();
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
      this.pitch = clamp((this.pitch ?? this.basePitch) + dy * 0.004, 0.06, 1.25);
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
      this.options.onTouch();
      closer(Math.exp((raw as WheelEvent).deltaY * 0.0012));
    }, { passive: false });
  }
}

/** How large a rover stands on the plain, and how finely its tracks are laid. */
const ROVER_SCALE = 1.3;
const TRACK_PARTS = 90;

/** Two wheel tracks along a trail; how much of them shows is how far the rover came. */
function tracksOf(trail: Trail): THREE.Mesh {
  const points: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= TRACK_PARTS; i++) {
    const { x, z, dx, dz } = trail.at(i / TRACK_PARTS);
    for (const side of [-1.32, -0.88, 0.88, 1.32]) {
      const [px, pz] = [x - dz * side, z + dx * side];
      points.push(px, plainAt(px, pz) + 0.07, pz);
    }
    if (i < TRACK_PARTS) for (const a of [i * 4, i * 4 + 2]) index.push(a, a + 1, a + 4, a + 1, a + 5, a + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: "#5d2a3d", transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
  mesh.renderOrder = -1;
  return mesh;
}

function free(object: THREE.Object3D) {
  if (object instanceof THREE.Sprite) {
    object.material.map?.dispose();
    object.material.dispose();
  }
  if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
  (object.geometry as THREE.BufferGeometry).dispose();
  const material = object.material as THREE.Material | THREE.Material[];
  (Array.isArray(material) ? material : [material]).forEach((one) => {
    if (one instanceof THREE.MeshBasicMaterial) one.map?.dispose();
    one.dispose();
  });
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

/** The plain, out to the horizon: fine where the projects are, coarser the farther off it is. */
function groundMesh() {
  const SEGMENTS = 360;
  const radii = [0];
  for (let r = 0; r < PLAIN; ) radii.push((r = r < 52 ? r + 0.34 : r < 230 ? r * 1.03 : r * 1.1));
  const group = new THREE.Group();
  const count = radii.length * SEGMENTS;
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const color = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  // Flat shading ignores normals, but shadows need one to push away from the surface.
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3);
  const index: number[] = [];
  for (let i = 0; i < radii.length - 1; i++) {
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
  surface.receiveShadow = true;
  surface.frustumCulled = false;
  const [low, middle, high, pit, ice, far, mixed] = ["#96495a", "#c9756a", "#e9ab89", "#2a1236", "#efe3e6", "#a8606a", "#000"].map((value) => new THREE.Color(value));
  const paint = (n: number, x: number, z: number, features: readonly Feature[]) => {
    const flat = plainAt(x, z);
    const y = features.length ? groundAt(x, z, features) : flat;
    // Old lava flows, a little darker and lighter, wider than any one project.
    const flow = Math.sin(x * 0.041 + Math.sin(z * 0.03) * 2.2) + Math.sin(z * 0.067 + x * 0.018 + 2) * 0.7;
    mixed.copy(middle).lerp(high, smooth(flow, 0, 1.6) * 0.75).lerp(low, smooth(-flow, 0.2, 1.7) * 0.6);
    mixed.lerp(far, smooth(flat, 6, 30) * 0.8);
    for (const crater of CRATERS) mixed.lerp(ice, 0.8 * smooth(1 - Math.hypot(x - crater.x, z - crater.z) / crater.r, 0.2, 0.55));
    mixed.lerp(high, smooth(y - flat, 0.4, 3) * 0.8).lerp(pit, smooth(flat - y, 0.5, 2));
    position.setXYZ(n, x, y, z);
    color.setXYZ(n, mixed.r, mixed.g, mixed.b);
  };
  const spot = (n: number): [number, number] => {
    const r = radii[Math.floor(n / SEGMENTS)];
    const angle = ((n % SEGMENTS) / SEGMENTS) * Math.PI * 2;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  };
  for (let n = 0; n < count; n++) paint(n, ...spot(n), []);
  /** Only the land near what opened, closed or moved is drawn anew. */
  let shaped: readonly { x: number; z: number }[] = [];
  const shape = (features: readonly Feature[]) => {
    const near = [...shaped, ...features];
    if (!near.length) return;
    const fine = radii.findIndex((r) => r > 60) * SEGMENTS;
    for (let n = 0; n < fine; n++) {
      const x = position.getX(n);
      const z = position.getZ(n);
      if (near.some((one) => Math.abs(one.x - x) <= FEATURE_REACH && Math.abs(one.z - z) <= FEATURE_REACH)) paint(n, x, z, features);
    }
    shaped = features.map(({ x, z }) => ({ x, z }));
    position.needsUpdate = color.needsUpdate = true;
  };

  const STONES = 130;
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: "#a35c62", flatShading: true }), STONES);
  stones.castShadow = stones.receiveShadow = true;
  stones.frustumCulled = false;
  group.add(surface, stones);
  const chance = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const scatter = (trails: readonly Trail[]) => {
    const place = new THREE.Object3D();
    let n = 0;
    for (let i = 0; n < STONES && i < 1500; i++) {
      const angle = chance(i) * Math.PI * 2;
      const r = lerp(8, 150, chance(i + 900) ** 1.4);
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (trails.some((trail) => trail.near(x, z, 3))) continue;
      const size = (0.1 + chance(i + 55) ** 4 * 0.8) * (1 + r / 70);
      place.position.set(x, plainAt(x, z) + size * 0.2, z);
      place.rotation.set(i, i * 2, i * 3);
      place.scale.set(size, size * 0.7, size);
      place.updateMatrix();
      stones.setMatrixAt(n++, place.matrix);
    }
    stones.count = n;
    stones.instanceMatrix.needsUpdate = true;
  };
  return { group, shape, scatter };
}
