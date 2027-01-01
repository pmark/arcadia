/**
 * Merged is not deployed. A worker whose change only takes effect once it is
 * deployed ends its summary with "Merging doesn't deploy this; to ship it:
 * <command and environment>" (personas.ts asks for that line). This turns the
 * line into what the operator acts on: the "Ready to merge" card says it up
 * front, and the Focus Board gets an agent step for the deploy, so the
 * operator launches it (and Allows the exact command on its card) instead of
 * finding out later that nothing shipped.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { BOARD_SCHEMA, readBoard, writeBoard, type BoardDeploy, type BoardFile, type BoardStep } from "./board.js";
import type { BoardPrState } from "./board.js";
import { NOT_BUILT_FILE } from "./notBuilt.js";
import { siteShips } from "./sitePublish.js";
import type { LoopProject, LoopTask } from "./types.js";

const DEPLOY_NOTE = /merging (?:doesn['’]t|does not) deploy (?:this|it)[^:\n]*?;?\s*to ship it:\s*([^\n]+)/i;

/** What the worker said ships the change (command and environment), or null when its summary names no deploy. */
export function deployNote(summary: string): string | null {
  const match = DEPLOY_NOTE.exec(summary);
  if (!match) return null;
  const ship = match[1].replace(/`/g, "").trim().replace(/^["“]+|["”.]+$/g, "").trim();
  return ship ? ship.slice(0, 500) : null;
}

/** The board code for a task's deploy step: stable, so a second outcome for the same task adds nothing. */
export function deployStepCode(taskId: string): string {
  return `DEPLOY-${taskId.replace(/^task_/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16).toUpperCase()}`;
}

/** The line the "Ready to merge" or "Done" card carries above the worker's summary. */
export function deployCardLine(ship: string, merged: boolean): string {
  // No step code in the words: the board shows "Deploys waiting", not ids, and a later fold may retire the code.
  return merged
    ? `Merging doesn't deploy this. It's in the project's "${DEPLOY_GROUP}" step on the Focus Board: launch that once this merges, and the worker runs only after you press Allow on the exact command (${ship}).`
    : `This isn't deployed yet. It's in the project's "${DEPLOY_GROUP}" step on the Focus Board: launch it, and the worker runs only after you press Allow on the exact command (${ship}).`;
}

// The operator app's own words: its build, its server, its Update control.
const APP_TERMS = /operator (?:web )?app|arcadia-web|(?:\.\/)?apps\/web|loop serve|\bupdate (?:button|press|arrow)|\/api\/v1\/app\/update/gi;
// Anything else on the host, another machine, or anywhere else: never covered by the app's own update.
const OTHER_TARGETS = /go-broker|services\.sh|restart-arcadia-services|recover-arcadia|promote-beta|walk-install|install\.sh|arcadia-app|migrat|publish|deploy|wrangler|vercel|cloudflare|pages|docker|fastlane|beta|pilot|litellm|discord|dashboard|intelligence|every|other|each|remote|production|staging|\$\(/i;
const COMMAND_WORD = /(?<![\w./-])(?:pnpm|npm|npx|yarn|node|bash|sh|zsh|make|curl|git|gh|cargo|launchctl|kill|pkill|sudo|cp|mv|rm|echo|export|source)\s/gi;
// The self-restart runs `pnpm install --frozen-lockfile` and the arcadia-web build only, never the root `pnpm build` (dist, worker hooks, the bot).
const APP_COMMAND = /^pnpm (?:install(?: --frozen-lockfile)?|(?:--filter|--dir) (?:\.\/)?(?:arcadia-web|apps\/web) build|arcadia loop serve)(?![\w-])/;
// Where it runs: this checkout on this host. Read as filler once matched.
const PLACE = /\bunder (?:the |its )?supervisor\b|\b(?:on|in|from|at) (?:the |its |this )?(?:(?:loop|arcadia|shared|supervised) )*(?:host|(?:connected |operator )?mac|(?:updated |merged )?(?:arcadia )?(?:main )?checkout)\b|\bthe host['’]s\b/gi;

/**
 * Whether a deploy note asks only for the operator app to run merged main:
 * rebuild it, restart it, or press its Update. For the loop's own checkout
 * with ARCADIA_APP_SELF_RESTART=1 and the PR flow's pull on, that already
 * happens by itself after the merge (pull, install, build, restart when idle,
 * same environment), so it needs no deploy step. Deliberately narrow: another
 * target or machine, another command, a variable, a file, or any word outside
 * the app's terms and deploy filler keeps the step.
 */
export function appOnlyShip(ship: string, env: NodeJS.ProcessEnv): boolean {
  // A note cut at its limit may hide its last step.
  if (ship.length >= 500 || !new RegExp(APP_TERMS.source, "i").test(ship) || OTHER_TARGETS.test(ship)) return false;
  for (const match of ship.matchAll(COMMAND_WORD)) {
    if (!APP_COMMAND.test(ship.slice(match.index))) return false;
  }
  for (const assignment of ship.matchAll(/([\w.-]+)=([^\s,;)]*)/g)) {
    // The app restarts with the same environment: only a flag it already runs with is no change.
    if (!/^ARCADIA_\w+$/.test(assignment[1]) || assignment[2] !== "1" || env[assignment[1]] !== "1") return false;
  }
  const rest = ship.replace(/(?:pnpm (?:install(?: --frozen-lockfile)?|(?:--filter|--dir) (?:\.\/)?(?:arcadia-web|apps\/web) build|arcadia loop serve)|\barcadia loop serve)(?![\w-])/g, " ")
    .replace(/\bPOST (?=\/api\/v1\/app\/update)/g, " ").replace(APP_TERMS, " ").replace(PLACE, " ").replace(/\b[A-Z_]+=1\b/g, " ").replace(/['’]s\b/g, " ");
  return (rest.toLowerCase().match(/[a-z0-9_.'’/-]+/g) ?? []).every((word) => GENERIC_WORDS.has(word.replace(/['’]s$/, "").replace(/[.]$/, "")));
}

const GENERIC_WORDS = new Set(("a an the it its this that to from of with under after once when by via e.g eg either or and then " +
  "run rebuild build restart start pull update updated install press use merge merged main latest new " +
  "app --frozen-lockfile").split(" "));

/** Set to 1 to have changes that wait only for the beta channel raise a deploy step again. */
export const BETA_DEPLOYS_ENV = "ARCADIA_BETA_DEPLOYS";
const BETA_WORDS = new Set([...GENERIC_WORDS, ...("arcadia beta pilot channel release promote checked checks check pass passes passed ci green " +
  "host hosts mac macs operator checkout repository repo commit revision sha merged-main-sha merged-commit same automatically pick up in on at for before " +
  "installed beta-installed running serving service dev main-tracking followed if automatic updates are off approved approval promoted promotion").split(" ")]);

/**
 * Whether a deploy note asks only for the beta channel: promote-beta.sh, and
 * the beta machines picking it up (or only that second half, naming the beta). That script ships everything on main in
 * one run, by hand, whenever the next beta goes out, so a step per change
 * says nothing the next beta doesn't already cover. As narrow as
 * appOnlyShip: any other command, setting or word keeps the step.
 */
export function betaOnlyShip(ship: string, env: NodeJS.ProcessEnv): boolean {
  if (env[BETA_DEPLOYS_ENV] === "1" || ship.length >= 500) return false;
  const promote = /(?<![\w./-])(?:bash )?(?:\.\/)?scripts\/pilot\/promote-beta\.sh(?![\w-])/g;
  const appCommands = /\barcadia-app (?:update|restart)(?![\w-])(?: && arcadia-app (?:update|restart)(?![\w-]))*/g;
  if (!promote.test(ship) && !(appCommands.test(ship) && /\bbeta\b/i.test(ship))) return false;
  const rest = ship.replace(promote, " ").replace(appCommands, " ");
  // Only the beta machines' own arcadia-app restarts are the beta's: any other restart or build is a step of its own.
  if (/[$=`|&]|--|\b(?:re)?(?:start|build|install|pull|press)\b/i.test(rest)) return false;
  return (rest.toLowerCase().match(/[a-z0-9_.'’/-]+/g) ?? []).every((word) => BETA_WORDS.has(word.replace(/['’]s$/, "").replace(/[.]$/, "")));
}

/** The app pulls merged main and restarts on its own only under the supervisor with the PR flow's pull on (apps/web/server/serve.ts). */
export function selfUpdatingApp(env: NodeJS.ProcessEnv): boolean {
  return env.ARCADIA_APP_SELF_RESTART === "1" && env.ARCADIA_PR_FLOW === "1" && env.ARCADIA_PR_FLOW_PULL !== "0";
}

/** The card line for a change the operator app ships by itself once it merges. */
export function selfShipCardLine(merged: boolean): string {
  return merged
    ? "This ships itself: once it merges, the operator app pulls main, rebuilds and restarts on its own when nothing is running. No deploy step."
    : "This ships itself: the operator app runs merged main on its own when nothing is running. No deploy step.";
}

/** The card line for a change that is only waiting for the beta channel. */
export function betaCardLine(merged: boolean): string {
  return `${merged ? "Once this merges, your own operator app updates itself" : "Your own operator app updates itself"}. Beta testers get it with the next beta release. No deploy step.`;
}

/** The board group deploy steps sit under. */
export const DEPLOY_GROUP = "Deploys waiting";

/**
 * A deploy step nobody has launched, finished or reworded yet: new deploys
 * for its project join it. One the coordinator revised, or the operator
 * reopened, keeps its own words and stays on its own.
 */
export function isWaitingDeploy(step: BoardStep): boolean {
  return step.code.toUpperCase().startsWith("DEPLOY-") && step.group === DEPLOY_GROUP && !step.taskId && !step.doneAt && !step.keepOpen && !(step.revisions?.length);
}

/** The changes a deploy step ships. Steps written before `deploys` existed are read back from their own words. */
export function stepDeploys(step: BoardStep): BoardDeploy[] {
  if (step.deploys && step.deploys.length > 0) return step.deploys;
  const ship = /exact command \((.*)\) and runs it only/s.exec(step.detail)?.[1] ?? /^Ran (.*) from the merged main branch/s.exec(step.acceptance?.[0] ?? "")?.[1] ?? "";
  const prs = /Launch this once (.*) merges\./.exec(step.detail)?.[1]?.split(", ").filter((url) => url.startsWith("https://")) ?? [];
  return [{ taskId: step.code, title: step.title.replace(/^Deploy: /, ""), ship, prs }];
}

/** A deploy step's words for the changes it ships: one change reads as before; several read as one deploy of all of them. */
export function deployWords(deploys: BoardDeploy[]): Pick<BoardStep, "title" | "detail" | "acceptance"> {
  const words = plainDeployWords(deploys);
  const leftOut = [...new Set(deploys.flatMap((deploy) => deploy.leftOut ?? []))];
  if (leftOut.length === 0) return words;
  const named = leftOut.map((line) => line.replace(/[.\s]+$/, "")).join("; ").slice(0, 900);
  return {
    title: words.title,
    detail: `When this was added, something you asked for wasn't built: ${named}. Check it is settled before you launch this. ${words.detail}`.slice(0, 2000),
    acceptance: [
      `Before any deploy command: read ${NOT_BUILT_FILE} on the merged main branch. While an item is open and not waived for this release, stop and ask the operator, naming what is missing. When this was added: ${named}.`,
      ...(words.acceptance ?? [])
    ]
  };
}

/** What the Project's checked-in list says isn't built. An unreadable list is a gap of its own: it can't be taken as "nothing". */
export function openNotBuilt(repoPath: string | null | undefined): string[] {
  if (!repoPath) return [];
  const unreadable = [`${NOT_BUILT_FILE} couldn't be read`];
  try {
    const items = (JSON.parse(readFileSync(path.join(repoPath, NOT_BUILT_FILE), "utf8")) as { items?: unknown }).items;
    if (!Array.isArray(items)) return unreadable;
    // Built needs its pull request and proof, dropped its Decision: a bare status closes nothing, as in the release check.
    const closed = (item: { status?: unknown; builtBy?: { pr?: unknown; proof?: unknown }; decision?: unknown }) =>
      (item.status === "built" && Boolean(item.builtBy?.pr && item.builtBy.proof)) || (item.status === "dropped" && Boolean(item.decision));
    return (items as (Parameters<typeof closed>[0] & { missing?: unknown })[]).filter((item) => !closed(item)).map((item) => String(item.missing ?? "an item that doesn't say what is missing"));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : unreadable;
  }
}

function plainDeployWords(deploys: BoardDeploy[]): Pick<BoardStep, "title" | "detail" | "acceptance"> {
  if (deploys.length === 1) {
    const [only] = deploys;
    const after = only.prs.length > 0 ? `once ${only.prs.join(", ")} merges` : "when you're ready";
    return {
      title: `Deploy: ${only.title}`.slice(0, 200),
      detail: `“${only.title}” only takes effect once it is deployed, and merging doesn't deploy it. Launch this ${after}. The worker asks you on a card showing the exact command (${only.ship}) and runs it only when you press Allow.`,
      acceptance: [
        `Ran ${only.ship} from the merged main branch, after the operator's Allow on the card showing that exact command.`,
        "The command's output shows the deploy succeeded; the outcome quotes its version or deployment id."
      ]
    };
  }
  const ships = [...new Set(deploys.map((deploy) => deploy.ship).filter((ship) => ship.length > 0))];
  const changes = deploys.map((deploy) => `“${deploy.title}”`).join(", ");
  const prs = [...new Set(deploys.flatMap((deploy) => deploy.prs))];
  const after = prs.length > 0 ? `Launch this once these merge: ${prs.join(", ")}.` : "Launch this when you're ready.";
  return {
    title: `Deploy ${deploys.length} merged changes`,
    detail: `${deploys.length} changes only take effect once deployed, and merging doesn't deploy them: ${changes}. ${after} One deploy ships them all: the worker runs the fewest of these commands that cover every change, each only after you press Allow on a card showing it: ${ships.join("; ")}.`.slice(0, 2000),
    acceptance: [
      `From the merged main branch, after the operator's Allow on a card showing each exact command, ran the fewest of these that ship every change: ${ships.join("; ")}.`.slice(0, 2000),
      "The output shows the deploy succeeded; the outcome quotes its version or deployment id.",
      `Every change listed is live: ${changes}.`.slice(0, 2000)
    ]
  };
}

/**
 * Folds a project's waiting deploy steps into one, the oldest, so the board
 * shows one "Deploy N merged changes" step instead of one per task. Launched
 * and finished deploy steps are left alone. Mutates the board; returns the
 * codes it removed.
 */
export function foldDeploySteps(board: BoardFile): string[] {
  const removed: string[] = [];
  for (const slug of new Set(board.steps.map((step) => step.project))) {
    const waiting = board.steps.filter((step) => step.project === slug && isWaitingDeploy(step));
    if (waiting.length < 2) continue;
    const [keep, ...rest] = waiting;
    // A change counts once, even when an import brought back a step a fold had retired.
    const seen = new Set<string>();
    const deploys = waiting.flatMap(stepDeploys).filter((deploy) => {
      const keys = [deploy.taskId.toUpperCase(), deployStepCode(deploy.taskId)];
      if (keys.some((key) => seen.has(key))) return false;
      keys.forEach((key) => seen.add(key));
      return true;
    });
    Object.assign(keep, deployWords(deploys), { deploys });
    const gone = new Set(rest);
    board.steps = board.steps.filter((step) => !gone.has(step));
    removed.push(...rest.map((step) => step.code));
  }
  return removed;
}

/**
 * Puts a finished task's deploy on the Focus Board, making the board (or the
 * Project's place on it) if needed. A Project has at most one waiting deploy
 * step: a new change joins it rather than adding a row. Returns the step that
 * carries it, and whether this call added it. Never launches anything.
 */
export function addDeployStep(stateDir: string, project: LoopProject, task: LoopTask, ship: string, prs: string[], now: Date, missing: string[] = []): { step: BoardStep; added: boolean } {
  const at = now.toISOString();
  const board = readBoard(stateDir) ?? { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: at };
  const code = deployStepCode(task.id);
  const already = board.steps.find((step) => step.code.toUpperCase() === code || (step.deploys ?? []).some((deploy) => deploy.taskId === task.id || deploy.taskId.toUpperCase() === code));
  if (already) return { step: already, added: false };
  if (!board.projects.some((entry) => entry.slug === project.slug)) {
    board.projects.push({ slug: project.slug, title: project.title.slice(0, 120), goal: "", stand: [] });
  }
  foldDeploySteps(board);
  const leftOut = [...new Set([...missing, ...openNotBuilt(project.repoPath)])];
  const change: BoardDeploy = { taskId: task.id, title: task.title, ship, prs, ...(leftOut.length > 0 ? { leftOut } : {}) };
  const waiting = board.steps.find((step) => step.project === project.slug && isWaitingDeploy(step));
  let step: BoardStep;
  if (waiting) {
    const deploys = [...stepDeploys(waiting), change];
    Object.assign(waiting, deployWords(deploys), { deploys });
    step = waiting;
  } else {
    step = { code, project: project.slug, group: DEPLOY_GROUP, kind: "agent", ...deployWords([change]), persona: "ellis", taskId: null, deploys: [change] };
    board.steps.push(step);
  }
  board.updatedAt = at;
  writeBoard(stateDir, board);
  return { step, added: true };
}

// The operator app, in any of the words ship notes use for it.
const MENTIONS_APP = /operator (?:web )?app|arcadia-web|apps\/web|loop serve|arcadia-app|\/api\/v1\/app\/update/i;
// Anything a running app can't prove happened: another service, script, machine, channel, setting or store.
const NOT_THE_APP = /go-broker|services\.sh|restart-arcadia-services|recover-arcadia|promote-beta|walk-install|install\.sh|migrat|publish|wrangler|vercel|cloudflare|docker|fastlane|testflight|app store|litellm|discord|settings?\b|\bbeta\b|pilot|production|staging|remote|another (?:mac|machine|host)|other (?:mac|machine|host)s?|every|each|\$\(|`/i;

/**
 * Whether a change ships by the operator app running merged main, and by
 * nothing else: no broker install, no services restart, no beta channel, no
 * setting, no other machine, no new environment or command-line flag. Only
 * such a change is live once the running app contains its merge commit,
 * which closeLiveDeploys checks; the words alone never close anything.
 */
export function appOnlyRelease(ship: string, env: NodeJS.ProcessEnv): boolean {
  if (!ship.trim() || ship.length >= 500) return false;
  if (appOnlyShip(ship, env)) return true;
  // "Keeping its existing settings" changes none.
  const asked = ship.replace(/\b(?:retaining|keeping|preserving) (?:its|the) (?:existing|current) settings(?=\s*(?:[.,;]|$))/gi, " ");
  if (!MENTIONS_APP.test(ship) || NOT_THE_APP.test(asked)) return false;
  // A flag the app must be started with is a change the self-restart doesn't make.
  if ((ship.match(/(?<![\w-])--[\w-]+/g) ?? []).some((flag) => !["--frozen-lockfile", "--ff-only", "--filter", "--dir"].includes(flag))) return false;
  // The app restarts with the same environment: only a flag it already runs with, or one that is on by default, is no change.
  for (const assignment of ship.matchAll(/([\w.-]+)=([^\s,;)]*)/g)) {
    const [, name, value] = assignment;
    const on = env[name] === "1" || (ON_BY_DEFAULT.has(name) && env[name] !== "0");
    if (!/^ARCADIA_\w+$/.test(name) || value !== "1" || !on) return false;
  }
  return true;
}

/** Flags older notes still name although the app has since turned them on for everyone (apps/web/server/labSite.ts). */
const ON_BY_DEFAULT = new Set(["ARCADIA_LAB_SITE"]);

/** A change the running app is proof of: it ships by the app alone, or waits only for the beta channel after it. */
export const shipsWithApp = (ship: string, env: NodeJS.ProcessEnv): boolean => appOnlyRelease(ship, env) || betaOnlyShip(ship, env);

/** A deploy step, by its code: launched, reworded or reopened ones included. */
export function isDeployStep(step: BoardStep): boolean {
  return step.code.toUpperCase().startsWith("DEPLOY-");
}

export interface LiveDeployFacts {
  /** The step's launched deploy task, if it has one. */
  taskOf: (step: BoardStep) => LoopTask | undefined;
  /** Whether this step's project is the one the operator app runs from. */
  isSelf: (slug: string) => boolean;
  /** What GitHub said about each pull request this refresh. */
  prs: ReadonlyMap<string, BoardPrState>;
  /** Merge commits the running operator app contains. */
  running: ReadonlySet<string>;
  /**
   * Each Project's site as it was last published from Operator (sitePublish.ts): its address, and the merge
   * commits that published version contains, read from the Project's own repository. Absent: none.
   */
  sites?: ReadonlyMap<string, { address: string; contains: ReadonlySet<string> }>;
  env: NodeJS.ProcessEnv;
}

/** Whether one change is in the operator app that is running now. */
export function changeIsLive(slug: string, change: BoardDeploy, facts: LiveDeployFacts): boolean {
  // A site change is live once a confirmed Publish of the Project's site holds every one of its merges.
  const site = facts.sites?.get(slug);
  if (site && change.prs.length > 0 && siteShips(change.ship, site.address) && change.prs.every((url) => {
    const pr = facts.prs.get(url);
    return pr?.state === "merged" && !!pr.mergeCommit && site.contains.has(pr.mergeCommit);
  })) return true;
  // Only an app that pulls, builds and restarts itself onto merged main is proof: its running revision is what it built.
  return selfUpdatingApp(facts.env) && facts.isSelf(slug) && change.prs.length > 0 && shipsWithApp(change.ship, facts.env) &&
    change.prs.every((url) => {
      const pr = facts.prs.get(url);
      return pr?.state === "merged" && !!pr.mergeCommit && facts.running.has(pr.mergeCommit);
    });
}

export interface LiveDeployReport {
  /** Steps closed: their deploy ran, or everything they ship is live. */
  closed: string[];
  /** Steps that now list only the changes still waiting, with how many live ones left them. */
  trimmed: { code: string; live: number }[];
}

/**
 * Deploy steps that already happened leave the board by themselves: their
 * launched deploy finished, or (for the operator app's own project) every
 * change they ship is in the app that is running now, because the app pulls
 * merged main and restarts itself, or every site change they ship is in the
 * version of the Project's site the operator last published from Operator. A step that still waits on some changes
 * keeps only those, in fresh words, so it says what is really left. A step
 * the operator reopened stays as it is, and so does one whose deploy is at
 * work or waiting on a card; one the coordinator reworded keeps its words.
 * Mutates the board.
 */
export function closeLiveDeploys(board: BoardFile, facts: LiveDeployFacts, now: Date): LiveDeployReport {
  const at = now.toISOString();
  const report: LiveDeployReport = { closed: [], trimmed: [] };
  for (const step of board.steps) {
    if (!isDeployStep(step) || step.doneAt || step.keepOpen) continue;
    const task = facts.taskOf(step);
    if (task?.status === "running" || task?.status === "needs-you") continue;
    const ran = task?.status === "done" && (task.pendingMerges ?? []).length === 0;
    const changes = stepDeploys(step);
    const waiting = changes.filter((change) => !changeIsLive(step.project, change, facts));
    if (ran || (changes.length > 0 && waiting.length === 0)) {
      delete step.parked;
      delete step.cameBack;
      step.doneAt = at;
      step.doneBy = "deployed";
      report.closed.push(step.code);
    } else if (waiting.length < changes.length && !step.revisions?.length && task?.status !== "done") {
      // A launch reads the step as it reads now (board.ts prepareStepTask), so trimming a ready or failed one is safe.
      Object.assign(step, deployWords(waiting), { deploys: waiting });
      report.trimmed.push({ code: step.code, live: changes.length - waiting.length });
    }
  }
  return report;
}
