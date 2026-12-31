/**
 * Which projects have Experiments on (docs/proposals/lab-in-any-project.md, step 2), and why one
 * can't. The list lives in the host's web state as experiments-on.json ({ "projects": [...] }):
 * off for every project until the operator turns it on. Turning off only takes the project out
 * of the list; its experiments, branches, saves and idea boards stay, so turning on again
 * brings the same ones back.
 *
 * Experiments never reach customers by themselves, so turning them on is refused while the
 * project's published folder could include experiments/ or its deploy settings could send a
 * trial branch live. The same check runs again before each new experiment, and Publish refuses
 * a build that holds experiments/ while they are on (publishing/projectSite.ts).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EXPERIMENT_NAME } from "../src/contract/lab.ts";
import type { SiteSettings } from "../../../src/loop/sitePublish.ts";

export const EXPERIMENTS_ON_FILE = "experiments-on.json";

function readList(webState: string): string[] {
  try {
    const saved = (JSON.parse(readFileSync(join(webState, EXPERIMENTS_ON_FILE), "utf8")) as { projects?: unknown }).projects;
    return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string" && EXPERIMENT_NAME.test(p)) : [];
  } catch {
    return [];
  }
}

/** The projects whose Experiments are on. Read every time, so turning off takes effect at once. */
export function projectsWithExperiments(webState: string): Set<string> {
  return new Set(readList(webState));
}

export function experimentsOnFor(webState: string, slug: string): boolean {
  return projectsWithExperiments(webState).has(slug);
}

/** Puts a project in the list or takes it out. Nothing else changes: no experiment, branch, save or idea is deleted. */
export function setExperimentsOn(webState: string, slug: string, on: boolean): void {
  const now = new Set(readList(webState));
  if (on) now.add(slug);
  else now.delete(slug);
  const file = join(webState, EXPERIMENTS_ON_FILE);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ projects: [...now].sort() }, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
}

const OWN_CONFIGS = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"];
/** A folder that holds experiments/: the repository's top, or experiments/ itself or inside it. */
const holdsExperiments = (folder: string) => {
  const f = folder.replace(/^\.\//, "").replace(/\/+$/, "");
  return f === "" || f === "." || f === "experiments" || f.startsWith("experiments/");
};
/** A workflow that deploys somewhere. */
const DEPLOYS = /\b(?:wrangler(?:-action)?|pages)\b[^\n]*\b(?:deploy|publish)\b|cloudflare\/wrangler-action|cloudflare\/pages-action|actions\/deploy-pages|peaceiris\/actions-gh-pages|\bvercel\b|\bnetlify\b[^\n]*\bdeploy\b|\bfirebase\b[^\n]*\bdeploy\b|\bfly\s+deploy\b/i;

export interface OutputFacts {
  title: string;
  /** The project's own checkout on this host. */
  repoPath: string;
  /** Its site's settings for Publish (sites.json), or null when it has none. */
  site: SiteSettings | null;
  /** The files its site last published, relative to the built folder; empty when it never has. */
  published: string[];
}

/**
 * Why the project's published output could include its experiments, or null when it can't.
 * Read from the host's site settings, the last publish, the project's own Cloudflare config and
 * its GitHub workflows. Never runs anything.
 */
export function outputProblem(facts: OutputFacts): string | null {
  const { title, repoPath, site } = facts;
  if (site && holdsExperiments(site.out)) {
    return site.out === "." || site.out === ""
      ? `${title}'s site publishes its whole folder, so experiments/ would go live with it. In its Site settings, set the folder to the one its build makes (like dist), then turn Experiments on.`
      : `${title}'s site publishes ${site.out}, which is where experiments go. Set its Site folder to another one first.`;
  }
  const shipped = facts.published.find((file) => file === "experiments" || file.startsWith("experiments/"));
  if (shipped) return `${title}'s last published site had ${shipped} in it, so its build copies experiments/. Change the build so it leaves experiments/ out, publish once, then turn Experiments on.`;
  for (const name of OWN_CONFIGS) {
    const file = join(repoPath, name);
    if (!existsSync(file)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return `Couldn't read ${title}'s ${name}, so it isn't known what it serves. Experiments stay off.`;
    }
    const served = /["']?directory["']?\s*[:=]\s*["']([^"']*)["']/.exec(text)?.[1];
    if (served !== undefined && holdsExperiments(served)) return `${title}'s ${name} serves ${served === "" || served === "." || served === "./" ? "its whole folder" : served}, so experiments/ would go live with it. Point it at the built site's folder first.`;
    const site = /\[site\][^[]*bucket\s*=\s*["']([^"']*)["']/.exec(text)?.[1];
    if (site !== undefined && holdsExperiments(site)) return `${title}'s ${name} serves its whole folder, so experiments/ would go live with it. Point it at the built site's folder first.`;
  }
  const flows = join(repoPath, ".github", "workflows");
  let names: string[] = [];
  try {
    names = readdirSync(flows).filter((n) => /\.ya?ml$/i.test(n));
  } catch {
    names = [];
  }
  for (const name of names.sort()) {
    let text: string;
    try {
      text = readFileSync(join(flows, name), "utf8");
    } catch {
      return `Couldn't read ${title}'s workflow ${name}, so it isn't known whether a trial branch would deploy. Experiments stay off.`;
    }
    if (!DEPLOYS.test(text)) continue;
    const on = /^on\s*:([\s\S]*?)^(?:jobs|permissions|env|concurrency|defaults|name|run-name)\s*:/m.exec(text)?.[1] ?? /^on\s*:.*$/m.exec(text)?.[0] ?? "";
    if (/\bpull_request(?:_target)?\b/.test(on)) return `${title}'s workflow ${name} deploys on pull requests, and every experiment starts as one. Make it deploy only from main first.`;
    if (/\bpush\b/.test(on) && !/\bbranches\s*:/.test(on)) return `${title}'s workflow ${name} deploys on a push to any branch, and every experiment is pushed to its own. Make it deploy only from main first.`;
  }
  return null;
}
