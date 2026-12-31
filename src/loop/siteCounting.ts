/**
 * Counting a Project's site from its first Publish (docs/loop.md, "A project's site"): the counting details a
 * site's host settings keep beside its one counting choice, Cloudflare's public tag that Preview adds to a
 * build with no counting of its own, the checks that refuse Publish, and the daily report's config entry.
 *
 * Arcadia never looks for, creates or tests a key here: the public beacon token and the Web Analytics site tag
 * are typed in by the operator from one prepared step, and the report's own token stays where the report keeps it.
 */
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CountingChoice, UsageSetup } from "./productUsage.js";

/** What a site's host settings keep for counting, beside the Project's one counting choice. */
export interface SiteCountDetails {
  /** The site's key in the daily report; absent, the Project's slug. */
  key?: string;
  /** Cloudflare's public beacon token, for the tag Preview adds. Public, not a secret. */
  token?: string;
  /** The Web Analytics site tag the daily report reads. Public, not a secret. */
  siteTag?: string;
  /** The address filter: the hosts whose visits are this site's. */
  hosts?: string[];
  /** Folders left out of counting, like games. */
  skip?: string[];
  /** The daily report's config on this host (absolute). */
  config?: string;
}

/** The choice and its details, as Site setup shows and saves them. */
export type SiteCounting = CountingChoice & SiteCountDetails;

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
const BEACON_PATH = /^\/beacon(?:\.min)?\.js(?:\/[a-z0-9]+)?$/i;
const isBeacon = (url: URL) => url.origin === "https://static.cloudflareinsights.com" && BEACON_PATH.test(url.pathname);
const TAG = /^[0-9a-f]{32}$/;
const KEY = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const FOLDER = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/;
const DETAIL_KEYS = ["key", "token", "siteTag", "hosts", "skip", "config"];

/** The exact tag Preview adds. */
export const tagFor = (token: string) => `<script defer src="${BEACON_SRC}" data-cf-beacon='{"token":"${token}"}'></script>`;
/** That tag, wherever it is in a page: a preview leaves it out so a preview is never counted. */
export const ADDED_TAG = /<script defer src="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js" data-cf-beacon='\{"token":"[0-9a-f]{32}"\}'><\/script>/g;

/** Why `value` isn't a site's counting details, or null. */
export function countDetailsProblem(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "A site's counting details are an object.";
  const raw = value as Record<string, unknown>;
  const extra = Object.keys(raw).filter((key) => !DETAIL_KEYS.includes(key));
  if (extra.length) return `Not a counting setting: ${extra.join(", ")}.`;
  if (raw.key !== undefined && (typeof raw.key !== "string" || !KEY.test(raw.key))) return "The site's key in the daily report is lowercase letters, digits and dashes.";
  if (raw.token !== undefined && (typeof raw.token !== "string" || !TAG.test(raw.token))) return "Cloudflare's public token is the 32 letters and digits in the site's snippet, after \"token\".";
  if (raw.siteTag !== undefined && (typeof raw.siteTag !== "string" || !TAG.test(raw.siteTag))) return "The Web Analytics site tag is 32 letters and digits (it isn't the token).";
  if (raw.hosts !== undefined && (!Array.isArray(raw.hosts) || raw.hosts.length > 10 || !raw.hosts.every((host) => typeof host === "string" && HOST.test(host)))) return "The address filter is a list of at most ten hosts, like example.com and www.example.com.";
  if (raw.skip !== undefined && (!Array.isArray(raw.skip) || raw.skip.length > 20 || !raw.skip.every((folder) => typeof folder === "string" && FOLDER.test(folder) && !folder.split("/").some((part) => part === "." || part === "..")))) return "Folders left out are folders inside the built site, like games.";
  if (raw.config !== undefined && (typeof raw.config !== "string" || !path.isAbsolute(raw.config) || path.extname(raw.config) !== ".json" || raw.config.length > 500)) return "The daily report's config is its absolute path on this host, a .json file.";
  return null;
}

/** Splits what Site setup sends into the Project's choice and the site's details. */
export function splitCounting(counting: SiteCounting): { choice: CountingChoice; details: SiteCountDetails } {
  const { choice, where, reason, ...details } = counting as SiteCounting & { where?: string; reason?: string };
  const picked: CountingChoice = choice === "counted" ? { choice } : choice === "counted-elsewhere" ? { choice, where: where.trim() } : { choice: "not-counted", reason: reason.trim() };
  return { choice: picked, details: Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length) && value !== "")) };
}

