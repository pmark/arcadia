/**
 * `arcadia backup`: copy the files a Project declares to Google Drive, and
 * print their links (src/backup/projectBackup.ts, docs/project-backups.md).
 */
import type { Command } from "commander";
import { projectSlugFrom } from "../assets/workspaceAssets.js";
import { backUpProject, checkDriveFolder, defaultDriveFolder, driveLinks, prepareDriveFolder, saveDriveFolder, type SetBackup, type SetLinks } from "../backup/projectBackup.js";
import { enclosingProjectRoot, invocationRoot, resolveInvocationPath } from "../cli/invocation.js";
import { loadWorkspaceConfig } from "../workspace/config.js";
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
  const folder = loadWorkspaceConfig(configFileOf(options)).backup?.googleDrive?.folder;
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

  common(backup.command("configure [folder]").description("Choose the Google Drive folder every Project backs up to (default: \"Arcadia Backups\" in My Drive)"))
    .action((folder: string | undefined, options: Opts) => run(options, () => {
      const configFile = configFileOf(options);
      loadWorkspaceConfig(configFile);
      const chosen = prepareDriveFolder(folder ? resolveInvocationPath(folder) : defaultDriveFolder());
      saveDriveFolder(configFile, chosen);
      return { googleDrive: { folder: chosen } };
    }, (value) => [`Projects now back up to ${value.googleDrive.folder}`]));

  project(backup.command("run").description("Copy this Project's declared files to a new dated folder; preview unless --apply")
    .option("--apply", "Make the copy; without it nothing is written"))
    .action((options: Opts & { apply?: boolean }) => run(options, () => backUpProject({ ...target(options), apply: options.apply === true }), renderBackup));

  project(backup.command("links").description("Print the Google Drive links of this Project's latest backup"))
    .action((options: Opts) => run(options, () => driveLinks(target(options)), renderLinks));
}
