/** The default merge check: asks GitHub, through the gh CLI, whether a pull request merged. */
import { execFile } from "node:child_process";
import type { MergeCheck, MergeState } from "./tick.js";

export const githubMergeCheck: MergeCheck = (url) => {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)$/.exec(url);
  if (!match || match[1].startsWith(".") || match[2].startsWith(".")) return Promise.resolve<MergeState>("unknown");
  // Asynchronous, so a slow GitHub never stalls the operator app's server that also runs this.
  return new Promise<MergeState>((resolve) => {
    execFile("gh", ["api", `repos/${match[1]}/${match[2]}/pulls/${match[3]}`, "--jq", "[.merged, .state] | @tsv"], { encoding: "utf8", timeout: 30_000 }, (error, stdout) => {
      if (error) return resolve("unknown");
      const [merged, state] = stdout.trim().split("\t");
      resolve(merged === "true" ? "merged" : state === "closed" ? "closed" : "open");
    });
  });
};
