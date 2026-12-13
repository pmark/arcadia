// The Lab's one check: every experiment folder has an index.html and an
// experiment.json with a title, and its name is one the Lab's store accepts.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../experiments/", import.meta.url));
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const problems = [];
for (const name of readdirSync(root)) {
  if (name === "_lab" || name.startsWith(".") || !statSync(join(root, name)).isDirectory()) continue;
  if (!NAME.test(name)) problems.push(`${name}: a name is small letters, numbers and dashes`);
  if (!existsSync(join(root, name, "index.html"))) problems.push(`${name}: no index.html`);
  try {
    const meta = JSON.parse(readFileSync(join(root, name, "experiment.json"), "utf8"));
    if (typeof meta.title !== "string" || !meta.title.trim()) problems.push(`${name}: experiment.json has no title`);
  } catch {
    problems.push(`${name}: experiment.json is missing or isn't JSON`);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("Every experiment has its page and its name.");
