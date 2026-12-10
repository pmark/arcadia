/** The default merge check: asks GitHub, through the gh CLI, whether a pull request merged. */
import { spawnSync } from "node:child_process";
import type { MergeCheck, MergeState } from "./tick.js";

export const githubMergeCheck: MergeCheck = (url) => {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/.exec(url);
  if (!match) return Promise.resolve<MergeState>("unknown");
  const result = spawnSync("gh", ["api", `repos/${match[1]}/${match[2]}/pulls/${match[3]}`, "--jq", "[.merged, .state] | @tsv"], { encoding: "utf8", timeout: 30_000 });
  if (result.status !== 0) return Promise.resolve<MergeState>("unknown");
  const [merged, state] = result.stdout.trim().split("\t");
  if (merged === "true") return Promise.resolve<MergeState>("merged");
  return Promise.resolve<MergeState>(state === "closed" ? "closed" : "open");
};
