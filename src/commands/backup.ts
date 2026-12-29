/**
 * `arcadia backup`: copy the files a Project declares to Google Drive, and
 * print their links (src/backup/projectBackup.ts, docs/project-backups.md);
 * and back up the Arcadia workspace itself (src/backup/workspaceBackup.ts,
 * docs/workspace-backup.md).
 */
import os from "node:os";
import type { Command } from "commander";
import { projectSlugFrom } from "../assets/workspaceAssets.js";
import { backUpProject, checkDriveFolder, defaultDriveFolder, driveLinks, prepareDriveFolder, readDriveFolder, saveDriveFolder, type SetBackup, type SetLinks } from "../backup/projectBackup.js";
import { backupDue, backUpWorkspace, prepareICloudFolder, previewWorkspace, readBackupState, readWorkspaceBackupConfig, recordFailure, restoreWorkspace, saveWorkspaceBackupConfig, workspaceDestinations, writeBackupState, type WorkspaceBackupResult } from "../backup/workspaceBackup.js";
import { enclosingProjectRoot, invocationRoot, resolveInvocationPath } from "../cli/invocation.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { requireResolvedWorkspace } from "../workspace/resolve.js";

type Opts = { workspace?: string; repo?: string; set?: string; json?: boolean };

function configFileOf(options: Opts): string {
  return getWorkspacePaths(requireResolvedWorkspace({ workspace: options.workspace })).configFile;
}

