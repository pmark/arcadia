// Deterministic guard (#2488): tracked files over 1 MiB must be allowlisted at
// their recorded size, and the whole tracked tree must stay under its cap.
// Media (raster images, video, audio, PDF) may be tracked only under the roots
// or files in scripts/committed-media.json; development media belong in the
// workspace (`arcadia asset add`, docs/assets.md).
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MiB = 1024 * 1024;
export const FILE_LIMIT = MiB;
export const TREE_LIMIT = 62 * MiB; // under the 64 MiB host capture limit

export const MEDIA = /\.(png|jpe?g|gif|webp|avif|heic|bmp|tiff?|psd|mp4|mov|webm|m4v|mp3|m4a|wav|flac|ogg|aac|pdf)$/i;

export function mediaAllowed(p, committed = { roots: [], files: [] }) {
  return (committed.roots ?? []).some((root) => p.startsWith(root)) || (committed.files ?? []).includes(p);
}

export function evaluate(files, allowlist, committed) {
  const errors = [];
  const media = [];
  let total = 0;
  for (const { path: p, size } of files) {
    total += size;
    if (committed && MEDIA.test(p) && !mediaAllowed(p, committed)) media.push(p);
    if (size <= FILE_LIMIT) continue;
    const recorded = allowlist[p];
    if (recorded === undefined) errors.push(`${p} is ${size} bytes (over 1 MiB) and not in the allowlist.`);
    else if (size > recorded) errors.push(`${p} grew to ${size} bytes; the allowlist records ${recorded}.`);
  }
  if (total > TREE_LIMIT) errors.push(`Tracked tree is ${(total / MiB).toFixed(1)} MiB, over the ${TREE_LIMIT / MiB} MiB cap.`);
  if (media.length > 0) {
    errors.push(`Development media are tracked outside scripts/committed-media.json:\n${media.map((p) => `  ${p}`).join("\n")}\nMove them to the workspace: \`arcadia asset add <folder> <files...>\`, cite the printed asset: ref, and git rm the files (docs/assets.md).`);
  }
  return { errors, total };
}

/** What git keeps for each path. A link is its own few bytes, never the size of the file or folder it points to. */
export function trackedSizes(root, names) {
  return names.flatMap((p) => {
    try { return [{ path: p, size: lstatSync(path.join(root, p)).size }]; } catch { return []; }
  });
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const allowlist = JSON.parse(readFileSync(path.join(root, "scripts/large-files-allowlist.json"), "utf8"));
  const committed = JSON.parse(readFileSync(path.join(root, "scripts/committed-media.json"), "utf8"));
  const names = execFileSync("git", ["ls-files", "-z"], { cwd: root, maxBuffer: 1 << 28 }).toString().split("\0").filter(Boolean);
  const files = trackedSizes(root, names);
  const { errors, total } = evaluate(files, allowlist, committed);
  process.stdout.write(`tracked tree: ${(total / MiB).toFixed(2)} MiB (cap ${TREE_LIMIT / MiB} MiB)\n`);
  if (errors.length > 0) {
    process.stderr.write(`${errors.join("\n")}\nStore large and development assets in the workspace, not the repository. See #2488 and docs/assets.md.\n`);
    process.exit(1);
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