const isPage = (file: string) => /\.html?$/i.test(file);
const leftOut = (file: string, skip: string[] = []) => skip.some((folder) => file === folder || file.startsWith(`${folder}/`));
/** The built pages counting covers: every page outside the folders left out. */
export const countedPages = (files: string[], skip?: string[]) => files.filter((file) => isPage(file) && !leftOut(file, skip));

/** The usual loader used by the analytics package, including minified and inline copies. */
export function loadsBeacon(script: string): boolean {
  const literal = /"(?:[^"\\\r\n]|\\[\s\S])*"|'(?:[^'\\\r\n]|\\[\s\S])*'/.source;
  const template = /`(?:[^`\\]|\\[\s\S])*`/.source;
  const quoted = `${literal}|${template}`;
  const name = /[$a-zA-Z_][\w$]*/.source;
  const assign = /\.src\s*=\s*|\.setAttribute\(\s*["']src["']\s*,\s*/.source;
  const comment = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/.source;
  const term = `${quoted}|${name}`;
  const expression = `(?:${term})(?:\\s*\\+\\s*(?:${term}))*`;
  const tokens = new RegExp(`${comment}|\\b(?:const|let|var)\\s+(${name})\\s*=\\s*(${expression})|(?:${assign})(${expression})|${quoted}`, "g");
  const parts = new RegExp(term, "g");
  const substitutions = new RegExp(`\\$\\{\\s*(${literal}|${name})\\s*\\}`, "g");
  const bindings = new Map<string, string>();
  const unresolvedSources: string[] = [];
  const maxValueLength = 4_096;
  const literalOrName = (part: string) => /^["']/.test(part) ? part.slice(1, -1) : bindings.get(part);
  const expandTemplate = (part: string) => {
    let length = part.length - 2;
    return part.slice(1, -1).replace(substitutions, (match, item: string) => {
      const value = literalOrName(item);
      if (value === undefined || length - match.length + value.length > maxValueLength) return match;
      length += value.length - match.length;
      return value;
    });
  };
  // Fold only static strings. Bound expansion when a script repeatedly concatenates the same binding.
  const staticString = (text: string): string | undefined => {
    let value = "";
    for (const [part] of text.matchAll(parts)) {
      const resolved = part.startsWith("`") ? expandTemplate(part) : literalOrName(part);
      if (resolved === undefined || resolved.includes("${") || value.length + resolved.length > maxValueLength) return undefined;
      value += resolved;
    }
    return value;
  };
  const beaconAddress = (value: string | undefined) => {
    if (!value || !/^(?:https:)?\/\//i.test(value)) return false;
    const url = URL.parse(value, BEACON_SRC);
    return url !== null && isBeacon(url);
  };
  for (const [, binding, initializer, source] of script.matchAll(tokens)) {
    if (binding) {
      const value = staticString(initializer);
      if (value === undefined) bindings.delete(binding);
      else bindings.set(binding, value);
    }
    if (source) {
      const value = staticString(source);
      if (beaconAddress(value)) return true;
      if (value === undefined) unresolvedSources.push(source);
    }
  }
  return unresolvedSources.some((source) => beaconAddress(staticString(source)));
}

