/**
 * `arcadia report deliver|open|list|history|check`: keep a local Markdown
 * report as verified revisions in the workspace (src/assets/reportRevisions.ts,
 * docs/assets.md "Draft reports"). Any checkout of the Project opens them
 * through its project context (PROJECT.md's slug and the resolved workspace),
 * after the worktree that wrote them is gone. Nothing is committed or published.
 */
import { lstatSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { resolveWorkspace } from "../workspace/resolve.js";
import { projectSlugFrom, safeProjectSlug } from "../assets/workspaceAssets.js";
import {
  ReportError,
  deliverReport,
  listReports,
  openReport,
  readLocalReport,
  reportHistory,
  reportNameFrom,
  reportState,
  safeReportName
} from "../assets/reportRevisions.js";

type Opts = { workspace?: string; project?: string; json?: boolean };

function here(): string {
  return process.env.ARCADIA_INVOKED_FROM?.trim() || process.cwd();
}

function workspaceOf(options: Opts): string {
  const workspace = resolveWorkspace({ workspace: options.workspace }).workspacePath;
  if (!workspace) throw new Error("No workspace resolved: pass --workspace <path> or set ARCADIA_WORKSPACE.");
  return workspace;
}

function projectOf(options: Opts): string {
  if (options.project !== undefined) {
    const slug = safeProjectSlug(options.project);
    if (!slug) throw new Error(`--project must be a Project slug (lowercase letters, digits and -), got ${options.project}.`);
    return slug;
  }
  const slug = projectSlugFrom(here());
  if (!slug) throw new Error("No Project found: run inside a checkout with a PROJECT.md, or pass --project <slug>.");
  return slug;
}

/** The checkout root containing dir: the nearest folder with PROJECT.md or .git. */
function checkoutRoot(dir: string): string {
  let at = path.resolve(dir);
  for (;;) {
    if (existsAny(at, ["PROJECT.md", ".git"])) return at;
    const parent = path.dirname(at);
    if (parent === at) return path.resolve(dir);
    at = parent;
  }
}

function existsAny(dir: string, names: string[]): boolean {
  return names.some((name) => Boolean(lstatSync(path.join(dir, name), { throwIfNoEntry: false })));
}

function short(sha: string): string {
  return `sha256:${sha.slice(0, 12)}`;
}

function run(action: () => void): () => void {
  return () => {
    try {
      action();
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = error instanceof ReportError && error.code === "pending" ? 3 : 1;
    }
  };
}

function out(options: Opts, value: unknown, text: () => string[]): void {
  process.stdout.write(`${(options.json ? [JSON.stringify(value, null, 2)] : text()).join("\n")}\n`);
}

export function registerDraftReportCommands(report: Command): void {
  const common = (command: Command) => command
    .option("--workspace <path>", "Workspace (default: the resolved Arcadia workspace)")
    .option("--project <slug>", "Project slug (default: PROJECT.md's slug in this checkout)")
    .option("--json", "Print JSON");

  common(report.command("deliver <file>").description("Keep a local Markdown report as a verified revision in the workspace, never in git")
    .option("--name <name>", "Report name (default: the file's name)"))
    .action((file: string, options: Opts & { name?: string }) => run(() => {
      const root = checkoutRoot(here());
      const done = deliverReport({ workspacePath: workspaceOf(options), project: projectOf(options), repoRoot: root, file: path.resolve(here(), file), name: options.name });
      const { bytes: _bytes, markdown: _markdown, ...value } = done;
      out(options, value, () => [
        done.created
          ? `Delivered ${done.name} revision ${done.revision.number} (${short(done.revision.sha256)}, ${done.revision.bytes} bytes)${done.revision.supersedes ? `, superseding revision ${done.revision.supersedes}` : ""}.`
          : `${done.name} revision ${done.revision.number} already has these bytes (${short(done.revision.sha256)}); nothing new.`,
        `Open it from any checkout of ${done.project}: arcadia report open ${done.name}`
      ]);
    })());

  common(report.command("open <name>").description("Print a delivered report's exact bytes from the workspace (latest revision, or --revision)")
    .option("--revision <n>", "An earlier revision's number"))
    .action((name: string, options: Opts & { revision?: string }) => run(() => {
      const number = options.revision === undefined ? undefined : Number(options.revision);
      if (number !== undefined && !(Number.isInteger(number) && number > 0)) throw new Error(`--revision must be a revision number, got ${options.revision}.`);
      const opened = openReport(workspaceOf(options), projectOf(options), name, number);
      if (options.json) {
        const { bytes: _bytes, ...value } = opened;
        out(options, value, () => []);
        return;
      }
      process.stderr.write(`${opened.name} revision ${opened.revision.number} (${short(opened.revision.sha256)})${opened.superseded ? ", superseded by a later revision" : ""}\n`);
      process.stdout.write(opened.bytes);
    })());

  common(report.command("list").description("List a Project's delivered reports and their states"))
    .action((options: Opts) => run(() => {
      const project = projectOf(options);
      const reports = listReports(workspaceOf(options), project);
      out(options, reports, () => reports.length
        ? reports.map((r) => `${r.name}  ${r.state}${r.latest ? `  revision ${r.latest.number} ${short(r.latest.sha256)}` : ""}  ${r.title}`)
        : [`No delivered reports for ${project}.`]);
    })());

  common(report.command("history <name>").description("Every revision of a delivered report, oldest first"))
    .action((name: string, options: Opts) => run(() => {
      const history = reportHistory(workspaceOf(options), projectOf(options), name);
      out(options, history, () => history.length
        ? history.map((r) => `revision ${r.number}  ${short(r.sha256)}  ${r.bytes} bytes  ${r.deliveredAt}${r.supersedes ? `  supersedes ${r.supersedes}` : ""}`)
        : [`No revisions of ${name}.`]);
    })());

  common(report.command("check <file>").description("Say whether a local report is local, pending, available, stale or missing in the workspace")
    .option("--name <name>", "Report name (default: the file's name)"))
    .action((file: string, options: Opts & { name?: string }) => run(() => {
      const local = readLocalReport(checkoutRoot(here()), path.resolve(here(), file));
      const name = options.name !== undefined ? safeReportName(options.name) : reportNameFrom(local.rel);
      if (!name) throw new Error("Pick a report name with --name: lowercase letters, digits and dashes.");
      const state = reportState(workspaceOf(options), projectOf(options), name, local);
      out(options, state, () => [`${state.name}: ${state.state}. ${state.reason}`]);
    })());
}
