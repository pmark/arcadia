/**
 * The rover world's drawing (docs/design/zen/rover-world.md). It draws the
 * facts it is given (views/world.ts) and decides nothing, reads nothing and
 * sends nothing. three.js comes with this module, which only views/World.tsx
 * loads, and only once the world is on.
 */
import * as THREE from "three";
import type { Brand } from "../contract/operator.ts";
import { altitude, nightAt, phaseSince } from "../sky/sol-phase.ts";
import { DUST_ON, inTrouble, linksOf, MERGE, type Pad, type Rocket, type Rover, type World } from "../views/world.ts";
import { BASE_U, chance, FEATURE_REACH, featureAt, fitDistance, flatAt, groundAt, landAt, makeLand, makeTrail, MAP_SCALE, onSite, headingOf, honorSpot, padSpot, PATCH, PLAIN, SITE, siteAt, TALL, WIDE, YARD_V, type Feature, type Land, type Trail } from "./ground.ts";
import { makeBase, makeBeacon, makeBot, makeHome, makeLandmark, makeMonument, makePin, makePlan, makeRocket, makeRover, makeSatellite, makeStorm, makeWish, Puffs, type Beacon, type RocketModel, type RoverModel } from "./models.ts";
import { Weather } from "./weather.ts";

export interface SceneOptions {
  still: boolean;
  /** A project tapped from afar, or null to go back up. */
  onPick: (slug: string | null, bot?: string) => void;
  /** A tap on nothing to go to: open ground, or the place the view is already at. */
  onPlain: () => void;
  /** The operator took hold of the view. */
  onTouch: () => void;
  /** Drawing stopped for good: the page shows the details instead. */
  onFail: () => void;
}

/** A change on a pad. `flight` is how long ago its launch was called, in seconds; null while it waits. */
interface Ship {
  key: string;
  model: RocketModel;
  flight: number | null;
  phase?: Rocket["phase"];
  /** Merged, and standing until its report calls its launch. */
  held?: boolean;
}
interface PadModel {
  group: THREE.Group;
  ships: Ship[];
  /** Fills the places a launch left free. */
  refill?: () => void;
}

