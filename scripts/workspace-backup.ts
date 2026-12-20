import { parseArgs } from "node:util";
import { resolveReadyWorkspace } from "../src/cli/workspace.js";
import { createBackup, previewBackup, providerRoot, restoreSnapshot, verifySnapshot } from "../src/workspace/backup.js";

async function main() {
  const { values } = parseArgs({ options: {
    workspace: { type: "string" }, google: { type: "string" }, icloud: { type: "string" },
    apply: { type: "boolean", default: false }, verify: { type: "string" }, restore: { type: "string" }
  } });
  if (values.verify || values.restore) {
    if (values.workspace || values.google || values.icloud || values.apply || (values.restore && !values.verify))
      throw new Error("Use --verify <snapshot> alone or with --restore <new-directory>.");
    const result = values.restore ? restoreSnapshot(values.verify!, values.restore) : {
      verified: true, manifest: verifySnapshot(values.verify!)
    };
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const { workspacePath } = resolveReadyWorkspace(values.workspace);
  const preview = previewBackup(workspacePath);
  if (!values.apply) {
    console.log(JSON.stringify({ mode: "preview", workspace: workspacePath, ...preview,
      next: "Provide existing absolute --google and --icloud directories and --apply to write local copies." }, null, 2));
    return;
  }
  if (!values.google || !values.icloud) throw new Error("--apply requires both --google and --icloud.");
  const result = await createBackup(workspacePath, { google: values.google, icloud: values.icloud }, {
    google: providerRoot("google"), icloud: providerRoot("icloud")
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.receipts.some((r) => r.localCopy === "failed")) process.exitCode = 1;
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Backup failed.");
  process.exitCode = 1;
});