function target(options: Opts): { root: string; project: string; driveFolder: string; set?: string } {
  const from = options.repo ?? invocationRoot();
  const root = enclosingProjectRoot(from);
  const project = root ? projectSlugFrom(root) : null;
  if (!root || !project) throw new Error("No Project found: run this inside a repository with a PROJECT.md, or pass --repo <path>.");
  const folder = readDriveFolder(configFileOf(options));
  if (!folder) throw new Error("Backups have nowhere to go yet: run `arcadia backup configure` once to choose the Google Drive folder.");
  return { root, project, driveFolder: checkDriveFolder(folder), set: options.set };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(0)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

export function renderBackup(sets: SetBackup[]): string[] {
  const lines = sets.flatMap((set) => {
    const size = `${set.files.length} ${set.files.length === 1 ? "file" : "files"}, ${formatBytes(set.bytes)}`;
    if (set.status === "empty") return [`${set.set}: no matching files here.`];
    if (set.status === "unchanged") return [`${set.set}: already backed up (${size})`, `  ${set.folder}`];
    if (set.status === "copied") return [`${set.set}: backed up (${size})`, `  ${set.folder}`];
    return [`${set.set}: would back up ${size}`, ...set.files.map((file) => `  ${file.path}`)];
  });
  for (const set of sets) for (const pattern of set.unmatched) lines.push(`${set.set}: nothing here matches "${pattern}".`);
  if (sets.some((set) => set.status === "preview")) lines.push("Nothing was copied. Add --apply to back up.");
  if (sets.some((set) => set.status === "copied")) lines.push("Google Drive uploads the copy in the background. `arcadia backup links` prints its links.");
  return lines;
}

export function renderLinks(sets: SetLinks[]): string[] {
  const pending = "(not in Google Drive yet)";
  const lines = sets.flatMap((set) => set.latest === null
    ? [`${set.set}: never backed up.`]
    : [`${set.set}: ${set.setLink ?? pending}`, `  Latest copy: ${set.latestLink ?? pending}`, ...set.files.map((file) => `  ${file.path}: ${file.link ?? pending}`)]);
  if (sets.some((set) => set.latest !== null)) lines.push("A link opens only for people the file or folder is shared with. Arcadia never changes sharing; do that in Google Drive.");
  return lines;
}

const MAX_NAMED = 20;

function renderSkipped(skipped: WorkspaceBackupResult["skipped"]): string[] {
  if (!skipped.length) return [];
  return [`Left out (${skipped.length}):`, ...skipped.slice(0, MAX_NAMED).map((file) => `  ${file.path}: ${file.reason}`),
    ...(skipped.length > MAX_NAMED ? [`  and ${skipped.length - MAX_NAMED} more; --json lists them all.`] : [])];
}

export function renderWorkspacePreview(preview: ReturnType<typeof previewWorkspace>, destinations: string[]): string[] {
  return [
    `Would back up ${preview.files} files, ${formatBytes(preview.bytes)} before compression, to ${destinations.join(" and ") || "nowhere yet: run `arcadia backup configure` first"}.`,
    ...preview.largest.map((folder) => `  ${folder.path}: ${formatBytes(folder.bytes)}`),
    ...renderSkipped(preview.skipped),
    "Files that hold text that looks like a key are also left out; that is checked while copying.",
    "Nothing was copied. Add --apply to back up."
  ];
}

export function renderWorkspaceBackup(result: WorkspaceBackupResult | null): string[] {
  if (!result) return ["Another workspace backup is running."];
  return [
    ...result.copies.flatMap((copy) => copy.error ? [`${copy.destination}: NOT backed up. ${copy.error}`] : [
      `${copy.destination}: backed up ${result.files} files (${formatBytes(copy.bytesAdded)} added)`,
      `  ${copy.folder}`,
      ...(copy.removed.length ? [`  Removed old copies: ${copy.removed.join(", ")}`] : []),
      ...(copy.removeError ? [`  Old copies couldn't be removed: ${copy.removeError}`] : [])
    ]),
    ...renderSkipped(result.skipped),
    "The copies upload in the background. Google Drive and iCloud show when they finish."
  ];
}

async function runAsync<T>(options: Opts, action: () => Promise<T>, text: (value: T) => string[]): Promise<void> {
  try {
    const value = await action();
    process.stdout.write(`${(options.json ? [JSON.stringify(value, null, 2)] : text(value)).join("\n")}\n`);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

/** The run the Operator app starts every hour: nothing unless the daily backup is on and a destination is due. */
export async function runDueWorkspaceBackup(workspace: string, configFile: string, now = new Date(), home = os.homedir()): Promise<WorkspaceBackupResult | null> {
  if (!readWorkspaceBackupConfig(configFile).daily) return null;
  try {
    const destinations = workspaceDestinations(configFile, home);
    const state = readBackupState(workspace);
    const due = destinations.filter(({ name }) => backupDue(state, name, now));
    return due.length ? await backUpWorkspace({ workspace, destinations: due, prune: true, now }) : null;
  } catch (error) {
    recordFailure(workspace, (error as Error).message, now);
    throw error;
  }
}

function run<T>(options: Opts, action: () => T, text: (value: T) => string[]): void {
  try {
    const value = action();
    process.stdout.write(`${(options.json ? [JSON.stringify(value, null, 2)] : text(value)).join("\n")}\n`);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

export function registerBackupCommands(program: Command): void {
  const backup = program.command("backup").description("Back up the files a Project declares in .arcadia/backup.json to Google Drive");
  const common = (command: Command) => command
    .option("--workspace <path>", "Workspace (default: the resolved Arcadia workspace)")
    .option("--json", "Print JSON");
  const project = (command: Command) => common(command)
    .option("--repo <path>", "Checkout or worktree to read (default: the one you are in)", resolveInvocationPath)
    .option("--set <name>", "Only this set");

  common(backup.command("configure [folder]").description("Choose the Google Drive folder Projects and the workspace back up to (default: \"Arcadia Backups\" in My Drive)")
    .option("--icloud", "Choose the iCloud Drive folder for a second copy of the workspace instead"))
    .action((folder: string | undefined, options: Opts & { icloud?: boolean }) => run(options, () => {
      const configFile = configFileOf(options);
      if (options.icloud) {
        const chosen = prepareICloudFolder(folder ? resolveInvocationPath(folder) : undefined);
        saveWorkspaceBackupConfig(configFile, { icloudFolder: chosen });
        return { icloud: { folder: chosen } };
      }
      const chosen = prepareDriveFolder(folder ? resolveInvocationPath(folder) : defaultDriveFolder());
      saveDriveFolder(configFile, chosen);
      return { googleDrive: { folder: chosen } };
    }, (value) => value.icloud ? [`The workspace now also backs up to ${value.icloud.folder}`] : [`Projects and the workspace now back up to ${value.googleDrive.folder}`]));

  common(backup.command("workspace").description("Copy the Arcadia workspace itself: its database, records, artifacts and settings; preview unless --apply")
    .option("--apply", "Make the copy; without it nothing is written")
    .option("--if-due", "Copy only when the daily backup is on and due, then remove copies past their keep-by (the Operator app uses this)"))
    .action(async (options: Opts & { apply?: boolean; ifDue?: boolean }) => {
      const paths = getWorkspacePaths(requireResolvedWorkspace({ workspace: options.workspace }));
      if (options.ifDue) return runAsync(options, async () => failIfNotCopied(await runDueWorkspaceBackup(paths.root, paths.configFile)), (result) => result ? renderWorkspaceBackup(result) : ["No workspace backup is due."]);
      if (options.apply) return runAsync(options, async () => failIfNotCopied(await backUpWorkspace({ workspace: paths.root, destinations: workspaceDestinations(paths.configFile) })), renderWorkspaceBackup);
      run(options, () => previewWorkspace(paths.root), (preview) => {
        const { googleDriveFolder, icloudFolder } = readWorkspaceBackupConfig(paths.configFile);
        return renderWorkspacePreview(preview, [googleDriveFolder, icloudFolder].filter((folder) => folder !== null));
      });
    });

  common(backup.command("daily [on|off]").description("Back up the workspace every day while the Operator app runs, and remove old copies; without on or off, say how it is doing"))
    .action((state: string | undefined, options: Opts) => run(options, () => {
      if (state !== undefined && state !== "on" && state !== "off") throw new Error("Say on or off.");
      const paths = getWorkspacePaths(requireResolvedWorkspace({ workspace: options.workspace }));
      if (state === "on") {
        const destinations = workspaceDestinations(paths.configFile);
        if (!destinations.length) throw new Error("Backups have nowhere to go yet: run `arcadia backup configure` once to choose the Google Drive folder.");
        const problem = destinations.find((destination) => destination.problem)?.problem;
        if (problem) throw new Error(problem);
      }
      if (state === "on" && !readWorkspaceBackupConfig(paths.configFile).daily) writeBackupState(paths.root, { ...readBackupState(paths.root), dailySince: new Date().toISOString() });
      if (state) saveWorkspaceBackupConfig(paths.configFile, { daily: state === "on" });
      return { daily: readWorkspaceBackupConfig(paths.configFile).daily, ...readBackupState(paths.root) };
    }, (value) => [
      value.daily ? "The workspace is backed up every day. The newest 7 copies and one a week for 5 weeks are kept." : "The daily workspace backup is off.",
      ...Object.entries(value.succeeded ?? {}).map(([name, at]) => `Last good copy in ${name}: ${new Date(at).toLocaleString()}`),
      ...(value.error ? [`The last try failed: ${value.error}`] : [])
    ]));

  backup.command("restore <copy> <folder>").description("Rebuild a workspace copy in a new folder and check every file; never touches the running workspace")
    .option("--json", "Print JSON")
    .action((copy: string, folder: string, options: Opts) => runAsync(options, () => restoreWorkspace(resolveInvocationPath(copy), resolveInvocationPath(folder)), (value) => [
      `Restored ${value.files} files from ${new Date(value.createdAt).toLocaleString()}. Every file matches the backup.`,
      `  ${resolveInvocationPath(folder)}`,
      ...renderSkipped(value.skipped),
      "The running workspace wasn't touched. docs/workspace-backup.md says how to switch to this one."
    ]));

  project(backup.command("run").description("Copy this Project's declared files to a new dated folder; preview unless --apply")
    .option("--apply", "Make the copy; without it nothing is written"))
    .action((options: Opts & { apply?: boolean }) => run(options, () => backUpProject({ ...target(options), apply: options.apply === true }), renderBackup));

  project(backup.command("links").description("Print the Google Drive links of this Project's latest backup"))
    .action((options: Opts) => run(options, () => driveLinks(target(options)), renderLinks));
}

function failIfNotCopied(result: WorkspaceBackupResult | null): WorkspaceBackupResult | null {
  if (result?.copies.some((copy) => copy.error)) process.exitCode = 1;
  return result;
}