/** One project's own site, far from the others. All it holds is placed from the site's own middle. */
interface Unit {
  slug: string;
  site: THREE.Group;
  ground: Ground;
  pin: THREE.Sprite;
  base: THREE.Group;
  yard: THREE.Group;
  /** What lasts: a monument for each goal reached, a satellite for each release. */
  honors: THREE.Group;
  orbit: THREE.Group;
  pad: PadModel;
  trail: Trail;
  model: RoverModel;
  beacon: Beacon;
  storm: THREE.Group;
  crew: THREE.Group;
  lamps: THREE.Mesh[];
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
/** Rockets one pad has room for, and monuments and satellites one site has. The words count them all. */
const SHIPS = 4;
const HONORS = 5;
/** A launch waits for the view to come down to it, burns, then lifts off; after this it is out of sight. */
const IGNITE_S = 1.6;
const LIFT_S = 3.2;
const GONE_S = 11;
const liftOf = (flight: number) => Math.max(0, flight - LIFT_S) ** 2.4 * 2.2;
/** Home base's tap area, in the middle of the plain. */
const HOME_TAP = 18;
/** A site's tap area. Even drawn at its largest it reaches no other site's. */
const HIT = 30;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
/** Trail position after `n` of `total` steps. */
const along = (n: number, total: number) => 0.04 + 0.94 * (n / total);
/** A project with no goal waits partway along a trail with no lamps; one that reached its goal stands at its landmark. */
const NO_GOAL = 0.35;
const placeOf = (rover: Rover) => (rover.total > 0 ? along(rover.done, rover.total) : rover.state === "arrived" ? 0.98 : NO_GOAL);
const startOf = (rover: Rover) => (rover.total > 0 ? along(rover.from, rover.total) : rover.justArrived ? NO_GOAL : placeOf(rover));
/** Robots one site has room for; the list has them all. */
const CREW = 12;
/** How far off the view stands from one part of a site. */
const PART = { base: { wide: 36, tall: 60 }, rover: { wide: 19, tall: 30 }, bot: { wide: 8, tall: 13 } };
const PALETTE = ["#ff7d5e", "#5fd0b5", "#a98bff", "#6cb4ff", "#c5d86d", "#ff9fc0", "#f0b46a"];
const DUST = "#f0c3ad";
/** How far the view reaches; more when it stands farther off. */
const REACH = 14_000;
/** How long the view glides from one place to the next. */
const GLIDE_S = 3.8;
/** And to a launch, which doesn't wait. */
const QUICK_S = 1.7;
/** How far off the view stands from a site when it is there. */
const NEAR = { wide: 70, tall: 92 };
/** Pinched out past this at a site, the view goes up to the whole plain; pinched in past the other from there, down to the site in the middle. */
const OUT = 1.6;
const IN = 0.62;
export class RoverScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 1, REACH);
  private readonly sun = new THREE.DirectionalLight("#fff0dc", 3);
  private readonly fill = new THREE.HemisphereLight("#cfe0f5", "#6b3a55", 1);
  private plain: THREE.Group | null = null;
  private readonly homeSite = new THREE.Group();
  private readonly homeGround = siteGround(0, { x: 0, z: 0 });
  private roads: THREE.Mesh[] = [];
  private linked = "";
  private land: Land = { sites: [], craters: [], cones: [] };
  private quick = false;
  private readonly home = makeHome();
  private readonly homeBeacon = makeBeacon();
  private readonly homePad: PadModel = { group: new THREE.Group(), ships: [] };
  /** Merged changes whose launch was already shown, or was before this visit. */
  private readonly flown = new Set<string>();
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
  /** What of that site: its "base", its "rover", one robot's id, or all of it. */
  private part: string | null = null;
  /** The ring under the robot in view. */
  private readonly ring = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: "#8ff0ff", toneMapped: false }));
  private yaw = 0;
  private pitch: number | null = null;
  private zoom = 1;
  /** How far up the view is: 0 at a site, 1 over the whole plain. */
  private high = 1;
  private dragging = false;
  /** Held upright, as a phone is: the trails run deeper than wide. */
  private tall = false;
  private basePitch = 0.3;
  private readonly eye = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly eyeing = new THREE.Vector3();
  private readonly fromEye = new THREE.Vector3();
  private readonly fromTarget = new THREE.Vector3();
  /** How far up the view looks, after a rocket. */
  private gaze = 0;
  /** How far the present glide has come, 0 to 1. */
  private glide = 1;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly options: SceneOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target, this.fill, this.homeSite, this.puffs.group, this.weather.group, this.ring);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.visible = false;
    this.homeSite.add(this.homeGround.mesh, this.home.group, this.homeBeacon.group, this.homePad.group, this.homeHit);
    this.home.group.scale.setScalar(2);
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
    const looks = ({ slug, name, place, brand }: Rover) => JSON.stringify([slug, name, place, brand?.accent, brand?.mark]);
    const places = world.rovers.map(looks).join();
    const placed = this.units.map(({ rover }) => looks(rover)).join();
    const first = !this.world;
    this.world = world;
    if (places !== placed || !this.plain) this.place(world.rovers, replay && !this.options.still);
    this.units.forEach((unit, i) => this.fit(unit, world.rovers[i]));
    this.units.forEach((unit) => this.shape(unit));
    // With no replay asked for, what merged earlier is over; motion off shows only that it has gone.
    const quiet = this.options.still || (first && !replay);
    // What merges while the operator is here waits for its report (liftoff).
    this.units.forEach((unit) => this.stock(unit.pad, unit.rover.pad, `#${unit.model.color.getHexString()}`, (n) => padSpot(unit.rover.place, n), quiet, !first));
    this.stock(this.homePad, world.pad, "#6cb4ff", (n) => ({ x: 9 + (n % 2) * 8, z: -7 + (n >> 1) * 8 }), quiet, !first);
    this.link(world.rovers);
    this.home.pads(world.rovers.reduce((n, rover) => n + rover.bots, 0));
    this.run();
  }

  /** Launches what merged at one project (home base is ""), now that its report is up; null launches all that still stands. */
  liftoff(slug: string | null) {
    for (const [at, pad] of [[HOME, this.homePad], ...this.units.map((unit) => [unit.slug, unit.pad])] as [string, PadModel][]) {
      if (slug !== null && slug !== at) continue;
      // One after another, so each is seen to go.
      pad.ships.filter(({ held }) => held).forEach((ship, i) => {
        ship.held = false;
        ship.flight = -1.6 * i;
      });
    }
    if (this.options.still) this.settle();
    this.run();
  }

  /** What the operator last saw, at once: the next update then shows what changed, such as the ground closing. */
  restore(world: World) {
    this.update(world, false);
    this.settle();
  }

  /** Bring one rover close (home base is ""), or null for the whole plain. A rover the operator tapped answers with a hop. */
  look(slug: string | null, tapped = false, quick = false, part: string | null = null) {
    const near = slug !== null && slug === this.focus;
    if (slug && tapped && !near && !this.options.still) {
      const unit = this.units.find((item) => item.slug === slug);
      if (unit) unit.hop = 1;
    }
    if (near && part === this.part) return;
    // From one part of a site to the next is a step, not a flight.
    this.quick = quick || near;
    this.focus = slug;
    this.part = part;
    const unit = this.units.find((one) => one.slug === slug);
    if (unit) this.staff(unit);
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
    for (const { site, pad } of this.units) {
      // A rocket goes on with its flight when the sites are laid out anew.
      site.remove(pad.group);
      this.scene.remove(site);
      site.traverse(free);
    }
    const spread = this.tall ? TALL : WIDE;
    this.units = rovers.map((rover) => {
      // What was here goes on where it was: how far it came, and the ground opening or closing before it.
      const was = before.get(rover.slug);
      const { place } = rover;
      const color = rover.brand?.accent ?? PALETTE[(place - 1) % PALETTE.length];
      const trail = makeTrail(place);
      const model = makeRover(color);
      const sign = signOf(rover.brand, rover.name);
      const landmark = makeLandmark(place - 1, color, sign);
      landmark.scale.setScalar(1.7);
      landmark.position.set(trail.end.x, flatAt(trail.end.x, trail.end.z) - 0.15, trail.end.z);
      const site = new THREE.Group();
      const middle = siteAt(place, spread);
      site.position.set(middle.x, 0, middle.z);
      const unit: Unit = { slug: rover.slug, site, ground: siteGround(place, middle, trail), pin: makePin(sign), base: new THREE.Group(), yard: new THREE.Group(), honors: new THREE.Group(), orbit: new THREE.Group(), pad: was?.pad ?? { group: new THREE.Group(), ships: [] }, trail, model, beacon: makeBeacon(), storm: makeStorm(), crew: new THREE.Group(), lamps: [], tracks: tracksOf(trail), landmark, rover, t: replay ? startOf(rover) : was?.t ?? placeOf(rover), feature: was?.feature ? { ...featureAt(was.feature.kind, trail, placeOf(was.rover)), k: was.feature.k } : null, hop: 0 };
      unit.pin.position.y = 22;
      site.add(unit.ground.mesh, unit.ground.stones!, unit.base, unit.yard, unit.honors, unit.orbit, unit.pad.group, model.group, unit.beacon.group, unit.storm, unit.crew, unit.tracks, landmark, unit.pin, hitArea(rover.slug, HIT));
      this.scene.add(site);
      return unit;
    });
    // A project that left the portfolio takes its rockets with it.
    for (const { slug, pad } of before.values()) if (!this.units.some((unit) => unit.slug === slug)) pad.group.traverse(free);
    if (this.plain) {
      this.scene.remove(this.plain);
      this.plain.traverse(free);
    }
    this.land = makeLand([{ x: 0, z: 0 }, ...this.units.map(({ site }) => ({ x: site.position.x, z: site.position.z }))]);
    this.plain = plainMesh(this.land);
    this.scene.add(this.plain);
    this.linked = "";
  }

  /** What the project has built, from the numbers it is given; made anew only when one changes. */
  private build(unit: Unit, place: number) {
    const { rover, base, yard, model } = unit;
    const { base: held, plans } = rover;
    const key = JSON.stringify([held, plans]);
    if (base.userData.key === key) return;
    base.userData.key = key;
    for (const group of [base, yard]) {
      group.traverse(free);
      group.clear();
    }
    const accent = `#${model.color.getHexString()}`;
    const middle = onSite(place, BASE_U, 0);
    const home = makeBase(accent, held);
    home.position.set(middle.x, flatAt(middle.x, middle.z), middle.z);
    home.rotation.y = -headingOf(place);
    base.add(home);
    const stand = (kind: "running" | "next" | "draft", n: number, side: number) => {
      const spot = onSite(place, -7 + n * 7.4, side * YARD_V);
      const plan = makePlan(kind, accent);
      plan.position.set(spot.x, flatAt(spot.x, spot.z), spot.z);
      plan.rotation.y = -headingOf(place);
      yard.add(plan);
    };
    const running = Math.min(3, plans.running);
    const next = Math.min(4 - running, plans.next);
    for (let i = 0; i < running; i++) stand("running", i, -1);
    for (let i = 0; i < next; i++) stand("next", running + i, -1);
    for (let i = 0; i < Math.min(3, plans.drafts); i++) stand("draft", i, 1);
  }

  /** A monument for each goal it reached and a satellite for each release customers have, from the counts it is given. */
  private honor({ rover, honors, orbit, model }: Unit, place: number) {
    const counts = [Math.min(HONORS, rover.reached?.count ?? 0), Math.min(HONORS, rover.released?.count ?? 0)];
    const key = counts.join();
    if (honors.userData.key === key) return;
    honors.userData.key = key;
    for (const group of [honors, orbit]) {
      group.traverse(free);
      group.clear();
    }
    const accent = `#${model.color.getHexString()}`;
    for (let i = 0; i < counts[0]; i++) {
      const spot = honorSpot(place, i);
      const monument = makeMonument(accent, i === 0);
      monument.position.set(spot.x, flatAt(spot.x, spot.z) - 0.1, spot.z);
      monument.rotation.y = -headingOf(place);
      honors.add(monument);
    }
    for (let i = 0; i < counts[1]; i++) orbit.add(makeSatellite(accent));
  }

  /** The rockets on one pad: those waiting, and those whose merge is news, which launch. */
  private stock(pad: PadModel, { ready, landed }: Pad, accent: string, spot: (n: number) => { x: number; z: number }, quiet: boolean, hold: boolean) {
    pad.refill = () => this.stock(pad, { ready, landed }, accent, spot, quiet, hold);
    const going = pad.ships.filter((ship) => ship.flight !== null || ship.held);
    const news = landed.map(({ key }) => key).filter((key) => !this.flown.has(key));
    news.forEach((key) => this.flown.add(key));
    const fly = quiet ? [] : news.slice(0, SHIPS - going.length);
    const waiting = ready.slice(0, SHIPS - going.length - fly.length).map(({ key }) => key);
    const keep = pad.ships.filter((ship) => going.includes(ship) || waiting.includes(ship.key) || fly.includes(ship.key));
    for (const ship of pad.ships) {
      if (keep.includes(ship)) continue;
      pad.group.remove(ship.model.group);
      ship.model.group.traverse(free);
    }
    for (const key of [...waiting, ...fly]) if (!keep.some((ship) => ship.key === key)) {
      const model = makeRocket(accent);
      pad.group.add(model.group);
      keep.push({ key, model, flight: null });
    }
    pad.ships = keep;
    for (const ship of keep) ship.phase = ready.find(({ key }) => key === ship.key)?.phase;
    // One after another, so each is seen to go.
    fly.forEach((key, i) => {
      const ship = keep.find((one) => one.key === key)!;
      if (hold) ship.held = true;
      else ship.flight = -1.6 * i;
    });
    // Each stays on the pad it has; a new one takes the first that is free.
    const taken = new Set(keep.flatMap(({ model }) => (model.group.userData.pad === undefined ? [] : [model.group.userData.pad as number])));
    for (const { model } of keep) {
      if (model.group.userData.pad === undefined) {
        let n = 0;
        while (taken.has(n)) n++;
        taken.add(n);
        model.group.userData.pad = n;
      }
      const { x, z } = spot(model.group.userData.pad as number);
      model.group.position.set(x, flatAt(x, z), z);
    }
  }

  private launch(pad: PadModel, site: THREE.Group, dt: number, jump: boolean) {
    const still = this.options.still;
    const gold = this.world?.launch ? (this.world.launch.later ? "lantern" : "beacon") : "off";
    // From high up a rocket stands taller, so one waiting is seen from everywhere.
    const tall = 1 + 1.1 * this.high;
    for (const ship of [...pad.ships]) {
      if (ship.flight !== null) ship.flight = jump ? GONE_S : ship.flight + dt;
      const flight = ship.flight;
      if (flight !== null && flight >= GONE_S) {
        pad.ships = pad.ships.filter((other) => other !== ship);
        pad.group.remove(ship.model.group);
        ship.model.group.traverse(free);
        pad.refill?.();
        continue;
      }
      const { group } = ship.model;
      group.scale.setScalar(tall);
      const lift = flight === null ? 0 : liftOf(flight);
      const burn = flight === null ? 0 : smooth(flight, IGNITE_S, LIFT_S);
      ship.model.step(lift, burn, flight === null && !ship.held && !ship.phase ? gold : "off", this.clock, still, flight === null ? (ship.held ? "go" : ship.phase) : undefined);
      // Counting down: steam round its foot, until the merge is confirmed.
      if (flight === null && (ship.held || ship.phase === "go") && !still && !jump && Math.random() < dt * 9) {
        const size = site.scale.x * tall;
        const side = Math.random() * Math.PI * 2;
        this.puffs.add(site.position.x + (group.position.x + Math.sin(side) * 1.8) * site.scale.x, group.position.y + 0.8 * size, site.position.z + (group.position.z + Math.cos(side) * 1.8) * site.scale.x, { color: "#f4f6ff", life: 1.8, rise: 0.7 * size, from: 0.5 * size, to: 2.2 * size, alpha: 0.5, spread: size });
      }
      if (burn > 0 && !still && !jump && Math.random() < dt * 40) {
        const size = site.scale.x * tall;
        const low = lift < 14;
        const drift = () => (Math.random() - 0.5) * (low ? 5 : 1) * size;
        this.puffs.add(site.position.x + group.position.x * site.scale.x + drift(), (group.position.y + Math.max(0.6, lift - 3)) * site.scale.x, site.position.z + group.position.z * site.scale.x + drift(), { color: "#fff4ea", life: 3, rise: 0.6 * size, from: 1.2 * size, to: (low ? 4.6 : 2.6) * size, alpha: 0.8, spread: (low ? 5 : 0.6) * size });
      }
    }
  }

  /** A road only between projects that one and the same request holds up. */
  private link(rovers: readonly Rover[]) {
    const links = linksOf(rovers);
    const key = JSON.stringify(links);
    if (key === this.linked) return;
    this.linked = key;
    for (const road of this.roads) {
      this.scene.remove(road);
      free(road);
    }
    const middle = (slug: string) => this.units.find((unit) => unit.slug === slug)!.site.position;
    this.roads = links.map(([a, b]) => roadOf(middle(a), middle(b), this.land));
    this.roads.forEach((road) => this.scene.add(road));
  }

  /** The robots drawn: the first ones there is room for, and always the one in view. */
  private shown({ slug, rover }: Unit): string[] {
    const ids = rover.crew.map(({ id }) => id);
    const drawn = ids.slice(0, CREW);
    if (slug === this.focus && this.part && ids.indexOf(this.part) >= CREW) drawn[CREW - 1] = this.part;
    return drawn;
  }

  private staff(unit: Unit) {
    const { rover } = unit;
    // Each session known by name has its own robot; an older host only counts them.
    const short = rover.state === "short" && !rover.crew.length;
    const ids = rover.crew.length ? this.shown(unit) : Array.from({ length: Math.min(rover.bots, 6) }, () => "");
    const whose = new Map(rover.crew.map(({ id, persona }) => [id, persona]));
    const crew = JSON.stringify([short, ids.map((id) => [id, whose.get(id) ?? null])]);
    if (unit.crew.userData.crew !== crew) {
      unit.crew.userData.crew = crew;
      unit.crew.children.forEach((child) => !(child instanceof THREE.Sprite) && child.traverse(free));
      unit.crew.clear();
      if (!short) for (const id of ids) {
        const bot = makeBot(whose.get(id) ?? null);
        bot.userData.bot = id;
        unit.crew.add(bot);
      }
      if (short) unit.crew.add(wishFor(this.wish));
    }
  }

  private fit(unit: Unit, rover: Rover) {
    const before = unit.rover;
    unit.rover = rover;
    this.build(unit, rover.place);
    this.honor(unit, rover.place);
    if (before.total !== rover.total || unit.lamps.length !== rover.total) {
      unit.lamps.forEach((lamp) => {
        unit.site.remove(lamp);
        free(lamp);
      });
      unit.lamps = Array.from({ length: rover.total }, (_, i) => {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ color: "#f4eee6", emissive: unit.model.color, emissiveIntensity: 0 }));
        lamp.userData.t = along(i + 1, rover.total);
        unit.site.add(lamp);
        return lamp;
      });
    }
    this.staff(unit);
    const kind = rover.state === "crevasse" || rover.state === "hill" ? rover.state : null;
    if (kind && (unit.feature?.kind !== kind || before.done !== rover.done || before.total !== rover.total)) {
      // Moved on but still stuck: the same trouble, already open, at the new place.
      const open = unit.feature?.kind === kind ? unit.feature.k : 0;
      unit.feature = { ...featureAt(kind, unit.trail, placeOf(rover)), k: open };
    }
  }

  private shape({ ground, feature, lamps, trail }: Unit) {
    const features = feature && feature.k > 0 ? [feature] : [];
    ground.shape(features);
    for (const lamp of lamps) {
      const spot = trail.at(lamp.userData.t as number);
      lamp.position.set(spot.x, groundAt(spot.x, spot.z, features) + 0.14, spot.z);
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
      this.guard(() => this.step(Math.min(0.1, (now - this.last) / 1000)));
      this.last = now;
    };
    this.frame = requestAnimationFrame(next);
  }

  /** Straight to the end state, in one drawing. */
  private settle() {
    this.guard(() => {
      // Twice: how large things are drawn follows from where the view came to rest.
      this.step(1000);
      this.step(1000);
    });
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
    // One drawing has to be right by itself: what is sized by the view's height needs that height first.
    else this.frameCamera(1000);
    const night = this.light(jump ? 1000 : dt);
    for (const unit of this.units) {
      if (!unit.feature) continue;
      const wanted = unit.rover.state === unit.feature.kind ? 1 : 0;
      if (unit.feature.k === wanted) continue;
      // The ground closes in front of the operator once their answer is in.
      unit.feature.k = jump ? wanted : clamp(unit.feature.k + Math.sign(wanted - unit.feature.k) * dt * 0.6, 0, 1);
      if (unit.feature.k === 0) unit.feature = null;
      this.shape(unit);
    }
    this.units.forEach((unit, i) => this.drive(unit, i, jump ? 1000 : dt, night));
    this.home.step(this.clock, night);
    const home = this.world.home;
    this.homeBeacon.group.position.set(0, 0.4, 0);
    // From high up a site is drawn larger, as on a map, and its gold is seen from everywhere.
    const scale = 1 + (MAP_SCALE - 1) * this.high;
    this.homeSite.scale.setScalar(scale);
    this.homeGround.mesh.scale.setScalar(1 / scale);
    for (const { site, ground } of this.units) {
      site.scale.setScalar(scale);
      ground.mesh.scale.setScalar(1 / scale);
    }
    for (const beacon of [this.homeBeacon, ...this.units.map((unit) => unit.beacon)]) beacon.group.scale.set(1 + 2 * this.high, 1 + 3 * this.high, 1 + 2 * this.high);
    this.homeBeacon.step(home && !(home.front === MERGE && this.homePad.ships.length) ? (home.later ? "lantern" : "beacon") : "off", this.clock, dt, night, false, this.options.still);
    for (const { pad, site } of [{ pad: this.homePad, site: this.homeSite }, ...this.units]) this.launch(pad, site, dt, jump);
    const bot = this.botInView();
    this.ring.visible = !!bot;
    if (bot) bot.getWorldPosition(this.ring.position).setY(this.ring.position.y + 0.08);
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
    const troubles = this.units.filter(({ rover }) => DUST_ON && inTrouble(rover)).slice(0, 5).map(({ site }) => ({ x: site.position.x - 30 - 40 * this.high, z: site.position.z - 34 - 50 * this.high }));
    this.weather.step({ dust: this.world?.weather.dust ?? 0, troubles, phase, dark, clock: this.clock, dt, still: this.options.still, around: this.target, high: this.high });
    const dust = this.weather.now;
    const low = 1 - smooth(Math.abs(altitude(phase)), 0.05, 0.5);
    const side = 2 * Math.PI * (phase - 0.5);
    const reach = lerp(1, 13, this.high);
    this.sun.target.position.copy(this.target);
    this.sun.position.set(Math.sin(side) * 42 * (1 - night) - 14, 30, 22).multiplyScalar(1.6 * reach).add(this.target);
    if (Math.abs(this.sun.shadow.camera.right - 58 * reach) > 0.5) {
      Object.assign(this.sun.shadow.camera, { left: -58 * reach, right: 58 * reach, top: 58 * reach, bottom: -58 * reach, near: 1, far: 240 * reach });
      this.sun.shadow.camera.updateProjectionMatrix();
    }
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
    const features = unit.feature && unit.feature.k > 0 ? [unit.feature] : [];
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
    // Dust and smoke rise over the plain, not on the site: smoke is seen from high up too.
    const at = unit.site;
    const puff = (x: number, z: number, y: number, look: Parameters<Puffs["add"]>[3], seen = 1) => {
      const size = at.scale.x * seen;
      this.puffs.add(at.position.x + x * at.scale.x, y * at.scale.x, at.position.z + z * at.scale.x, { ...look, rise: look.rise * size, from: look.from * size, to: look.to * size });
    };
    if (!still && !jump) {
      const busy = state === "drive" || Math.abs(go) > 1e-4;
      if (DUST_ON && busy && Math.random() < dt * (Math.abs(go) > 1e-4 ? 16 : 5)) puff(here.x - spot.dx * 1.4, here.z - spot.dz * 1.4, here.y + 0.3, { color: DUST, life: 1.5, rise: 0.5, from: 0.5, to: 1.9, alpha: 0.4 });
      if (DUST_ON && broken && Math.random() < dt * 7) puff(here.x + spot.dx * 0.5, here.z + spot.dz * 0.5, here.y + 1.7, { color: "#35304a", life: 3.4, rise: 1.25, from: 0.9, to: 3.4, alpha: 0.75 }, 1 + 7 * this.high);
      if (DUST_ON && spin && Math.random() < dt * 14) puff(here.x - spot.dx, here.z - spot.dz, here.y + 0.1, { color: DUST, life: 1, rise: 0.9, from: 0.3, to: 1.4, alpha: 0.5 });
      if (broken && rover.bots > 0 && Math.random() < dt * 22) puff(here.x + (Math.random() - 0.5) * 1.6, here.z + (Math.random() - 0.5) * 1.6, here.y + 0.8, { color: "#b9f6ff", life: 0.5, rise: 2.4, from: 0.34, to: 0.05, alpha: 1, spread: 3, fall: 7 });
    }
    unit.yard.children.forEach((plan, i) => {
      const crane = plan.userData.crane as THREE.Group | undefined;
      if (crane) crane.rotation.y = 0.5 + (still || state === "parked" ? 0 : Math.sin(this.clock * 0.35 + i * 2 + order) * 0.8);
    });
    unit.orbit.children.forEach((satellite, i) => {
      const angle = i * 2.4 + order + (still ? 0 : this.clock * 0.12);
      const r = 15 + (i % 3) * 3;
      satellite.position.set(Math.cos(angle) * r, 14 + (i % 3) * 2.4, Math.sin(angle) * r);
      satellite.rotation.y = -angle;
      satellite.scale.setScalar(1 + 0.8 * this.high);
    });
    unit.pin.scale.setScalar((PIN * smooth(this.high, 0.15, 0.6)) / (1 + (MAP_SCALE - 1) * this.high) + 1e-4);
    unit.pin.visible = this.high > 0.15;
    // What Arcadia can't read is faded, not hidden.
    unit.pin.material.opacity = state === "storm" ? 0.35 : 1;
    unit.crew.children.forEach((child, i) => {
      if (child instanceof THREE.Sprite) {
        child.position.set(here.x, here.y + 4.1 * scale * 0.8 + (still ? 0 : Math.sin(this.clock * 1.7 + order) * 0.18), here.z);
        return;
      }
      const side = i % 2 ? -1 : 1;
      const turn = i * 2.6 + 0.8;
      const behind = 0.2 + (i >> 1) * 1.3;
      const x = broken ? spot.x + Math.cos(turn) * 2.7 : spot.x - spot.dx * behind - spot.dz * side * 1.9;
      const z = broken ? spot.z + Math.sin(turn) * 2.7 : spot.z - spot.dz * behind + spot.dx * side * 1.9;
      child.position.set(x, y(x, z) + (still ? 0 : Math.abs(Math.sin(this.clock * (broken ? 6 : 3.4) + i * 1.7)) * 0.16), z);
      child.rotation.y = broken ? Math.atan2(z - spot.z, spot.x - x) : Math.atan2(-spot.dz, spot.dx);
      // Its insignia turns to whoever is watching, so it is never seen edge-on or mirrored.
      const sign = child.userData.sign as THREE.Object3D | undefined;
      if (sign) sign.rotation.y = Math.atan2(this.camera.position.x - unit.site.position.x - x, this.camera.position.z - unit.site.position.z - z) - child.rotation.y;
    });
    for (const lamp of unit.lamps) {
      const lit = unit.t >= (lamp.userData.t as number) - 0.004;
      (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = lit ? 1.1 + night : 0;
      lamp.scale.setScalar(lit ? 1 : 0.5);
    }
    unit.beacon.group.position.set(here.x, here.y + 0.1, here.z);
    unit.beacon.step(mine ? (rover.later ? "lantern" : "beacon") : "off", this.clock, dt, night, this.high < 0.4, still);
    unit.storm.visible = DUST_ON && state === "storm";
    if (unit.storm.visible) {
      unit.storm.position.copy(here);
      unit.storm.scale.setScalar(1 + 5 * this.high);
      unit.storm.rotation.y = still ? 0 : this.clock * 0.4;
    }
    (unit.tracks.geometry).setDrawRange(0, Math.floor(clamp(unit.t, 0, 1) * TRACK_PARTS) * 12);
  }

  private botInView(): THREE.Object3D | null {
    if (!this.part) return null;
    return this.units.find(({ slug }) => slug === this.focus)?.crew.children.find(({ userData }) => userData.bot === this.part) ?? null;
  }

  /** Where one part of a site is, how far off to stand and from which side; null for all of the site. */
  private partView(unit: Unit | undefined, to: THREE.Vector3): { distance: number; facing: number | null } | null {
    if (!unit || !this.part) return null;
    const size = this.tall ? "tall" : "wide";
    const { group } = unit.model;
    const bot = this.botInView();
    let distance: number = PART.rover[size];
    let facing: number | null = null;
    if (this.part === "base") {
      // All its infrastructure: the base itself, a camp small and a city wide, and the plans in its yard.
      const home = unit.base.children[0].position;
      const reach = lerp(5, 14, Math.min(1, unit.rover.base.parts.length / 14));
      const all = new THREE.Box2(new THREE.Vector2(home.x - reach, home.z - reach), new THREE.Vector2(home.x + reach, home.z + reach));
      for (const { position } of unit.yard.children) all.expandByPoint(new THREE.Vector2(position.x - 3, position.z - 3)).expandByPoint(new THREE.Vector2(position.x + 3, position.z + 3));
      to.set((all.min.x + all.max.x) / 2, home.y, (all.min.y + all.max.y) / 2);
      distance = (PART.base[size] * all.min.distanceTo(all.max)) / 40;
      to.y += 3;
    } else if (bot) {
      to.copy(bot.position);
      // From outside, a little ahead: its face, with the rover behind it.
      const { dx, dz } = unit.trail.at(unit.t);
      const [ox, oz] = [bot.position.x - group.position.x, bot.position.z - group.position.z];
      const far = Math.hypot(ox, oz) || 1;
      facing = Math.atan2(ox / far + dx * 0.9, oz / far + dz * 0.9);
      distance = PART.bot[size];
      to.y += 0.7;
    } else {
      to.copy(group.position);
      to.y += 1.2;
    }
    to.add(unit.site.position);
    // Upright, the words cover the foot of the picture: what matters stands above them.
    to.y -= distance * (this.tall ? 0.17 : 0.03);
    return { distance, facing };
  }

  /** What the view looks at from high up: the sites, home base with them. */
  private extent() {
    const spots = [{ x: 0, z: 0 }, ...this.units.map(({ site }) => site.position)];
    const reach = (of: (spot: { x: number; z: number }) => number) => [Math.min(...spots.map(of)), Math.max(...spots.map(of))];
    const [left, right] = reach(({ x }) => x);
    const [back, front] = reach(({ z }) => z);
    return { x: (left + right) / 2, z: (back + front) / 2, wide: (right - left) / 2 + 90, deep: (front - back) / 2 + 90 };
  }

  /**
   * High over the whole plain, or down at one site. It sways slowly and never
   * orbits, so each project stays where the operator left it.
   */
  private frameCamera(dt: number) {
    const { tall } = this;
    const unit = this.focus ? this.units.find(({ slug }) => slug === this.focus) : undefined;
    const site = unit?.site ?? (this.focus === HOME ? this.homeSite : null);
    this.basePitch = site ? (tall ? 0.27 : 0.2) : tall ? 0.36 : 0.27;
    const pitch = this.pitch ?? this.basePitch;
    const place = unit?.rover.place ?? 0;
    // On a wide screen the trail runs across the view; upright, away from it.
    const to = new THREE.Vector3();
    const close = this.partView(unit, to);
    const facing = close?.facing ?? (unit ? -headingOf(place) - (tall ? 1.3 : 0.4) : 0);
    const yaw = facing + this.yaw + (this.options.still || this.dragging ? 0 : Math.sin(this.clock * 0.11) * 0.08);
    let distance: number;
    if (close) {
      this.gaze = 0;
      distance = close.distance * this.zoom;
    } else if (site) {
      to.copy(site.position);
      const flying = Math.max(0, ...(unit?.pad ?? this.homePad).ships.map(({ flight }) => (flight === null ? 0 : liftOf(flight))));
      this.gaze = dt > 1 ? 0 : lerp(this.gaze, Math.min(flying, 46) * 0.65, Math.min(1, dt * 1.6));
      to.y = (tall ? -5 : -2) + this.gaze;
      // Coming closer brings the rover itself to the middle.
      if (unit) to.lerp(this.eyeing.copy(unit.model.group.position).add(site.position), clamp((1 - this.zoom) / 0.5, 0, 1));
      distance = (tall ? NEAR.tall : NEAR.wide) * (unit ? 1 : 0.7) * this.zoom;
    } else {
      const all = this.extent();
      const half = Math.tan((this.camera.fov * Math.PI) / 360);
      const turn = facing + this.yaw;
      const aim = (far: number) => to.set(all.x + Math.sin(turn) * far * (tall ? 0.15 : 0.05), 0, all.z + Math.cos(turn) * far * (tall ? 0.15 : 0.05));
      const base = Math.max(all.wide / (half * this.camera.aspect), (all.deep * Math.sin(pitch)) / half) * (tall ? 1.36 : 1.04);
      const spots = [{ x: 0, z: 0 }, ...this.units.map((one) => one.site.position)];
      const shape = { pitch, yaw: facing + this.yaw, half, aspect: this.camera.aspect, low: tall ? 0.25 : 0.9 };
      distance = fitDistance(spots, base, (far) => aim(far), shape) * this.zoom;
      aim(distance);
    }
    const eye = new THREE.Vector3(to.x + Math.sin(yaw) * Math.cos(pitch) * distance, to.y + Math.sin(pitch) * distance, to.z + Math.cos(yaw) * Math.cos(pitch) * distance);
    this.glide = dt > 1 ? 1 : Math.min(1, this.glide + dt / (this.quick ? QUICK_S : GLIDE_S));
    const k = smooth(this.glide, 0, 1);
    this.eye.lerpVectors(this.fromEye, eye, k);
    this.target.lerpVectors(this.fromTarget, to, k);
    // From one site to another it rises over the plain between them, and comes down again.
    const way = this.fromTarget.distanceTo(to);
    // Within a site it stays low.
    const hop = (way < 60 ? 0 : Math.min(way, 900)) * 0.2 * Math.sin(Math.PI * k);
    if (site && this.fromEye.y < 200) this.eye.y += hop;
    this.eye.y = Math.max(this.eye.y, landAt(this.eye.x, this.eye.z, this.land) + (close && k > 0.9 ? 1 : 3));
    const far = this.eye.distanceTo(this.target);
    this.high = smooth(far, 140, 520);
    this.camera.near = clamp(far * 0.03, 0.3, 40);
    this.camera.far = Math.max(REACH, far * 2);
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.target);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const tall = width < height;
    this.camera.fov = tall ? 50 : 38;
    this.camera.updateProjectionMatrix();
    this.glide = 1;
    if (tall !== this.tall) {
      this.tall = tall;
      if (this.world) {
        const { rovers } = this.world;
        this.place(rovers, false);
        this.units.forEach((unit, i) => this.fit(unit, rovers[i]));
        this.units.forEach((unit) => this.shape(unit));
        this.link(rovers);
      }
    }
    if (this.world) this.guard(() => this.step(this.options.still ? 1000 : 0));
  }

  // ---- touch: drag to turn, pinch or scroll to go down to a site or up again, tap to visit

  private listen<K extends string>(target: EventTarget, type: K, run: (event: Event) => void, options?: AddEventListenerOptions) {
    target.addEventListener(type, run, options);
    this.undo.push(() => target.removeEventListener(type, run, options));
  }

  /** The site nearest the middle of the picture. */
  private middleSite(): string | null {
    const off = ({ site }: Unit) => {
      const at = this.eyeing.copy(site.position).project(this.camera);
      return Math.hypot(at.x * this.camera.aspect, at.y);
    };
    return this.units.reduce<Unit | null>((best, unit) => (!best || off(unit) < off(best) ? unit : best), null)?.slug ?? null;
  }

  private touch() {
    const points = new Map<number, PointerEvent>();
    const ray = new THREE.Raycaster();
    let travel = 0;
    let gap = 0;
    const picked = (event: PointerEvent): string | null => {
      const box = this.canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
      const areas = [...this.units.map(({ site }) => site.children.find(({ userData }) => userData.slug)!), ...(this.world?.home ? [this.homeHit] : [])];
      // From high up the areas of near sites overlap: the one whose middle was tapped closest to wins.
      const aside = ({ object, distance }: THREE.Intersection) => ray.ray.distanceToPoint(object.getWorldPosition(this.eyeing)) / distance;
      const hits = ray.intersectObjects(areas, false).map((hit) => ({ slug: hit.object.userData.slug as string, off: aside(hit) }));
      return hits.sort((a, b) => a.off - b.off)[0]?.slug ?? null;
    };
    /** The robot tapped at the site in view, within a fingertip. */
    const tappedBot = (event: PointerEvent): string | null => {
      const unit = this.units.find(({ slug }) => slug === this.focus);
      if (!unit) return null;
      const box = this.canvas.getBoundingClientRect();
      const off = (child: THREE.Object3D) => {
        const at = child.getWorldPosition(this.eyeing).setY(this.eyeing.y + 0.6).project(this.camera);
        return at.z > 1 ? Infinity : Math.hypot(((at.x + 1) / 2) * box.width - (event.clientX - box.left), ((1 - at.y) / 2) * box.height - (event.clientY - box.top));
      };
      const near = unit.crew.children.filter(({ userData }) => userData.bot).map((child) => ({ id: child.userData.bot as string, off: off(child) })).sort((a, b) => a.off - b.off)[0];
      return near && near.off < 26 ? near.id : null;
    };
    const redraw = () => this.options.still && this.settle();
    const closer = (by: number) => {
      const zoom = this.zoom * by;
      if (this.focus !== null && zoom > OUT) return this.options.onPick(null);
      if (this.focus === null && zoom < IN) {
        const near = this.middleSite();
        if (near) return this.options.onPick(near);
      }
      this.zoom = clamp(zoom, 0.3, this.focus === null ? 1.25 : OUT);
      redraw();
    };
    // On a phone a held finger would start a text selection, or its magnifier, over the scene.
    for (const type of ["touchstart", "contextmenu", "selectstart"]) this.listen(this.canvas, type, (raw) => raw.preventDefault(), { passive: false });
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
      if (event.type === "pointerup" && travel <= 6) {
        const bot = tappedBot(event);
        if (bot) this.options.onPick(this.focus, bot);
        const slug = bot ? null : picked(event);
        if (!bot) {
          if (slug === null || slug === this.focus) this.options.onPlain();
          else this.options.onPick(slug);
        }
      }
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
/** How large a project's mark stands over its site, as a share of the view. */
const PIN = 0.045;

/** Two wheel tracks along a trail; how much of them shows is how far the rover came. */
function tracksOf(trail: Trail): THREE.Mesh {
  const points: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= TRACK_PARTS; i++) {
    const { x, z, dx, dz } = trail.at(i / TRACK_PARTS);
    for (const side of [-1.32, -0.88, 0.88, 1.32]) {
      const [px, pz] = [x - dz * side, z + dx * side];
      points.push(px, flatAt(px, pz) + 0.07, pz);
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
  if (object instanceof THREE.InstancedMesh) object.dispose();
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

/** A dashed road across the plain, from the edge of one site to the edge of another. Gold: it is one request, and the operator's. */
function roadOf(a: THREE.Vector3, b: THREE.Vector3, land: Land): THREE.Mesh {
  const length = a.distanceTo(b);
  const [dx, dz] = [(b.x - a.x) / length, (b.z - a.z) / length];
  const points: number[] = [];
  const index: number[] = [];
  const edge = 26 * MAP_SCALE;
  const spot = (along: number, side: number) => {
    const bow = Math.sin((along / length) * Math.PI) * length * 0.07;
    const [x, z] = [a.x + dx * along - dz * (bow + side), a.z + dz * along + dx * (bow + side)];
    points.push(x, landAt(x, z, land) + 1.6, z);
  };
  for (let s = edge; s < length - edge; s += 22) {
    for (let part = 0; part < 2; part++) {
      const n = points.length / 3;
      const [from, to] = [s + part * 6.5, s + (part + 1) * 6.5];
      spot(from, -4);
      spot(from, 4);
      spot(to, -4);
      spot(to, 4);
      index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: "#ffc648", side: THREE.DoubleSide, toneMapped: false }));
}

const [LOW, MIDDLE, HIGH, PIT, ICE, FAR] = ["#96495a", "#c9756a", "#e9ab89", "#2a1236", "#efe3e6", "#a8606a"].map((value) => new THREE.Color(value));
/** Old lava flows, a little darker and lighter, far wider than any one project. */
function flowAt(x: number, z: number, into: THREE.Color): THREE.Color {
  const flow = Math.sin(x * 0.0061 + Math.sin(z * 0.0045) * 2.2) + Math.sin(z * 0.01 + x * 0.0027 + 2) * 0.7 + Math.sin(x * 0.041 + Math.sin(z * 0.03) * 2.2) * 0.35;
  return into.copy(MIDDLE).lerp(HIGH, smooth(flow, 0, 1.8) * 0.75).lerp(LOW, smooth(-flow, 0.2, 1.9) * 0.6);
}

function surfaceOf(count: number, index: number[]) {
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const color = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  // Flat shading ignores normals, but shadows need one to push away from the surface.
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", color);
  geometry.setAttribute("normal", normal);
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide }));
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, position, color };
}

