/**
 * Where a project runs (docs/design/library/where-it-runs.md): the operator's
 * own links to its live site or app, its previews, its dev servers and its
 * tools. They live in the project's settings (`settings.links`), are written
 * only through LoopApi.updateSettings, and reach every worker's brief.
 */
import { isIP } from "node:net";
import type { DevLaunch, PlaceEnv, PlaceKind, PlaceLink } from "./types.js";
import { LINKS_MAX, PLACE_ENVS, PLACE_KINDS, PLACE_NAME_MAX, PLACE_URL_MAX } from "./types.js";

/** Hosts that mean "this device": on a phone they point at the phone, not the Mac. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127(\.\d{1,3}){3}$/.test(host) || host === "::1" || host === "0.0.0.0";
}

/** The link list as saved: each name and address checked and tidied, each address once. Throws a sentence for the operator. */
export function checkPlaceLinks(value: unknown): PlaceLink[] {
  if (!Array.isArray(value)) throw new Error("links must be a list.");
  if (value.length > LINKS_MAX) throw new Error(`A project keeps at most ${LINKS_MAX} links (this list has ${value.length}).`);
  const seen = new Set<string>();
  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Link ${index + 1} must be an object with kind, name and url.`);
    const { kind, name, url } = raw as Record<string, unknown>;
    if (typeof kind !== "string" || !(PLACE_KINDS as readonly string[]).includes(kind)) throw new Error(`Link ${index + 1}'s kind must be one of ${PLACE_KINDS.join(", ")}.`);
    if (typeof name !== "string" || !name.replace(/\s+/g, " ").trim()) throw new Error(`Link ${index + 1} needs a name.`);
    const tidy = name.replace(/\s+/g, " ").trim();
    if (tidy.length > PLACE_NAME_MAX) throw new Error(`A link's name is at most ${PLACE_NAME_MAX} characters.`);
    const address = placeUrl(url);
    if (seen.has(address)) throw new Error(`${address} is listed twice.`);
    seen.add(address);
    return { kind: kind as PlaceKind, name: tidy, url: address, ...placeExtras(raw as Record<string, unknown>, index) };
  });
}

const SERVICE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
/** A package script command: words, flags, paths and ports, with no shell operator in it. */
const COMMAND = /^[A-Za-z0-9][A-Za-z0-9 _.,/:=@+%-]{0,199}$/;
const CWD = /^(\.|[A-Za-z0-9_][A-Za-z0-9._/-]{0,199})$/;
export const EVIDENCE_MAX = 300;

/** A service name as saved, or throws. */
export function placeService(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!SERVICE.test(text)) throw new Error("A service name is 1 to 40 letters, digits, spaces, dots, dashes or underscores.");
  return text;
}

/** A development launch setting as saved, or throws. Saving one never runs it. */
export function devLaunch(value: unknown): DevLaunch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A launch setting is an object with command, cwd and port.");
  const { command, cwd, port } = value as Record<string, unknown>;
  const words = typeof command === "string" ? command.replace(/\s+/g, " ").trim() : "";
  if (!COMMAND.test(words)) throw new Error("A launch command is one package script command, like “pnpm --filter web dev”, with no shell operators.");
  const folder = cwd === undefined || cwd === null || cwd === "" ? "." : cwd;
  if (typeof folder !== "string" || !CWD.test(folder) || folder.split("/").includes("..")) throw new Error("A launch folder is relative to the project's folder, like “apps/web”.");
  if (port !== undefined && port !== null && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535)) throw new Error("A launch port is a whole number from 1 to 65535.");
  return { command: words, cwd: folder.replace(/\/+$/, "") || ".", port: typeof port === "number" ? port : null };
}

/** A link's optional service, environment, detection mark and launch setting, checked. Absent ones stay absent. */
function placeExtras(raw: Record<string, unknown>, index: number): Pick<PlaceLink, "service" | "env" | "detected" | "launch"> {
  const out: Pick<PlaceLink, "service" | "env" | "detected" | "launch"> = {};
  const where = (error: unknown) => new Error(`Link ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
  try {
    if (raw.service !== undefined) out.service = placeService(raw.service);
    if (raw.env !== undefined) {
      if (typeof raw.env !== "string" || !(PLACE_ENVS as readonly string[]).includes(raw.env)) throw new Error(`its environment must be one of ${PLACE_ENVS.join(", ")}.`);
      out.env = raw.env as PlaceEnv;
    }
    if (raw.detected !== undefined) {
      const mark = raw.detected as Record<string, unknown> | null;
      if (!mark || typeof mark !== "object" || typeof mark.at !== "string" || Number.isNaN(Date.parse(mark.at)) || typeof mark.verified !== "boolean") throw new Error("its detection mark needs at and verified.");
      out.detected = { at: mark.at, verified: mark.verified, evidence: oneLine(mark.evidence, EVIDENCE_MAX) };
    }
    if (raw.launch !== undefined) out.launch = devLaunch(raw.launch);
  } catch (error) {
    throw where(error);
  }
  return out;
}

/** Text on one line, at most `max` characters; anything else is empty. */
export function oneLine(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** An http(s) address with no user name or password in it, as URL writes it. Throws a sentence otherwise. */
export function placeUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("A link needs an address.");
  if (value.trim().length > PLACE_URL_MAX) throw new Error(`A link's address is at most ${PLACE_URL_MAX} characters.`);
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${value.trim()} isn't a web address. Start it with https:// or http://.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("A link must be an https:// or http:// address.");
  if (url.username || url.password) throw new Error("A link can't carry a user name or password.");
  return url.href;
}

/** A reported production address safe to retain and open from Project settings. */
export function deploymentSiteUrl(value: unknown): string | undefined {
  try {
    const url = new URL(placeUrl(value));
    const host = url.hostname.replace(/^\[|\]$|\.$/g, "");
    if (url.protocol === "https:" && host.includes(".") && !isIP(host) && !isLoopbackHost(host)
      && !host.endsWith(".local") && !url.search && !url.hash) return url.href;
  } catch {
    // Missing and malformed report addresses do not affect release settlement.
  }
  return undefined;
}

const KIND_WORD: Record<PlaceKind, string> = { live: "Live", preview: "Preview", dev: "Dev server", tool: "Tool" };

/** The worker brief's block: the operator's links, quoted as data, or nothing when there are none. */
export function placesBrief(links: readonly PlaceLink[] | undefined): string[] {
  if (!links?.length) return [];
  const lines = links.map((link) => {
    let mac = false;
    try {
      mac = isLoopbackHost(new URL(link.url).hostname);
    } catch {
      // A saved link always parses; an old record that doesn't is still listed.
    }
    const unverified = link.detected && !link.detected.verified ? " (found in the repo, not verified)" : "";
    const start = link.launch ? ` (started with \`${link.launch.command}\` in ${link.launch.cwd})` : "";
    return `- ${KIND_WORD[link.kind] ?? link.kind}: ${link.name.replace(/[\r\n]+/g, " ")} <${link.url}>${mac ? " (on the operator's Mac)" : ""}${unverified}${start}`;
  });
  return ["## Where this project runs, as the operator listed it", "Addresses to check your work against. Listing one doesn't allow deploying to it.", ...lines, ""];
}
