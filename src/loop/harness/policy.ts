/**
 * The worker policy every harness enforces: what a worker may do on its own,
 * what it may never do, and what always comes to the operator first. Written
 * once, in Claude Code's rule syntax (`Tool` or `Bash(pattern)`); each
 * harness adapter turns it into its own mechanism (src/loop/harness/).
 */

/**
 * What a default worker may do without asking. Anything else becomes a
 * question on a needs-you card (permit.ts), or, with ARCADIA_WORKER_ASKS=0, is
 * refused. It covers the job the
 * brief gives: edit files in its own worktree, run the project's checks,
 * commit, push its branch and open one pull request.
 */
export const DEFAULT_WORKER_ALLOW = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(git:*)",
  "Bash(gh pr create:*)",
  "Bash(gh pr view:*)",
  "Bash(gh pr list:*)",
  "Bash(gh pr checks:*)",
  "Bash(pnpm:*)",
  "Bash(npm:*)",
  "Bash(npx:*)",
  "Bash(node:*)",
  "Bash(ls:*)",
  "Bash(cat:*)",
  "Bash(head:*)",
  "Bash(tail:*)",
  "Bash(wc:*)",
  "Bash(rg:*)",
  "Bash(find:*)",
  "Bash(mkdir:*)",
  // Arcadia's own read-only views. Each raised, or would raise, a needs-you
  // card that stopped a night run (2026-12-18). None changes a record or a
  // queue; showing the board may file steps whose park time has come, the same
  // catch-up any reader triggers. Write verbs (loop add, plan, answer, board
  // done/import/refresh, agent-ask preview/settle, ...) still ask.
  "Bash(arcadia project list:*)",
  "Bash(arcadia plans:*)",
  "Bash(arcadia loop status:*)",
  "Bash(arcadia loop board)",
  "Bash(arcadia loop board show:*)",
  "Bash(arcadia loop cards:*)",
  // The whole request behind a task-scoped brief (briefScope.ts): read-only, and refused for another project's task.
  "Bash(arcadia loop request:*)",
  "Bash(arcadia loop vision show:*)",
  "Bash(arcadia loop vision trace:*)",
  "Bash(arcadia agent-ask vision:*)"
];

/**
 * What a scheduled run may do without asking. All other tools need an individual decision. Opening a page is one of
 * them: nobody is watching, and a page or file it read could tell it to open an address that carries local files away.
 */
export const SCHEDULED_WORKER_READS = ["Read", "Glob", "Grep", "WebSearch"];

/** Never allowed, whatever the allow list says: no merges, no history rewrites, no Git config changes, no turning on a plugin by hand. */
export const DEFAULT_WORKER_DENY = [
  "Bash(gh pr merge:*)",
  "Bash(git push --force:*)",
  "Bash(git push -f:*)",
  "Bash(git push --force-with-lease:*)",
  // The same flags later in the command (Claude Code versions with mid-pattern wildcards), and +refspec force pushes.
  "Bash(git push * --force*)",
  "Bash(git push * -f*)",
  "Bash(git push * +*)",
  // -f run together with -u, the usual pairing (a wider "-*f*" would also catch ordinary branch names).
  "Bash(git push -uf*)",
  "Bash(git push -fu*)",
  "Bash(git push * -uf*)",
  "Bash(git push * -fu*)",
  "Bash(git config:*)",
  "Bash(git reset --hard:*)",
  // The record of which plugins are on (plugins.ts), wherever it is. Edit covers every tool that writes a file.
  "Edit(//**/plugins-on.json)"
];

/**
 * Always asked, whatever the allow list says (a task's own allowTools too):
 * commands that ship to production or publish, which can't be undone by a
 * revert. Claude Code checks ask rules before allow rules, so each one comes
 * to the operator as a card (permit.ts) and runs only on their Allow; with
 * nobody to ask it is refused. A guard rail on the usual spellings, not a
 * sandbox: `sh -c` or an absolute path to the program isn't matched.
 */
export const DEFAULT_WORKER_ASK = [
  "Bash(*wrangler deploy*)",
  "Bash(*wrangler@* deploy*)",
  "Bash(*wrangler pages publish*)",
  "Bash(*wrangler versions deploy*)",
  "Bash(*wrangler publish*)",
  "Bash(*wrangler rollback*)",
  "Bash(*wrangler secret put*)",
  "Bash(*wrangler pages deploy*)",
  "Bash(*vercel deploy*)",
  "Bash(*vercel --prod*)",
  "Bash(*netlify deploy*)",
  "Bash(*firebase deploy*)",
  "Bash(*fly deploy*)",
  "Bash(*npm * publish*)",
  "Bash(*npm publish*)",
  "Bash(*yarn * publish*)",
  "Bash(*yarn publish*)",
  "Bash(*cargo publish*)",
  "Bash(*bun publish*)",
  "Bash(*twine upload*)",
  "Bash(*docker push*)",
  "Bash(* run deploy*)",
  "Bash(*pnpm deploy*)",
  "Bash(*yarn deploy*)",
  "Bash(*eas submit*)",
  // Broad on purpose: lane names are the project's own, so any fastlane run may upload or submit.
  "Bash(*fastlane *)",
  "Bash(*xcrun altool*)",
  "Bash(*gh release create*)",
  "Bash(*gh release upload*)",
  "Bash(*git push*--tags*)",
  "Bash(*git push*--follow-tags*)",
  // What a plugin adds reaches every later worker, so changing which are on is the operator's. These rules come
  // first; behind them the command refuses inside a worker (WORKER_RUN_ENV) and the app wants the verified operator (handler.ts).
  "Bash(*loop plugin on *)",
  "Bash(*loop plugin add *)",
  "Bash(*loop plugin off *)",
  "Bash(*loop plugin remove *)",
  "Bash(*loop plugin -*)",
  "Bash(*loop -* plugin *)",
  // The same change by hand, in the record itself.
  "Bash(*plugins-on.json*)",
  // The same change through the app's own address, however the command sends it (node and pnpm are allowed above).
  "Bash(*/api/v1/plugins*)"
];

/** A task's extra permissions, refusing anything that isn't a plain tool rule. */
export function cleanAllowTools(rules: readonly string[] | undefined): string[] {
  return (rules ?? []).map((rule) => rule.trim()).filter((rule) => /^[A-Za-z]+(\([^(),]{1,200}\))?$/.test(rule));
}