interface Ground {
  mesh: THREE.Mesh;
  stones: THREE.InstancedMesh | null;
  shape(features: readonly Feature[]): void;
}

/** The fine ground of one site. */
function siteGround(place: number, middle: { x: number; z: number }, trail?: Trail): Ground {
  const SEGMENTS = 128;
  const radii = [0];
  while (radii[radii.length - 1] < PATCH) radii.push(radii[radii.length - 1] + (radii.length < 60 ? 0.5 : 2));
  const count = radii.length * SEGMENTS;
  const index: number[] = [];
  for (let i = 0; i < radii.length - 1; i++) {
    for (let j = 0; j < SEGMENTS; j++) {
      const a = i * SEGMENTS + j;
      const b = i * SEGMENTS + ((j + 1) % SEGMENTS);
      index.push(a, b, a + SEGMENTS, b, b + SEGMENTS, a + SEGMENTS);
    }
  }
  const { mesh, position, color } = surfaceOf(count, index);
  const mixed = new THREE.Color();
  const paint = (n: number, x: number, z: number, features: readonly Feature[]) => {
    const flat = flatAt(x, z);
    const y = features.length ? groundAt(x, z, features) : flat;
    flowAt(x + middle.x, z + middle.z, mixed).lerp(HIGH, smooth(y - flat, 0.4, 3) * 0.8).lerp(PIT, smooth(flat - y, 0.5, 2));
    position.setXYZ(n, x, y, z);
    color.setXYZ(n, mixed.r, mixed.g, mixed.b);
  };
  for (let n = 0; n < count; n++) {
    const angle = ((n % SEGMENTS) / SEGMENTS) * Math.PI * 2;
    const r = radii[Math.floor(n / SEGMENTS)];
    paint(n, Math.cos(angle) * r, Math.sin(angle) * r, []);
  }
  let stones: THREE.InstancedMesh | null = null;
  if (trail) {
    stones = stonesOf(34);
    const place3 = new THREE.Object3D();
    let n = 0;
    for (let i = 0; n < 34 && i < 400; i++) {
      const angle = chance(place * 97 + i) * Math.PI * 2;
      const r = lerp(23, PATCH - 11, chance(place * 97 + i + 0.5));
      const [x, z] = [Math.cos(angle) * r, Math.sin(angle) * r];
      if (trail.near(x, z, 6) || [0, 1, 2, 3].some((k) => { const pad = padSpot(place, k); return Math.hypot(pad.x - x, pad.z - z) < 5; })) continue;
      const size = 0.15 + chance(place * 97 + i + 0.25) ** 4 * 1.5;
      place3.position.set(x, flatAt(x, z) + size * 0.2, z);
      setStone(stones, n++, place3, size, i);
    }
    stones.count = n;
  }
  /** Only the land near what opened, closed or moved is drawn anew. */
  let shaped: readonly { x: number; z: number }[] = [];
  const shape = (features: readonly Feature[]) => {
    const near = [...shaped, ...features];
    if (!near.length) return;
    for (let n = 0; n < count; n++) {
      const x = position.getX(n);
      const z = position.getZ(n);
      if (near.some((one) => Math.abs(one.x - x) <= FEATURE_REACH && Math.abs(one.z - z) <= FEATURE_REACH)) paint(n, x, z, features);
    }
    shaped = features.map(({ x, z }) => ({ x, z }));
    position.needsUpdate = color.needsUpdate = true;
  };
  return { mesh, stones, shape };
}