/** One entry per script element. The data-cf-beacon attribute configures a tag and doesn't load another one. */
export function beaconReferences(html: string, page: URL): { direct: string[]; scripts: URL[] } {
  const direct: string[] = [];
  const scripts: URL[] = [];
  const modules = new Set<string>();
  // Consume comments and inert text whole, so a script example on the page isn't a load.
  const elements = /<!--[\s\S]*?(?:-->|$)|<(template|textarea|title|style|noscript|xmp)(?=[\s/>])[^>]*>[\s\S]*?<\/\1\s*>|<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  for (const [, , attributes, script] of html.matchAll(elements)) {
    if (attributes === undefined) continue;
    const attrs = new Map<string, string>();
    for (const [, name, , double, single, bare] of attributes.matchAll(/([^\s=/"'<>]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
      if (!attrs.has(name.toLowerCase())) attrs.set(name.toLowerCase(), double ?? single ?? bare ?? "");
    }
    const type = (attrs.get("type") ?? "").trim().toLowerCase();
    if ((type && type !== "module" && !/^(?:text|application)\/(?:java|ecma)script$/.test(type)) || attrs.has("nomodule")) continue;
    if (!attrs.has("src")) {
      if (loadsBeacon(script)) direct.push("an inline script");
      continue;
    }
    const url = URL.parse(attrs.get("src") ?? "", page);
    if (!url || !attrs.get("src")) continue;
    url.hash = "";
    if (type === "module") {
      if (modules.has(url.href)) continue;
      modules.add(url.href);
    }
    if (isBeacon(url)) direct.push("the Cloudflare script tag");
    else if (url.origin === page.origin) scripts.push(url);
  }
  return { direct, scripts };
}

const fileUrlPath = (file: string) => "/" + file.split("/").map(encodeURIComponent).join("/");

function builtBeaconLoads(outDir: string, files: string[], pages: string[], address: string): Map<string, string[]> {
  const byUrl = new Map(files.map((file) => [fileUrlPath(file), file]));
  const scripts = new Map<string, boolean>();
  return new Map(pages.map((page) => {
    const url = new URL(fileUrlPath(page), address);
    const { direct, scripts: refs } = beaconReferences(readFileSync(path.join(outDir, page), "utf8"), url);
    const loaders = refs.flatMap((src) => {
      let key: string;
      try {
        // Match the built file keys without turning an encoded slash into a path separator.
        key = src.pathname.split("/").map((part) => encodeURIComponent(decodeURIComponent(part))).join("/");
      } catch {
        return [];
      }
      const file = byUrl.get(key);
      if (!file) return [];
      if (!scripts.has(file)) {
        const at = path.join(outDir, file);
        scripts.set(file, statSync(at).size < 2_000_000 && loadsBeacon(readFileSync(at, "utf8")));
      }
      return scripts.get(file) ? [file] : [];
    });
    return [page, [...direct, ...loaders]];
  }));
}

export interface TagResult {
  /** Pages Preview added Cloudflare's tag to. */
  added: number;
  /** The build already counts itself, so nothing was added. */
  own: boolean;
  /** In a build that counts itself, the pages it leaves uncounted; absent when there are none. */
  uncounted?: number;
}

/**
 * For a counted site with a token: when no counted page carries the tag already, adds it to every counted page,
 * before the closing body (or at the end). A site that counts itself needs no added tag.
 */
function addTag(outDir: string, pages: string[], details: SiteCountDetails, tagged: number): TagResult {
  if (tagged) return { added: 0, own: true, ...(tagged < pages.length ? { uncounted: pages.length - tagged } : {}) };
  if (!details.token) return { added: 0, own: false };
  const tag = tagFor(details.token);
  for (const page of pages) {
    const file = path.join(outDir, page);
    const html = readFileSync(file, "utf8");
    const at = html.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
    writeFileSync(file, at >= 0 ? `${html.slice(0, at)}${tag}${html.slice(at)}` : `${html}${tag}`);
  }
  return { added: pages.length, own: false };
}

/** The sources a policy's directive allows, for the first of `names` it has; null when it has none. */
function sourcesOf(policy: string, names: string[]): string[] | null {
  const directives = new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).filter((words) => words[0]).map(([name, ...rest]) => [name.toLowerCase(), rest.map((word) => word.toLowerCase())]));
  for (const name of names) if (directives.has(name)) return directives.get(name)!;
  return null;
}

function allows(sources: string[] | null, host: string, script: boolean): boolean {
  if (!sources) return true;
  if (script && sources.includes("'strict-dynamic'")) return false;
  return sources.some((source) => {
    const bare = source.replace(/^https:\/\//, "").replace(/\/.*$/, "");
    return source === "*" || source === "https:" || bare === host || (bare === "*.cloudflareinsights.com" && host !== "cloudflareinsights.com");
  });
}

/** What in a security policy stops Cloudflare's tag loading or sending its count; empty when nothing does. */
export function policyBlocks(policy: string): string[] {
  const out: string[] = [];
  if (!allows(sourcesOf(policy, ["script-src-elem", "script-src", "default-src"]), "static.cloudflareinsights.com", true)) out.push("its scripts must allow https://static.cloudflareinsights.com");
  if (!allows(sourcesOf(policy, ["connect-src", "default-src"]), "cloudflareinsights.com", false)) out.push("its connections must allow https://cloudflareinsights.com");
  return out;
}

/** The addresses a built page answers at: a folder's index at the folder, any other page with and without its ending. */
function addressesOf(page: string): string[] {
  const at = `/${page}`;
  if (/\/index\.html?$/i.test(at)) return [at.replace(/index\.html?$/i, "")];
  return [at, at.replace(/\.html?$/i, "")];
}

/** Whether a `_headers` rule's path covers an address: `*` is anything, `:name` one part of the path. */
function ruleCovers(rule: string, address: string): boolean {
  const bare = rule.replace(/^https?:\/\/[^/]+/i, "");
  const pattern = bare.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-z]\w*/gi, "[^/]+")).join(".*");
  return new RegExp(`^${pattern}$`).test(address);
}

