/**
 * Decision 0073: run the owning checkout's HTML ingest unchanged. The host
 * keeps PPN's immutable runs and indexes. No collector or parser lives here.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { publicSiteReader, type SiteReader } from "./releases.js";
import { ratingWeek } from "./productUsage.js";
import { type LoopStore, writeJsonAtomic } from "./store.js";

export const BASELINE = "docs/research/discoverability/ppn-marketing-baseline-2026-12-26.md";
export const PLAYBOOK = "docs/ppn-discoverability/README.md";
export interface Property { slug: string; url: string }
export interface Audit {
  runId: string;
  completedAt: string;
  auditedOrigin: string;
  measurements: { routeMeasurements: { route: string; indexable?: boolean; title?: string; description?: string; h1Count?: number }[] };
}
interface Enrollment { checkout: string; properties: Property[] }
const settings = (root: string) => join(root, "properties.json");
export const auditRoot = (store: LoopStore) => join(store.stateDir, "search-audits");

export function enrollment(root: string): Enrollment | null {
  return existsSync(settings(root)) ? JSON.parse(readFileSync(settings(root), "utf8")) as Enrollment : null;
}

// Only an explicit host setup can select a checkout to run, or add a site.
// A newly registered client or a second domain in a Project never opts in.
export function enroll(store: LoopStore, root: string, include?: string): Enrollment {
  const checkout = store.requireProject("ppn").repoPath;
  if (!readFileSync(join(checkout, BASELINE), "utf8").includes("2026-12-26")) throw new Error("Missing PPN baseline.");
  const prior = enrollment(root);
  const properties = [...(prior?.properties ?? [])];
  for (const slug of ["ppn", "martianrover", "midi-opener", "number-trek", ...(include ? [include] : [])]) {
    const project = store.readProject(slug);
    const url = project?.settings.customerPages?.[0]?.url;
    if (!url) {
      if (include === slug) throw new Error("Add the public landing page to the Project's customer pages first.");
      continue;
    }
    if (!properties.some((property) => property.slug === slug)) properties.push({ slug, url });
  }
  const config = { checkout, properties };
  writeJsonAtomic(settings(root), config, 0o600);
  return config;
}

export function latestAudit(root: string, property: Property): Audit | null {
  const index = join(root, "indexes", property.slug, "trend.json");
  if (!existsSync(index)) return null;
  const { runs } = JSON.parse(readFileSync(index, "utf8")) as { runs: { runId: string }[] };
  const latest = runs[0]?.runId;
  if (!latest || !/^[a-z0-9._-]+$/i.test(latest)) return null;
  const run = JSON.parse(readFileSync(join(root, "runs", property.slug, latest + ".json"), "utf8")) as Audit;
  const url = new URL(property.url);
  if (run.runId !== latest || run.auditedOrigin !== url.origin || run.measurements.routeMeasurements[0]?.route !== url.pathname) {
    throw new Error("The stored audit belongs to a different page.");
  }
  return run;
}

export async function auditPage(root: string, checkout: string, property: Property, now: Date, read: SiteReader = publicSiteReader): Promise<Audit> {
  const previous = latestAudit(root, property);
  if (previous && ratingWeek(new Date(previous.completedAt)) === ratingWeek(now)) return previous;
  const url = new URL(property.url);
  const page = await read(url.href);
  if (page.status !== 200 || !page.body.trim() || (page.url && page.url !== url.href)) throw new Error("The public page couldn't be verified.");
  const scratch = await mkdtemp(join(tmpdir(), "product-audit-"));
  try {
    const file = join(scratch, "landing.html");
    await writeFile(file, page.body);
    const args = ["--import", import.meta.resolve("tsx"), "src/cli/ingest.ts", "--root", root, "--site", property.slug,
      "--origin", url.origin, "--html", url.pathname + "=" + file, "--note",
      "Public landing page HTML only. No rankings or Lighthouse scores. " + PLAYBOOK + (property.slug === "ppn" ? " · " + BASELINE : "")];
    if (previous) args.push("--kind", "recurring", "--predecessor", previous.runId);
    await promisify(execFile)(process.execPath, args, {
      cwd: join(checkout, "packages/seo-audit"), timeout: 30_000, env: { PATH: process.env.PATH }
    });
    const run = latestAudit(root, property);
    if (!run || run.runId === previous?.runId) throw new Error("No new saved audit.");
    return run;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
