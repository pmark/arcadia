/** Explicit host setup. --proof uses real pages but keeps runs out of live state. */
import { resolve } from "node:path";
import { resolveLoopStateDir } from "../src/commands/loop.js";
import { LoopStore } from "../src/loop/store.js";
import { auditPage, auditRoot, enroll } from "../src/loop/productAudit.js";

const store = new LoopStore(resolveLoopStateDir(undefined));
const args = process.argv.slice(2);
if (args.length && !(args.length === 1 && args[0] === "--proof") && !(args.length === 2 && args[0] === "--include")) {
  throw new Error("Expected --proof or --include <project>.");
}
const root = args[0] === "--proof" ? resolve("test-results/product-audits") : auditRoot(store);
const { checkout, properties } = enroll(store, root, args[1]);
for (const property of properties) {
  try {
    const run = await auditPage(root, checkout, property, new Date());
    console.log(property.slug, run.runId, run.completedAt);
  } catch (error) {
    console.error(property.slug, error instanceof Error ? error.message : "Audit failed.");
    process.exitCode = 1;
  }
}