/** The security policies `_headers` gives one page: every rule that covers it, in order, less the ones a later rule takes off. */
function headerPolicies(text: string, page: string): string[] {
  const addresses = addressesOf(page);
  let covered = false;
  let kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (!/^\s/.test(line)) covered = addresses.some((address) => ruleCovers(line.trim(), address));
    else if (covered && /^\s+!\s*content-security-policy\s*$/i.test(line)) kept = [];
    else if (covered) {
      const m = /^\s+content-security-policy\s*:\s*(.+)$/i.exec(line);
      if (m) kept.push(m[1]);
    }
  }
  return kept;
}

/** The security policies these pages get: from _headers, and from a page's own meta tag. */
function policies(outDir: string, files: string[], pages: string[]): { where: string; policy: string }[] {
  const out: { where: string; policy: string }[] = [];
  if (files.includes("_headers")) {
    const text = readFileSync(path.join(outDir, "_headers"), "utf8");
    for (const policy of new Set(pages.flatMap((page) => headerPolicies(text, page)))) out.push({ where: "_headers", policy });
  }
  for (const page of pages) {
    for (const meta of readFileSync(path.join(outDir, page), "utf8").match(/<meta\b[^>]*>/gi) ?? []) {
      if (!/http-equiv\s*=\s*["']?content-security-policy["'\s>/]/i.test(meta)) continue;
      const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(meta);
      if (content) out.push({ where: page, policy: (content[1] ?? content[2]).replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&") });
    }
  }
  return out;
}

/**
 * Why Publish is refused for counting, a line each: no choice made; a counted site whose pages lack the tag,
 * or whose security policy blocks it where the tag is; an uncounted site that carries it. Folders left out aren't
 * looked at. A build that counts itself (`own`) decides which of its pages count, such as leaving out the frames
 * other sites embed: only its front page must carry the tag, and Preview says how many pages don't.
 */
function countingRefusals(outDir: string, files: string[], choice: CountingChoice | null, details: SiteCountDetails, pages: string[], tagged: string[], own = false): string[] {
  if (!choice) return ["Choose whether this site's visits are counted, in its settings"];
  if (choice.choice === "counted-elsewhere") return [];
  const list = (some: string[]) => `${some.slice(0, 3).join(", ")}${some.length > 3 ? ` and ${some.length - 3} more` : ""}`;
  if (choice.choice === "not-counted") {
    return tagged.length ? [`This site is marked not counted, but Cloudflare's counting tag is in ${list(tagged)}. Take it out, or choose counted`] : [];
  }
  const out: string[] = [];
  const without = pages.filter((page) => !tagged.includes(page) && (!own || page === "index.html"));
  if (without.length) {
    out.push(details.token || tagged.length
      ? `Visits are counted, but ${list(without)} ${without.length === 1 ? "has" : "have"} no Cloudflare tag. Add it there, or leave the folder out of counting`
      : "Visits are counted, but the build has no Cloudflare tag and no public token to add one. Add the token in the site's settings");
  }
  if (tagged.length) {
    for (const { where, policy } of policies(outDir, files, tagged)) {
      const blocks = policyBlocks(policy);
      if (blocks.length) out.push(`The site's security policy in ${where} blocks Cloudflare's tag: ${blocks.join(", and ")}`);
    }
  }
  return out;
}

/** Inspect the site's own build before adding a tag, then apply the existing counting checks. */
export function prepareCounting(outDir: string, files: string[], choice: CountingChoice | null, details: SiteCountDetails, address: string) {
  const pages = countedPages(files, details.skip);
  const loads = builtBeaconLoads(outDir, files, pages, address);
  const tagged = pages.filter((page) => loads.get(page)?.length);
  const tag = choice?.choice === "counted" ? { ...addTag(outDir, pages, details, tagged.length), skip: details.skip ?? [] } : null;
  return { tag, refused: [...duplicateTagMessages(loads), ...countingRefusals(outDir, files, choice, details, pages, tag?.added ? pages : tagged, tag?.own)] };
}

function duplicateTagMessages(loads: Map<string, string[]>): string[] {
  return [...loads].flatMap(([page, from]) => {
    if (from.length < 2) return [];
    const how = [...new Set(from)].join(" and ");
    return [`${page} loads Cloudflare's counting tag more than once (from ${how}). Take out the extra tag or the script that adds it, so the page counts visits once`];
  });
}

/** Saved previews may predate the duplicate check. Inspect their verified files before sending them. */
export function builtDuplicateTags(outDir: string, files: string[], address: string, skip?: string[]): string[] {
  return duplicateTagMessages(builtBeaconLoads(outDir, files, countedPages(files, skip), address));
}

// The daily report's config.

/** Where the daily report's config stands for this site. */
export interface ReportEntry {
  state: "written" | "hand-made" | "waiting" | "absent" | "removed" | "bad";
  words: string;
}

interface ConfigSite { key?: unknown; siteTag?: unknown; host?: unknown; url?: unknown; addedBy?: unknown }
type Config = { accountTag?: unknown; sites: ConfigSite[] } & Record<string, unknown>;

/** The config, or why it can't be used. Nothing is written to a config that fails here. */
export function readReportConfig(file: string): { ok: true; config: Config; indent: string; mode: number } | { ok: false; why: string } {
  if (!existsSync(file)) return { ok: false, why: "it isn't there" };
  let text: string;
  let config: unknown;
  try {
    text = readFileSync(file, "utf8");
    config = JSON.parse(text);
  } catch {
    return { ok: false, why: "it isn't readable JSON" };
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) return { ok: false, why: "it isn't a JSON object" };
  const sites = (config as Config).sites;
  if (!Array.isArray(sites)) return { ok: false, why: "it has no sites list" };
  const keys = sites.map((site) => (site && typeof site === "object" ? site.key : undefined));
  if (keys.some((key) => typeof key !== "string" || !key)) return { ok: false, why: "a site in it has no key" };
  if (new Set(keys).size !== keys.length) return { ok: false, why: "two sites in it share a key" };
  return { ok: true, config: config as Config, indent: /\n\t/.test(text) ? "\t" : "  ", mode: statSync(file).mode & 0o777 };
}

const hostsOf = (site: ConfigSite): string[] => (Array.isArray(site.host) ? site.host.filter((host): host is string => typeof host === "string") : typeof site.host === "string" ? [site.host] : []);
const ARCADIA = "arcadia";

/** What the config says about this site now, without writing anything. */
export function reportEntryState(file: string, key: string): ReportEntry {
  const read = readReportConfig(file);
  if (!read.ok) return { state: "bad", words: `The daily report's config, ${file}, can't be used: ${read.why}. It was left as it is.` };
  const site = read.config.sites.find((one) => one.key === key);
  if (!site) return { state: "absent", words: `${key} isn't in the daily report's config yet.` };
  return site.addedBy === ARCADIA
    ? { state: "written", words: `${key} is in the daily report's config, so the next daily report counts it.` }
    : { state: "hand-made", words: `The daily report's config has a hand-made entry for ${key}; it is kept as it is.` };
}

function writeConfig(file: string, config: Config, indent: string, mode: number): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, indent)}\n`, { mode: mode || 0o600 });
  renameSync(tmp, file);
}

/**
 * Writes a counted site into the daily report's config, or takes Arcadia's own entry out when it isn't counted.
 * Everything else in the config stays: its account, email, key name and every hand-made entry. A config that
 * can't be used is left alone and named. Sites that share a tag must each have their own address filter.
 */
export function syncReportEntry(file: string, input: { key: string; counted: boolean; name: string; url: string; siteTag?: string; hosts: string[] }): ReportEntry {
  const read = readReportConfig(file);
  if (!read.ok) return { state: "bad", words: `The daily report's config, ${file}, can't be used: ${read.why}. It was left as it is.` };
  const { config, indent, mode } = read;
  const at = config.sites.findIndex((site) => site.key === input.key);
  const existing = at >= 0 ? config.sites[at] : null;
  if (existing && existing.addedBy !== ARCADIA) {
    return { state: "hand-made", words: input.counted
      ? `The daily report's config has a hand-made entry for ${input.key}; it is kept as it is.`
      : `The daily report's config still has a hand-made entry for ${input.key}; it is kept as it is, so the report counts it until you take it out.` };
  }
  if (!input.counted) {
    if (!existing) return { state: "absent", words: `${input.key} isn't in the daily report's config.` };
    writeConfig(file, { ...config, sites: config.sites.filter((_, index) => index !== at) }, indent, mode);
    return { state: "removed", words: `${input.key} was taken out of the daily report's config.` };
  }
  if (!input.siteTag) return { state: "waiting", words: `${input.key} goes in the daily report's config once its Web Analytics site tag is in its settings.` };
  if (!input.hosts.length) return { state: "waiting", words: `${input.key} needs an address filter before it goes in the daily report's config.` };
  if (typeof config.accountTag !== "string" || !TAG.test(config.accountTag)) return { state: "bad", words: `The daily report's config, ${file}, can't be used: it has no account for new sites. It was left as it is.` };
  for (const other of config.sites) {
    if (other.key === input.key || other.siteTag !== input.siteTag) continue;
    const theirs = hostsOf(other);
    if (!theirs.length) return { state: "bad", words: `${String(other.key)} shares this Cloudflare tag and has no address filter in the daily report's config, so its numbers would include this site's. Give it a host there; nothing was written.` };
    const both = theirs.filter((host) => input.hosts.includes(host));
    if (both.length) return { state: "bad", words: `${String(other.key)} already filters on ${both.join(" and ")} with this tag, so the two sites would count the same visits. Nothing was written.` };
  }
  const entry = {
    events: false,
    ...(existing ?? {}),
    key: input.key, name: input.name, url: input.url, siteTag: input.siteTag,
    host: input.hosts.length === 1 ? input.hosts[0] : input.hosts, ownHosts: input.hosts, addedBy: ARCADIA
  };
  const sites = existing ? config.sites.map((site, index) => (index === at ? entry : site)) : [...config.sites, entry];
  writeConfig(file, { ...config, sites }, indent, mode);
  return { state: "written", words: `${input.key} is in the daily report's config, so the next daily report counts it.` };
}

