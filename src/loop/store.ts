/**
 * File-backed store for the simplified loop. One JSON file per project plus
 * one cards file, under a state directory the host owns. Writes are atomic
 * (write to a temp file, then rename) so a crash never leaves half a file.
 *
 * Layout:
 *   <stateDir>/projects/<slug>.json
 *   <stateDir>/cards.json
 *   <stateDir>/OFF            (kill switch; present = loop does nothing)
 *   <stateDir>/config.json    ({ "enabled": boolean })
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LOOP_SCHEMA, type CardBatch, type DecisionCard, type LoopProject, type LoopProjectSettings } from "./types.js";

export const DEFAULT_SETTINGS: LoopProjectSettings = {
  maxConcurrent: 1,
  maxStartsPerDay: 6,
  maxAttempts: 2,
  maxRunMinutes: 120,
  timeZone: "America/Los_Angeles",
  paused: false
};

export interface CardsFile {
  schema: typeof LOOP_SCHEMA;
  cards: DecisionCard[];
  batches: CardBatch[];
}

export interface LoopDiscordConfig {
  /** Off by default. When on, each digest becomes one short Discord ping with one link. */
  enabled: boolean;
  /** A channel alias from the bot's DISCORD_PING_CHANNELS, or null for its default channel. */
  channel?: string | null;
}

export interface LoopConfig {
  /** Second switch beside the env flag. Both must be on for a tick to act. */
  enabled: boolean;
  /** New cards wait for one digest per window; 0 sends one per tick. */
  digestEveryMinutes: number;
  discord: LoopDiscordConfig;
  /** Base URL of the operator web app, used for digest links, e.g. http://arcadia.local:5173 */
  appUrl: string | null;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function assertSlug(slug: string): string {
  if (!SLUG.test(slug)) throw new Error(`Invalid project slug "${slug}": use lowercase letters, digits and dashes.`);
  return slug;
}

function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export class LoopStore {
  constructor(readonly stateDir: string) {}

  private projectFile(slug: string): string {
    return path.join(this.stateDir, "projects", `${assertSlug(slug)}.json`);
  }

  private get cardsFile(): string {
    return path.join(this.stateDir, "cards.json");
  }

  private get killSwitchFile(): string {
    return path.join(this.stateDir, "OFF");
  }

  private get configFile(): string {
    return path.join(this.stateDir, "config.json");
  }

  listProjectSlugs(): string[] {
    const dir = path.join(this.stateDir, "projects");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter((slug) => SLUG.test(slug))
      .sort();
  }

  readProject(slug: string): LoopProject | null {
    const project = readJson<LoopProject>(this.projectFile(slug));
    if (project === null) return null;
    if (project.schema !== LOOP_SCHEMA) throw new Error(`Project file for "${slug}" has unknown schema "${String(project.schema)}".`);
    project.settings = { ...DEFAULT_SETTINGS, ...project.settings };
    return project;
  }

  requireProject(slug: string): LoopProject {
    const project = this.readProject(slug);
    if (project === null) throw new Error(`No registered loop project "${slug}".`);
    return project;
  }

  writeProject(project: LoopProject): void {
    writeJsonAtomic(this.projectFile(project.slug), project);
  }

  /** Read, change and write one project. The mutator may return a value. */
  updateProject<T>(slug: string, mutate: (project: LoopProject) => T, now: Date = new Date()): T {
    const project = this.requireProject(slug);
    const result = mutate(project);
    project.updatedAt = now.toISOString();
    this.writeProject(project);
    return result;
  }

  readCards(): CardsFile {
    return readJson<CardsFile>(this.cardsFile) ?? { schema: LOOP_SCHEMA, cards: [], batches: [] };
  }

  updateCards<T>(mutate: (file: CardsFile) => T): T {
    const file = this.readCards();
    const result = mutate(file);
    writeJsonAtomic(this.cardsFile, file);
    return result;
  }

  readConfig(): LoopConfig {
    const stored = readJson<Partial<LoopConfig>>(this.configFile) ?? {};
    return { enabled: false, digestEveryMinutes: 60, appUrl: null, ...stored, discord: { enabled: false, channel: null, ...(stored.discord ?? {}) } };
  }

  writeConfig(config: LoopConfig): void {
    writeJsonAtomic(this.configFile, config);
  }

  isKilled(): boolean {
    return existsSync(this.killSwitchFile);
  }

  /** Turn the loop Off. Takes effect at the next tick; running workers are left to finish. */
  kill(reason: string, now: Date = new Date()): void {
    mkdirSync(this.stateDir, { recursive: true });
    writeFileSync(this.killSwitchFile, `${now.toISOString()} ${reason}\n`, "utf8");
  }

  /**
   * One tick at a time. Returns a release function, or null when another tick
   * holds the lock. A lock older than staleMinutes of wall-clock time is treated as abandoned.
   */
  acquireTickLock(now: Date = new Date(), staleMinutes = 30): (() => void) | null {
    mkdirSync(this.stateDir, { recursive: true });
    const file = path.join(this.stateDir, "tick.lock");
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs > staleMinutes * 60_000) rmSync(file, { force: true });
    let fd: number;
    try {
      fd = openSync(file, "wx");
    } catch {
      return null;
    }
    const token = `${process.pid} ${now.toISOString()} ${Math.random().toString(36).slice(2)}\n`;
    writeFileSync(fd, token);
    closeSync(fd);
    // Release only our own lock: a later tick may have broken it as stale and taken it.
    return () => {
      if (existsSync(file) && readFileSync(file, "utf8") === token) rmSync(file, { force: true });
    };
  }

  unkill(): void {
    rmSync(this.killSwitchFile, { force: true });
  }
}