function stonesOf(count: number) {
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: "#a35c62", flatShading: true }), count);
  stones.castShadow = stones.receiveShadow = true;
  stones.frustumCulled = false;
  return stones;
}
function setStone(stones: THREE.InstancedMesh, n: number, place: THREE.Object3D, size: number, turn: number) {
  place.rotation.set(turn, turn * 2, turn * 3);
  place.scale.set(size, size * 0.7, size);
  place.updateMatrix();
  stones.setMatrixAt(n, place.matrix);
}

/** The whole plain, out to the horizon: even where the sites are, coarser the farther off it is. */
function plainMesh(land: Land): THREE.Group {
  const half = [0];
  while (half[half.length - 1] < PLAIN) {
    const last = half[half.length - 1];
    half.push(last < 1100 ? last + 14 : last * 1.09);
  }
  const line = [...half.slice(1).reverse().map((value) => -value), ...half];
  const side = line.length;
  const index: number[] = [];
  for (let i = 0; i < side - 1; i++) {
    for (let j = 0; j < side - 1; j++) {
      const a = i * side + j;
      index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
    }
  }
  const { mesh, position, color } = surfaceOf(side * side, index);
  const mixed = new THREE.Color();
  for (let i = 0; i < side; i++) {
    for (let j = 0; j < side; j++) {
      const [x, z] = [line[j], line[i]];
      const y = landAt(x, z, land);
      flowAt(x, z, mixed).lerp(FAR, smooth(y, 20, 120) * 0.8).lerp(HIGH, smooth(y, 4, 14) * 0.3);
      for (const crater of land.craters) mixed.lerp(ICE, 0.8 * smooth(1 - Math.hypot(x - crater.x, z - crater.z) / crater.r, 0.2, 0.55));
      position.setXYZ(i * side + j, x, y, z);
      color.setXYZ(i * side + j, mixed.r, mixed.g, mixed.b);
    }
  }
  const boulders = stonesOf(260);
  const place = new THREE.Object3D();
  let n = 0;
  for (let i = 0; n < 260 && i < 700; i++) {
    const angle = chance(i + 3000) * Math.PI * 2;
    const r = 1300 * Math.sqrt(chance(i + 3000.5));
    const [x, z] = [Math.cos(angle) * r, Math.sin(angle) * r];
    if (land.sites.some((site) => Math.hypot(site.x - x, site.z - z) < SITE * MAP_SCALE + 10)) continue;
    const size = 0.8 + chance(i + 3000.25) ** 5 * 7;
    place.position.set(x, landAt(x, z, land) + size * 0.2, z);
    setStone(boulders, n++, place, size, i);
  }
  boulders.count = n;
  const group = new THREE.Group();
  group.add(mesh, boulders);
  return group;
}