/** A host's registrable name, near enough: its last two labels. */
const domainOf = (host: string) => host.split(".").slice(-2).join(".");

/** The site tag another site on the same domain already uses in the config, when there is one. */
export function sharedTag(file: string | undefined, host: string): string | null {
  if (!file) return null;
  const read = readReportConfig(file);
  if (!read.ok) return null;
  for (const site of read.config.sites) {
    if (typeof site.siteTag !== "string" || !TAG.test(site.siteTag)) continue;
    let theirs = hostsOf(site);
    if (!theirs.length && typeof site.url === "string") try { theirs = [new URL(site.url).hostname]; } catch { /* not an address */ }
    if (theirs.some((one) => domainOf(one) === domainOf(host))) return site.siteTag;
  }
  return null;
}

/** The one prepared step for a new domain's Cloudflare tag. The operator does it; Arcadia never looks for a key. */
export function tagStep(host: string, file?: string): UsageSetup {
  const read = file ? readReportConfig(file) : null;
  const account = read?.ok && typeof read.config.accountTag === "string" && TAG.test(read.config.accountTag) ? read.config.accountTag : null;
  return {
    page: account ? `https://dash.cloudflare.com/${account}/web-analytics` : "https://dash.cloudflare.com/?to=/:account/web-analytics",
    access: `Add ${host} as a site, choose Enable with JS Snippet installation, then open Manage site`,
    keyPlace: "the public token (after \"token\" in the snippet) and the site tag go in this site's counting settings; neither is a secret",
    minutes: 5
  };
}

/** The daily report jobs this host runs (launchd plists that run the report), with their config and report folder. */
export function dailyJobs(home: string | undefined): { config: string; out: string }[] {
  if (!home) return [];
  const dir = path.join(home, "Library", "LaunchAgents");
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".plist")).sort();
  } catch {
    return [];
  }
  const unescape = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  return names.flatMap((name) => {
    let text: string;
    try {
      text = readFileSync(path.join(dir, name), "utf8");
    } catch {
      return [];
    }
    if (!/collector\/run\.mjs<\/string>/.test(text)) return [];
    const arg = (flag: string) => new RegExp(`<string>${flag}</string>\\s*<string>([^<]+)</string>`).exec(text)?.[1];
    const config = arg("--config"), out = arg("--out");
    return config && out && path.isAbsolute(unescape(config)) && path.isAbsolute(unescape(out)) ? [{ config: unescape(config), out: unescape(out) }] : [];
  });
}
