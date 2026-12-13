/**
 * `arcadia bug "<what happened>"`: the dedupe-first bug intake (src/loop/bug.ts, Issue #2379).
 * The caller never decides whether the report is new; the intake searches open
 * and closed Issues and files, appends or links, then prints one receipt.
 */
import { execFileSync } from "node:child_process";
import type { Command } from "commander";
import { describeReceipt, fileBug, repoFromRemote } from "../loop/bug.js";
import { githubIssueTracker } from "../loop/github.js";

type Opts = { repo?: string; evidence?: string[]; dryRun?: boolean; json?: boolean };

function originRepo(cwd: string): string {
  let remote = "";
  try {
    remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    // Falls through to the error below.
  }
  const repo = repoFromRemote(remote);
  if (!repo) throw new Error("No GitHub repository found: run inside a checkout whose origin is on GitHub, or pass --repo owner/name.");
  return repo;
}

export function registerBugCommand(program: Command): void {
  program
    .command("bug <text...>")
    .description("Log a bug without worrying about duplicates: searches open and closed Issues, then files a new one, adds to the match, or links a closed match as a regression")
    .option("--repo <owner/name>", "The owning repository (default: this checkout's GitHub origin)")
    .option("--evidence <item...>", "Paths, URLs or log lines that show it")
    .option("--dry-run", "Search and say what would happen; write nothing")
    .option("--json", "Print the receipt as JSON")
    .action(async (words: string[], options: Opts) => {
      try {
        const repo = options.repo ?? originRepo(process.env.ARCADIA_INVOKED_FROM?.trim() || process.cwd());
        const receipt = await fileBug(githubIssueTracker(), { repo, text: words.join(" "), evidence: options.evidence, dryRun: options.dryRun });
        process.stdout.write(`${(options.json ? [JSON.stringify(receipt, null, 2)] : describeReceipt(receipt)).join("\n")}\n`);
      } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 1;
      }
    });
}
