/**
 * `arcadia asset`: keep development media in the workspace, not the
 * repository (src/assets/workspaceAssets.ts, docs/assets.md).
 */
import path from "node:path";
import type { Command } from "commander";
import { resolveWorkspace } from "../workspace/resolve.js";
import { LoopStore } from "../loop/store.js";
import {
  type AssetRef,
  addAsset,
  assetFile,
  assetUrl,
  formatAssetRef,
  listAssets,
  parseAssetRef,
  projectSlugFrom,
  safeAssetKey,
  safeProjectSlug
} from "../assets/workspaceAssets.js";

type Opts = { workspace?: string; project?: string; json?: boolean };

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
  const slug = projectSlugFrom(process.env.ARCADIA_INVOKED_FROM?.trim() || process.cwd());
  if (!slug) throw new Error("No Project found: run inside a repository with a PROJECT.md, or pass --project <slug>.");
  return slug;
}

/** The loop's app URL, for links; null when the loop state or its URL is absent. */
function appUrl(workspace: string): string | null {
  try {
    return new LoopStore(path.join(workspace, "loop")).readConfig().appUrl ?? null;
  } catch {
    return null;
  }
}

function print(options: Opts, value: unknown, text: () => string[]): void {
  process.stdout.write(`${(options.json ? [JSON.stringify(value, null, 2)] : text()).join("\n")}\n`);
}

function run(action: () => void): () => void {
  return () => {
    try {
      action();
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 1;
    }
  };
}

export function registerAssetCommands(program: Command): void {
  const asset = program.command("asset").description("Keep development media (screenshots, captures, concept art) in the workspace instead of the repository");
  const common = (command: Command) => command
    .option("--workspace <path>", "Workspace (default: the resolved Arcadia workspace)")
    .option("--project <slug>", "Project slug (default: PROJECT.md's slug in this repository)")
    .option("--json", "Print JSON");

  common(asset.command("add <folder> <files...>").description("Copy files into the workspace under <folder> (e.g. design/task-session) and print the refs to cite")
    .option("--replace", "Overwrite an asset that already exists"))
    .action((folder: string, files: string[], options: Opts & { replace?: boolean }) => run(() => {
      const workspace = workspaceOf(options);
      const project = projectOf(options);
      const base = folder.replace(/^\/+|\/+$/g, "");
      const refs: AssetRef[] = files.map((file) => {
        const key = safeAssetKey(base ? `${base}/${path.basename(file)}` : path.basename(file));
        if (!key) throw new Error(`Can't store ${file} under "${folder}": use plain names (letters, digits, . _ -) and a media extension.`);
        return { project, key };
      });
      const url = appUrl(workspace);
      const added = refs.map((ref, i) => ({ ...addAsset(workspace, ref, files[i], { replace: options.replace }), url: url ? assetUrl(url, ref) : null }));
      print(options, added, () => added.map((a) => `${a.replaced ? "Replaced" : "Added"} ${a.ref} (${a.bytes} bytes)${a.url ? `\n  ${a.url}` : ""}`));
    })());

  common(asset.command("list [folder]").description("List a Project's workspace assets, optionally under a folder"))
    .action((folder: string | undefined, options: Opts) => run(() => {
      const workspace = workspaceOf(options);
      const project = projectOf(options);
      const prefix = folder ? `${folder.replace(/^\/+|\/+$/g, "")}/` : "";
      const assets = listAssets(workspace, project, prefix);
      print(options, assets, () => assets.length ? assets.map((a) => `${a.ref}  ${a.bytes} bytes`) : [`No assets for ${project}${prefix ? ` under ${prefix}` : ""}.`]);
    })());

  common(asset.command("path <ref>").description("Print the local file and app link for asset:<project>/<key>"))
    .action((raw: string, options: Opts) => run(() => {
      const ref = parseAssetRef(raw);
      if (!ref) throw new Error(`Not an asset ref: ${raw}. Expected asset:<project>/<folder>/<file>.`);
      const workspace = workspaceOf(options);
      const url = appUrl(workspace);
      const value = { ref: formatAssetRef(ref), file: assetFile(workspace, ref), url: url ? assetUrl(url, ref) : null };
      print(options, value, () => [value.file, ...(value.url ? [value.url] : [])]);
    })());
}
