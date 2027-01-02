/**
 * The plain-language layer (Zen Mode design §5): one everyday sentence for an
 * ask, the four facts every ask answers (what happens, can it be undone, what
 * it costs, who sees it), a tier and a safe pick.
 *
 * It is a deterministic table, matched on the ask's kind and, for a worker's
 * tool ask, on the programs and arguments it runs. No model is called. It
 * gives the loop its routine tier for auto mode.
 *
 * Rules (pmark, 2026-12-12): going live, publishing or deploying always has
 * "Not yet" as its safe pick. Money, going live, deleting, passwords and
 * sign-ins, messaging people, anything the table can't match, and changes to
 * Arcadia's own rules are never routine. A sentence never quotes a command.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectSlugFrom } from "../assets/workspaceAssets.js";
import { ASK_DETAIL_MAX, shownCommand, describeAsk, shownInput } from "./permit.js";

/**
 * routine: harmless in the worker's own copy (tests, builds, reading).
 * check: worth a look, usually fine (adding a building block, moving files).
 * always-ask: an operator decision every time (money, going live, sign-ins, messages).
 * never-routine: risky or unexplained (deleting, outside the workspace, keys, Arcadia's rules, unknown).
 */
export type PlainTier = "routine" | "check" | "always-ask" | "never-routine";

export interface PlainAsk {
  /** One everyday sentence. Never a command, a path or a code block. */
  sentence: string;
  happens: string;
  undo: string;
  cost: string;
  seenBy: string;
  tier: PlainTier;
  /** The marked safe pick: its words, and the card option it means when the card has one. */
  safe: { label: string; optionId: string | null };
  /** The worker's exact request (a command, an address, a file and its change), carried apart from the card's prose. */
  request?: string;
  /** How much could go wrong, in a word and a reason ("Low: …"). Set on every worker ask (plainForPermit). */
  risk?: string;
  /** Why this reached the operator instead of being approved by auto mode. Set on every worker ask. */
  why?: string;
}

/** Tiers that always reach the operator as an ask: never pre-allowed, never "allow for this job". */
export function neverAutoApproved(tier: PlainTier): boolean {
  return tier === "always-ask" || tier === "never-routine";
}

export const UNKNOWN_SENTENCE = "The builder wants to do something technical I can't explain simply.";

export const LOOK_SENTENCE = "The builder wants to look through its files";
export const GITHUB_READ_SENTENCE = "The builder wants to check pull requests or test runs on GitHub";
/** Tools that run code or look at pages on this computer. Any other unknown tool may send or change something, so it is a card. */
export const LOCAL_TOOLS = /^mcp__(node_repl|cua_repl|chrome_devtools)__/;
export const BROWSER_LOOK_SENTENCE = "The builder wants to look at a page open in its test browser";
const LOOPBACK_PAGE_SENTENCE = "The builder wants to open a page served on this computer.";
const BROWSER = "mcp__chrome_devtools__";
/**
 * Chrome DevTools tools that only look at what the test browser has open (or pick which tab to look at, or its size), each
 * with the only inputs it may carry. They change nothing, but Arcadia can't tell which page is open, so each asks once and
 * offers "Always allow requests like this". An input not listed here makes the request one Arcadia can't explain.
 */
const BROWSER_LOOK_TOOLS: Record<string, Set<string>> = {
  list_pages: new Set(),
  select_page: new Set(["pageId", "bringToFront"]),
  take_screenshot: new Set(["format", "quality", "fullPage", "uid", "filePath"]),
  take_snapshot: new Set(["verbose", "filePath"]),
  list_console_messages: new Set(["pageSize", "pageIdx", "types", "includePreservedMessages"]),
  get_console_message: new Set(["msgid"]),
  wait_for: new Set(["text", "timeout"]),
  resize_page: new Set(["width", "height"])
};
/**
 * Only in a worker's own private browser: request URLs, headers and bodies (cookies, tokens) of the pages it loaded. In a
 * shared browser they may be another Project's, so they ask every time and never get a standing rule.
 */
const PRIVATE_BROWSER_LOOK_TOOLS: Record<string, Set<string>> = {
  list_network_requests: new Set(["pageSize", "pageIdx", "resourceTypes", "includePreservedRequests"]),
  get_network_request: new Set(["reqid"])
};
/** A screenshot or snapshot may be saved only as a new picture or plain text file (never .md or .json an agent may load). */
const BROWSER_SAVE = /\.(png|jpe?g|webp|txt)$/i;
/** The inputs a page-opening tool may carry and still be read: nothing that runs a script or reaches past the page. */
const OPEN_PAGE_KEYS: Record<string, Set<string>> = {
  // navigate_page is left out: it replaces whatever the selected tab shows, confirming a leave-page prompt, so it asks.
  [`${BROWSER}new_page`]: new Set(["url", "background", "isolatedContext", "timeout"])
};

/** Whether a page-opening request (new_page, navigate_page) has only inputs Arcadia can read; null when it isn't one. */
function openPageUrl(tool: string, input: Record<string, unknown>): string | null {
  const keys = OPEN_PAGE_KEYS[tool];
  if (!keys || typeof input.url !== "string") return null;
  for (const [key, value] of Object.entries(input)) {
    if (!keys.has(key)) return null;
    if (value !== null && typeof value === "object") return null;
    if (typeof value === "string" && value.length > 2000) return null;
  }
  if (input.type !== undefined && input.type !== "url") return null;
  return input.url;
}

/** A file:// address of a page (.html) in the worker's own copy, never in .git or node_modules, or null. */
function ownPageFile(raw: string, workspace: string | null | undefined): string | null {
  try {
    // Before the URL is normalized: no host (not even localhost) and no ".." to climb.
    if (!raw.startsWith("file:///") || /(^|[\\/])\.\.([\\/]|$)|%2e|%2f|%5c/i.test(raw)) return null;
    const url = new URL(raw);
    if (url.protocol !== "file:" || url.host !== "" || url.username || url.password) return null;
    const named = fileURLToPath(url);
    // The real file, links followed, so a link can't point into .git or node_modules.
    const file = fs.realpathSync(named);
    const parts = file.split(/[\\/]+/).map((part) => part.toLowerCase());
    if (!/\.html?$/i.test(file) || parts.includes(".git") || parts.includes("node_modules")) return null;
    return fs.statSync(file).isFile() && inside(file, workspace) && !secretFile(file) ? file : null;
  } catch {
    return null;
  }
}

/** A browser tool that only looks, with inputs that only name a tab, a filter, or a file in its own copy to save to. */
export function browserLook(tool: string, input: Record<string, unknown>, workspace: string | null | undefined, isolated = false): boolean {
  const name = tool.startsWith(BROWSER) ? tool.slice(BROWSER.length) : "";
  const keys = Object.hasOwn(BROWSER_LOOK_TOOLS, name) ? BROWSER_LOOK_TOOLS[name] : isolated && Object.hasOwn(PRIVATE_BROWSER_LOOK_TOOLS, name) ? PRIVATE_BROWSER_LOOK_TOOLS[name] : null;
  if (!keys) return false;
  for (const [key, value] of Object.entries(input)) {
    if (!keys.has(key)) return false;
    if (key === "filePath") {
      // Absolute only: the browser server resolves a relative path from its own folder, not the worker's copy. A new file,
      // a picture or text, never in .git: saving can't overwrite the builder's work.
      if (typeof value !== "string" || !path.isAbsolute(value) || !inside(value, workspace) || secretFile(value) || !BROWSER_SAVE.test(value)) return false;
      // Checked where it really lands too, links followed: a link can't steer it into .git.
      const real = realNearest(value);
      if (real === null || secretFile(real) || fs.existsSync(value)) return false;
      if ([value, real].some((place) => place.split(/[\\/]+/).some((part) => part.toLowerCase() === ".git"))) return false;
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length > 50 || !value.every((item) => typeof item === "string" && item.length <= 100)) return false;
      continue;
    }
    if (value !== null && typeof value === "object") return false;
    if (typeof value === "string" && value.length > 500) return false;
  }
  return true;
}
/**
 * Words that, in a command Arcadia can't read, may mean deleting, going live, posting, keys or Arcadia's own rules. Reading
 * one into a harmless command only costs a card; missing one would keep a risky request from the operator.
 */
const DANGER_WORDS = new Set([
  "rm", "rmdir", "unlink", "shred", "trash", "delete", "drop", "truncate", "kill", "pkill", "killall", "reset", "clean", "restore", "rebase", "force", "hard",
  "deploy", "publish", "promote", "rollback", "release", "submit", "upload", "merge", "push", "rerun", "cancel",
  "comment", "review", "close", "edit", "send", "mail", "sendmail", "post", "put", "patch",
  "login", "logout", "auth", "secret", "secrets", "token", "password", "credential", "credentials", "keychain", "security", "ssh", "scp", "rsync", "env", "printenv",
  "prod", "production", "apply", "destroy", "create", "stash", "checkout", "dd", "tofu", "terraform", "kubectl", "psql", "mysql", "stripe", "wrangler", "fastlane", "eas", "op", "gpg",
  "sudo", "su", "chmod", "chown", "launchctl", "crontab", "osascript", "arcadia", "claude", "codex", "opencode"
]);
/** Whether a command Arcadia can't read holds a word that may be dangerous: a whole word, or the last name in a path. */
export function soundsDangerous(command: string): boolean {
  // Asking where a program is doesn't run it.
  const asked = command.replace(/(^|[;&|]\s*)(command -v|which|type)((?: +[A-Za-z0-9][\w.-]*)+)/g, "$1");
  // A quoted pattern right after rg or grep is only searched for. Any other quoted text may be run, sent or opened, so it is read.
  const text = asked.replace(/(^|[\s;|&(])((?:rg|grep)(?:\s+-[\w-]+(?:[= ]\d+)?)*\s+)(?:'[^']*'|"[^"$`\\]*")/g, "$1$2").replace(/\\/g, "");
  // curl that sends or uploads.
  if (/(^|[\s;|&(/])curl\s/.test(text) && /\s(-[A-Za-z]*[dFT]|--(data|form|upload|json)[\w-]*)/.test(text)) return true;
  return text.split(/[\s;|&(){}<>`"'$,\\]+/).some((word) => {
    if (word === "") return false;
    if (secretFile(word)) return true;
    const danger = (name: string) => DANGER_WORDS.has(name) || KEY_PROGRAMS.has(name) || HOSTING.has(name);
    if (word.includes("/")) return danger(word.slice(word.lastIndexOf("/") + 1).replace(/\.\w+$/, "").toLowerCase());
    // "rmSync", "git branch -D": a name split at its capitals, and the one-letter flag that forces a delete.
    return word === "-D" || danger(word.toLowerCase()) || word.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().split(/[-:=._@]+/).some(danger);
  });
}

/**
 * An ask that names no danger but isn't one auto mode approves: a command Arcadia can't read, or one that only reads in a
 * form the templates don't cover. The worker is told to do it another way before the operator hears of it (tick.ts).
 */
export function worthAnotherWay(tool: string, input: Record<string, unknown>, plain: Pick<PlainAsk, "sentence" | "tier">): boolean {
  if (tool !== "Bash") return plain.sentence === UNKNOWN_SENTENCE && LOCAL_TOOLS.test(tool);
  if (plain.sentence === UNKNOWN_SENTENCE) return typeof input.command === "string" && !soundsDangerous(input.command);
  return plain.tier === "check" && (plain.sentence.startsWith(LOOK_SENTENCE) || plain.sentence.startsWith(GITHUB_READ_SENTENCE));
}

export interface PlainContext {
  /** The Project's name, as the operator knows it. */
  project?: string | null;
  /** The Project's slug: a worker may search its own Project's lessons, no other's. */
  slug?: string | null;
  /** The name the Project's own PROJECT.md gives it, when that differs from the slug: the same Project, so its lessons are the worker's too. */
  recordSlug?: string | null;
  /** The worker's own copy (its worktree), when known: writes inside it aren't "outside". */
  workspace?: string | null;
  /** Whether Bash starts relative commands at the worktree root. */
  shellStartsInWorktree?: boolean;
  /** The project's own GitHub repository, owner/name, when it has one: reads of it may be routine. */
  repo?: string | null;
  /** The worker's test browser is its own fresh, private one: looking at it is routine, with no card. */
  isolatedBrowser?: boolean;
  /** The port the Operator app runs on: the one local service Arcadia knows, so asking whether it is up is routine. */
  operatorPort?: number | null;
}

const ALLOW_ONCE = { label: "Allow once", optionId: "allow" };
/** "Allow for this run" on today's cards (askOptions); it covers this exact request until the worker ends. */
const DONT_ALLOW = { label: "Don't allow", optionId: "deny" };
const NOT_YET = { label: "Not yet", optionId: "deny" };

function unknown(): PlainAsk {
  return {
    sentence: UNKNOWN_SENTENCE,
    happens: "Arcadia can't tell",
    undo: "Unknown",
    cost: "Unknown",
    seenBy: "Unknown",
    tier: "never-routine",
    safe: DONT_ALLOW,
    risk: "Unknown: Arcadia can't tell what this does, so read it before you allow it",
    why: "Arcadia can't explain this request, and auto mode never approves what it can't explain."
  };
}

function tooLong(): PlainAsk {
  return { ...unknown(), why: "The request is too long to show here in full, so it can only be refused." };
}

/** A worker ask's risk, from its tier, when its row doesn't say more. */
const RISK: Record<PlainTier, string> = {
  routine: "Low: it stays in its own copy and changes nothing that matters",
  check: "Medium: usually fine, but worth a look",
  "always-ask": "High: it reaches people, money or the live project",
  "never-routine": "High: it may lose work or reach outside its own copy"
};

/** Why a worker ask came to the operator instead of auto mode, from its tier, when its row doesn't say more. */
const WHY: Record<PlainTier, string> = {
  routine: "Auto mode would approve this, but it is off.",
  check: "Auto mode approves only reading, testing, building and saving in the builder's own copy. This goes a little further, so it asks you.",
  "always-ask": "Going live, publishing, spending and messaging people always ask you, whatever auto mode says.",
  "never-routine": "Auto mode never approves deleting, running code it can't read, keys, Arcadia's own rules or anything outside the builder's own copy."
};

/* ---------- Worker tool asks (permit.ts) ---------- */

/**
 * A worker's permission ask in everyday words. `options` are the card's own
 * (askOptions): the safe pick names one of them, and falls back to "Don't
 * allow" when the option it would name isn't offered.
 */
export function plainForPermit(tool: string, input: Record<string, unknown>, context: PlainContext = {}, options?: readonly { id: string; label: string }[]): PlainAsk {
  // A request too long to show in full can't be explained either: the card can only refuse it.
  const full = exactRequest(tool, input);
  // The card shows at most what permit.ts keeps; past that it says so, and refuses.
  const shown = full.length > ASK_DETAIL_MAX;
  const request = shown ? `${full.slice(0, ASK_DETAIL_MAX)}\n… ${full.length - ASK_DETAIL_MAX} more characters not shown` : full;
  const row = describeAsk(tool, input).complete && !shown ? permitRow(tool, input, context) : shown ? tooLong() : unknown();
  const result = { ...row, risk: row.risk ?? RISK[row.tier], why: row.why ?? WHY[row.tier], request };
  if (!options) return result;
  const offered = options.find((option) => option.id === result.safe.optionId);
  // An allow keeps the card's own words for it, so the safe pick and its button read the same; a no keeps "Not yet".
  if (offered) return offered.id === "deny" ? result : { ...result, safe: { label: offered.label, optionId: offered.id } };
  const deny = options.find((option) => option.id === "deny");
  return { ...result, safe: { label: result.safe.optionId === "deny" ? result.safe.label : DONT_ALLOW.label, optionId: deny ? deny.id : null } };
}

/** The request exactly as the worker made it, as the card shows it above the options. */
function exactRequest(tool: string, input: Record<string, unknown>): string {
  const text = (key: string) => (typeof input[key] === "string" ? input[key] : "");
  if (tool === "Bash") return shownCommand(text("command"));
  if (tool === "WebFetch") return text("url");
  if (tool === "WebSearch") return text("query");
  if (tool === "Read") return text("file_path");
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") return `${text("file_path") || text("notebook_path")}\n\n${JSON.stringify(input, null, 2)}`;
  return JSON.stringify(shownInput(tool, input), null, 2);
}

function permitRow(tool: string, input: Record<string, unknown>, context: PlainContext): PlainAsk {
  const text = (key: string) => (typeof input[key] === "string" ? input[key] : "");
  if (tool === "Bash") {
    const directory = input.workdir ?? input.cwd;
    if (directory !== undefined && (typeof directory !== "string" || !context.workspace)) return unknown();
    return bashRow(text("command"), context, directory);
  }
  if (tool === "clockcurr_time" && Object.keys(input).length === 0) {
    return {
      ...lookRow(context),
      sentence: "The builder wants to check the current time.",
      happens: "It reads the current time in UTC"
    };
  }
  if (tool === "clocksleep" && Object.keys(input).length === 1 && whole(input.duration_ms) && (input.duration_ms as number) <= 30 * 60_000) {
    return {
      ...lookRow(context),
      sentence: "The builder wants to wait a little before checking again.",
      happens: "It pauses and changes nothing"
    };
  }
  if (Object.hasOwn(GITHUB_TOOLS, tool)) return githubToolRow(GITHUB_TOOLS[tool], input, context);
  if (tool === "mcp__codex_apps__github__create_pull_request" || tool === "mcp__codex_apps__github__update_pull_request") return pullRequestToolRow(tool, input, context);
  if (tool === "mcp__codex_apps__github__create_issue") return issueToolRow(input, context);
  if (tool === "WebFetch") {
    const host = safeHost(text("url"));
    return host ? webRow(host) : unknown();
  }
  if (Object.hasOwn(OPEN_PAGE_KEYS, tool)) {
    const url = openPageUrl(tool, input);
    if (url === null) return unknown();
    // A page from its own copy (the Lab's index.html): it only shows the builder's own work.
    if (ownPageFile(url, context.workspace)) {
      return {
        sentence: `The builder wants to open a page from its own copy in its test browser${on(context)}.`,
        happens: "It opens a browser tab and runs its own page there, as it already runs its own code",
        undo: "The tab can be closed",
        cost: "Free",
        seenBy: "Whatever its own page talks to, as with any code it runs",
        tier: "routine",
        safe: ALLOW_ONCE
      };
    }
    const port = loopbackPort(url);
    return port === null ? unknown() : loopbackRow(port, true);
  }
  if (browserLook(tool, input, context.workspace, context.isolatedBrowser === true)) {
    // Its own private browser holds nothing but its own pages: looking needs no card.
    if (context.isolatedBrowser === true) {
      return {
        sentence: `The builder wants to look at a page in its own private test browser${on(context)}.`,
        happens: "It looks at its own page and changes nothing",
        undo: "Nothing changes",
        cost: "Free",
        seenBy: "Nobody",
        tier: "routine",
        safe: ALLOW_ONCE
      };
    }
    return {
      sentence: `${BROWSER_LOOK_SENTENCE}${on(context)}.`,
      happens: "It looks at a tab and changes nothing",
      undo: "Nothing changes",
      cost: "Free",
      seenBy: "Nobody",
      tier: "check",
      safe: ALLOW_ONCE,
      why: "Arcadia can't tell which page the test browser has open, so it asks once. \"Always allow requests like this\" stops it asking again."
    };
  }
  if (tool === "webrun" && !webSearch(tool, input)) {
    // Codex's web tool opening pages: one site's pages read like WebFetch.
    const opens = Array.isArray(input.open) ? input.open : [];
    const hosts = [...new Set(opens.map((item) => (item && typeof item === "object" ? safeHost(String((item as Record<string, unknown>).ref_id ?? "")) : null)))];
    const keys = Object.keys(input);
    return opens.length > 0 && opens.length <= 8 && hosts.length === 1 && hosts[0] !== null && keys.every((key) => key === "open" || key === "response_length") ? webRow(hosts[0]) : unknown();
  }
  if (webSearch(tool, input)) {
    return {
      sentence: WEB_SEARCH_SENTENCE,
      happens: "It reads search results and changes nothing",
      undo: "Nothing changes",
      cost: "Free",
      seenBy: "The search site sees the search",
      tier: "check",
      safe: ALLOW_ONCE
    };
  }
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") {
    const file = text("file_path") || text("notebook_path");
    if (!file) return unknown();
    if (rulesFile(file)) return rulesRow();
    if (secretFile(file)) return keysRow();
    if (inside(file, context.workspace) && buildFile(file)) {
      return {
        sentence: `The builder wants to change how ${(context.project && plainName(context.project)) || "the project"} builds or checks itself.`,
        happens: "The steps that build and check the project change",
        undo: "Yes",
        cost: "Free",
        seenBy: "Nobody yet",
        tier: "check",
        safe: DONT_ALLOW
      };
    }
    if (inside(file, context.workspace)) {
      const name = nameOf(file);
      return {
        sentence: `The builder wants to change ${name ? `the file ${name}` : "a file"} in its own copy${on(context)}.`,
        happens: "One file in its own copy changes",
        undo: "Yes",
        cost: "Free",
        seenBy: "Nobody yet",
        tier: "check",
        safe: ALLOW_ONCE
      };
    }
    return outsideRow("change");
  }
  if (tool === "Read") {
    const file = text("file_path");
    if (!file) return unknown();
    if (secretFile(file)) return keysRow();
    if (inside(file, context.workspace)) return lookRow(context);
    return {
      sentence: "The builder wants to read a file outside its own workspace.",
      happens: "It reads a file that isn't part of its job",
      undo: "Nothing changes",
      cost: "Free",
      seenBy: "The builder",
      tier: "check",
      safe: DONT_ALLOW
    };
  }
  return unknown();
}

/**
 * The GitHub tools a worker may have (Codex's GitHub app) that only read a
 * pull request, a commit's test runs or a job's log. Each input must be
 * exactly these keys: the repository and one number or commit.
 */
interface GithubTool {
  repoKey: string;
  key: string;
  value: (value: unknown) => boolean;
  /** Other keys the tool may also be given, each with its own check. */
  more?: Record<string, (value: unknown) => boolean>;
  /** Without the repository key, the query may name the repository itself, once, as repo:owner/name. */
  queryRepo?: boolean;
}

/** A search term that only narrows within a repository: plain words, or is:, state:, in:, label:, author: with a plain value. */
const NARROWING = /^(?:"[\w.-]{1,100}"|[\w.-]{1,100}|(?:is|state|in|label|author|assignee|milestone|type|no|sort):[\w./-]{1,100}|(?:created|updated|closed):(?:[<>]=?)?\d{4}-\d\d-\d\d)$/;
/** A quoted phrase of plain words ("calm screen"): searched for as text, so no word in it is a qualifier. */
const QUOTED_PHRASE = /(^|\s)"[\w-][\w .-]{0,98}[\w-]"(?=\s|$)/g;
/** Whether every term of a query only narrows a search within one repository, which is named elsewhere. */
function onlyNarrows(query: string): boolean {
  const terms = query.replace(QUOTED_PHRASE, "$1phrase").split(/\s+/).filter(Boolean);
  return terms.length > 0 && !terms.join("").includes('"') && terms.every((term) => NARROWING.test(term) && !SEARCH_BOOLEAN.test(term));
}
/** Boolean words widen a search past the repository ("repo:x OR is:open" is every repository's open issues). */
const SEARCH_BOOLEAN = /^"?(or|and|not)"?$/i;

/** The one repo:owner/name a query names, when every other term only narrows; else null. */
function queryRepoName(query: unknown): string | null {
  if (typeof query !== "string" || query.length === 0 || query.length > 300) return null;
  const terms = query.replace(QUOTED_PHRASE, "$1phrase").split(/\s+/).filter(Boolean);
  // Quotes only around a whole word: an open quote could hold repo: as plain text and search everywhere.
  if ((query.match(/"/g) ?? []).length % 2 !== 0) return null;
  const repos = terms.filter((term) => /^repo:/i.test(term));
  if (repos.length !== 1 || !/^repo:[\w.-]+\/[\w.-]+$/i.test(repos[0])) return null;
  if (!terms.every((term) => /^repo:/i.test(term) || (NARROWING.test(term) && !SEARCH_BOOLEAN.test(term)))) return null;
  return repos[0].slice(5);
}

const whole = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
/** A branch, tag or commit name: plain characters only. */
const gitRef = (value: unknown) => typeof value === "string" && /^[\w./-]{1,200}$/.test(value) && !value.startsWith("-") && !value.includes("..");

const GITHUB_TOOLS: Record<string, GithubTool> = {
  mcp__codex_apps__github__get_pr_info: { repoKey: "repository_full_name", key: "pr_number", value: whole },
  mcp__codex_apps__github__fetch_commit_workflow_runs: { repoKey: "repo_full_name", key: "commit_sha", value: (value) => typeof value === "string" && /^[0-9a-fA-F]{7,40}$/.test(value), more: { event: (value) => typeof value === "string" && /^[a-z_]{1,40}$/.test(value) } },
  mcp__codex_apps__github__fetch_workflow_job_logs: { repoKey: "repo_full_name", key: "job_id", value: whole },
  mcp__codex_apps__github__fetch_issue: { repoKey: "repository_full_name", key: "issue_number", value: whole },
  mcp__codex_apps__github__fetch_issue_comments: { repoKey: "repo_full_name", key: "issue_number", value: whole },
  mcp__codex_apps__github__get_commit_combined_status: { repoKey: "repo_full_name", key: "commit_sha", value: (value) => typeof value === "string" && /^[0-9a-fA-F]{7,40}$/.test(value) },
  // head: and base: name a branch of this repository; any other qualifier (repo:, org:, …) could reach past it.
  mcp__codex_apps__github__search_prs: {
    repoKey: "repository_full_name",
    key: "query",
    value: (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && !/[()]/.test(value) && value.split(/\s+/).every((term) => !SEARCH_BOOLEAN.test(term) && (!term.includes(":") || /^(head|base):[\w./-]{1,200}$/.test(term))),
    more: { state: (value) => value === "open" || value === "closed" || value === "merged" || value === "all", topn: whole }
  },
  mcp__codex_apps__github__fetch_pr: { repoKey: "repo_full_name", key: "pr_number", value: whole },
  // One file's text from the repository on GitHub: the same read as opening it in the builder's own copy.
  mcp__codex_apps__github__fetch_file: { repoKey: "repository_full_name", key: "path", value: (value) => typeof value === "string" && /^[\w.@+ -]+(\/[\w.@+ -]+)*$/.test(value) && value.length <= 500 && !value.split("/").some((part) => part === "." || part === ".."), more: { ref: gitRef } },
  // The names of a test run's saved files; downloading one still asks.
  mcp__codex_apps__github__fetch_workflow_run_artifacts: { repoKey: "repo_full_name", key: "run_id", value: whole, more: { name: (value) => typeof value === "string" && /^[\w. -]{1,100}$/.test(value) } },
  mcp__codex_apps__github__fetch_pr_comments: { repoKey: "repo_full_name", key: "pr_number", value: whole },
  mcp__codex_apps__github__list_pull_request_review_threads: { repoKey: "repo_full_name", key: "pr_number", value: whole },
  mcp__codex_apps__github__compare_commits: { repoKey: "repo_full_name", key: "base", value: gitRef, more: { head: gitRef } },
  // repo: or org: in the query could widen the search past the project's own repository: plain words, or terms that only narrow it (is:, in:, label:).
  mcp__codex_apps__github__search_issues: { repoKey: "repository_name", key: "query", value: (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && (!value.includes(":") || onlyNarrows(value)) && !/[()]/.test(value) && (value.match(/"/g) ?? []).length % 2 === 0 && !value.split(/\s+/).some((term) => SEARCH_BOOLEAN.test(term)), more: { topn: whole }, queryRepo: true }
};

function githubToolRow(spec: GithubTool, given: Record<string, unknown>, context: PlainContext): PlainAsk {
  // The app's tools name the repository more than one way ("repo_full_name", "repository_full_name"; its issue search also "repository_name"): one name, or both the same.
  const other = spec.repoKey === "repo_full_name" ? "repository_full_name" : spec.repoKey === "repository_full_name" ? "repo_full_name" : "repository_full_name";
  let input = given;
  if (Object.hasOwn(given, other)) {
    if (Object.hasOwn(given, spec.repoKey) && given[spec.repoKey] !== given[other]) return unknown();
    const { [other]: named, ...rest } = given;
    input = { ...rest, [spec.repoKey]: named };
  }
  const keys = Object.keys(input).sort();
  const more = spec.more ?? {};
  const optional = Object.keys(more);
  // "repo:pmark/arcadia walk-away": the query names the repository, with no repository key beside it.
  const named = spec.queryRepo && !keys.includes(spec.repoKey) ? queryRepoName(input[spec.key]) : null;
  if (named !== null) {
    if (!keys.every((key) => key === spec.key || (optional.includes(key) && more[key](input[key])))) return unknown();
    return githubRepoRow(named, context);
  }
  const repo = input[spec.repoKey];
  if (!keys.includes(spec.repoKey) || !keys.includes(spec.key) || typeof repo !== "string" || !spec.value(input[spec.key])) return unknown();
  if (!keys.every((key) => key === spec.repoKey || key === spec.key || (optional.includes(key) && more[key](input[key])))) return unknown();
  return githubRepoRow(repo, context);
}

const PR_TEXT = (value: unknown) => typeof value === "string" && value.length <= 65_536;

/** Codex's GitHub app opening the builder's own pull request, or rewording one, on the project's own repository. */
function pullRequestToolRow(tool: string, input: Record<string, unknown>, context: PlainContext): PlainAsk {
  const creating = tool.endsWith("create_pull_request");
  const allowed: Record<string, (value: unknown) => boolean> = creating
    ? { repository_full_name: (value) => typeof value === "string", head: (value) => gitRef(value) && OWN_BRANCH.test(value as string), base: gitRef, title: PR_TEXT, body: PR_TEXT, draft: (value) => typeof value === "boolean" }
    : { repository_full_name: (value) => typeof value === "string", pr_number: whole, title: PR_TEXT, body: PR_TEXT };
  const keys = Object.keys(input);
  const needed = creating ? ["repository_full_name", "head", "base"] : ["repository_full_name", "pr_number"];
  if (!creating && !keys.includes("title") && !keys.includes("body")) return unknown();
  if (!needed.every((key) => keys.includes(key)) || !keys.every((key) => Object.hasOwn(allowed, key) && allowed[key](input[key]))) return unknown();
  if (!context.repo || ghRepoName(String(input.repository_full_name)) !== context.repo.toLowerCase()) return unknown();
  return creating ? pullRequestRow(context) : pullRequestTextRow(context);
}

/** Its own work branch: Arcadia's loop names each one loop/<task>-<attempt>. */
const OWN_BRANCH = /^loop\/[\w.-]{1,120}$/;

function pullRequestRow(context: PlainContext): PlainAsk {
  return {
    sentence: `The builder wants to open a pull request for its work${on(context)}, so it can be reviewed.`,
    happens: "A pull request opens on GitHub; nothing merges or goes live",
    undo: "Yes: it can be closed",
    cost: "Free",
    seenBy: "People who can see the project on GitHub",
    tier: "routine",
    safe: ALLOW_ONCE
  };
}

/** A new issue on the project's own repository: how every agent reports a bug it found (AGENTS.md). The operator said yes to new ones only (2026-12-27). */
function newIssueRow(context: PlainContext): PlainAsk {
  return {
    sentence: `The builder wants to file a new issue${on(context)}, to report something it found.`,
    happens: "A new issue opens on the project's own GitHub repository; nothing else there changes",
    undo: "Partly: it can be closed, but people may have read it",
    cost: "Free",
    seenBy: "People who can see the project on GitHub: everyone, if it is public",
    tier: "routine",
    safe: ALLOW_ONCE
  };
}

/**
 * Whether an issue's words name someone ("@name"), who would hear of it: messaging a person still asks. GitHub tells no one
 * inside code, but only plain `code` closed on its own line is taken as such: any other backtick could leave the name outside it.
 */
function namesSomeone(text: string): boolean {
  const plainCode = !/\\|``/.test(text) && text.split("\n").every((line) => (line.match(/`/g) ?? []).length % 2 === 0);
  return /(^|\W)@[A-Za-z0-9]/.test(plainCode ? text.replace(/`[^`\n]*`/g, " ") : text);
}
const ISSUE_TITLE = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= 256 && !namesSomeone(value);
const ISSUE_BODY = (value: unknown): value is string => PR_TEXT(value) && !namesSomeone(value as string);
const ISSUE_LABEL = /^[\w][\w .:-]{0,49}$/;

/** Codex's GitHub app filing a new issue: a title, a body and labels, on the project's own repository. Naming people (assignees) asks. */
function issueToolRow(input: Record<string, unknown>, context: PlainContext): PlainAsk {
  // Workers also call the repository "repo_full_name". One name or the other: two could disagree.
  const repoKeys = ["repository_full_name", "repo_full_name"].filter((key) => Object.hasOwn(input, key));
  const allowed: Record<string, (value: unknown) => boolean> = {
    repository_full_name: (value) => typeof value === "string",
    repo_full_name: (value) => typeof value === "string",
    title: ISSUE_TITLE,
    body: ISSUE_BODY,
    labels: (value) => Array.isArray(value) && value.every((label) => typeof label === "string" && ISSUE_LABEL.test(label))
  };
  const keys = Object.keys(input);
  if (repoKeys.length !== 1 || !keys.includes("title") || !keys.every((key) => Object.hasOwn(allowed, key) && allowed[key](input[key]))) return unknown();
  if (!context.repo || ghRepoName(String(input[repoKeys[0]])) !== context.repo.toLowerCase()) return unknown();
  return newIssueRow(context);
}

function pullRequestTextRow(context: PlainContext): PlainAsk {
  return {
    sentence: `The builder wants to update the description of a pull request${on(context)}.`,
    happens: "A pull request's title or description changes; nothing merges or goes live, though anyone it names may hear",
    undo: "Yes: GitHub keeps every earlier version",
    cost: "Free",
    seenBy: "People who can see the project on GitHub",
    tier: "routine",
    safe: ALLOW_ONCE
  };
}

export const WEB_SEARCH_SENTENCE = "The builder wants to search the web.";

/** A plain web search: Claude Code's WebSearch, or Codex's web tool with only queries. */
export function webSearch(tool: string, input: Record<string, unknown>): boolean {
  if (tool === "WebSearch") return true;
  if (tool !== "webrun") return false;
  const queries = input.search_query;
  return Array.isArray(queries) && queries.length > 0 && queries.length <= 8
    && queries.every((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).q === "string" && Object.keys(item).every((key) => key === "q" || key === "recency" || key === "domains"))
    && Object.keys(input).every((key) => key === "search_query" || key === "response_length");
}

/** A GitHub read of `repo`: routine for the project's own repository, a check otherwise. */
function githubRepoRow(repo: string, context: PlainContext): PlainAsk {
  const row = githubReadRow(context);
  if (!context.repo) return { ...row, tier: "check", safe: DONT_ALLOW, risk: "Medium: it only reads, but Arcadia can't confirm it stays within the project's own repository", why: "Arcadia doesn't know this project's GitHub repository, so it can't confirm the tool reads only that." };
  if (ghRepoName(repo) !== context.repo.toLowerCase()) {
    return { ...row, tier: "check", safe: DONT_ALLOW, risk: "Medium: it only reads, but from another repository", why: `It reads another repository (${quotable(repo, "one Arcadia can't name")}). Auto mode only approves reading the project's own, ${context.repo}.` };
  }
  return row;
}

function webRow(host: string): PlainAsk {
  return {
    sentence: `The builder wants to read pages on ${host}.`,
    happens: "It reads a web page and changes nothing",
    undo: "Nothing changes",
    cost: "Free",
    seenBy: `${host} sees a visit and the address asked for`,
    // The address itself can carry data out, so the exact request stays on the card and it is never routine.
    tier: "check",
    safe: ALLOW_ONCE
  };
}

function loopbackPort(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) return null;
    return url.port || (url.protocol === "http:" ? "80" : "443");
  } catch {
    return null;
  }
}

function loopbackRow(port: string, browser: boolean): PlainAsk {
  return {
    sentence: browser ? LOOPBACK_PAGE_SENTENCE : "The builder wants to read a web address served on this computer.",
    happens: browser ? "It opens a browser tab and loads the requested page" : "It asks the local service for a response",
    undo: browser ? "The tab can be closed" : "The request has already been sent once it runs",
    cost: "Unknown until the service is identified",
    seenBy: "The local service on port " + port,
    tier: "never-routine",
    safe: DONT_ALLOW,
    why: "Auto mode can't verify which service owns this port or what it does when contacted."
  };
}

function lookRow(context: PlainContext): PlainAsk {
  return { sentence: `${LOOK_SENTENCE}${on(context)}.`, happens: "It only reads, and changes nothing", undo: "Nothing changes", cost: "Free", seenBy: "Nobody", tier: "routine", safe: ALLOW_ONCE };
}

function outsideRow(verb: "change" | "delete" | "change or delete"): PlainAsk {
  return {
    sentence: `The builder wants to ${verb} files outside its own workspace.`,
    happens: "Files outside its job change",
    undo: "Maybe not",
    cost: "Free",
    seenBy: "Nobody",
    tier: "never-routine",
    safe: DONT_ALLOW
  };
}

function rulesRow(): PlainAsk {
  return {
    sentence: "The builder wants to change Arcadia's own rules or permissions.",
    happens: "How Arcadia decides or what it may do changes",
    undo: "Maybe not",
    cost: "Free",
    seenBy: "Everyone who works on the project",
    tier: "never-routine",
    safe: DONT_ALLOW
  };
}

function keysRow(): PlainAsk {
  return {
    sentence: "The builder wants to use or change a password, key or sign-in.",
    happens: "It touches a secret that guards an account",
    undo: "Maybe not",
    cost: "Free",
    seenBy: "Whoever gets the secret",
    tier: "never-routine",
    safe: DONT_ALLOW
  };
}

/* ---------- Shell commands ---------- */

/**
 * What one piece of a shell command does. Ordered from harmless to grave:
 * the gravest piece of a chained command decides the row.
 */
type Kind =
  | "look"
  | "edit"
  | "test"
  | "check"
  | "build"
  | "setup"
  | "catchup"
  | "save"
  | "web"
  | "files"
  | "share"
  | "add"
  | "message"
  | "github"
  | "live"
  | "publish"
  | "store"
  | "delete"
  | "script"
  | "outside"
  | "keys"
  | "rules"
  | "unknown";

const GRAVITY: Kind[] = ["look", "test", "check", "build", "setup", "catchup", "save", "edit", "web", "files", "share", "add", "message", "github", "live", "publish", "store", "delete", "script", "outside", "keys", "rules", "unknown"];

interface Piece {
  kind: Kind;
  /** This command passed its own routine argument and path checks. */
  routine?: boolean;
  /** For "web": the site it reads. */
  host?: string;
  /** For "add": the building blocks it names. */
  names?: string[];
  /** For "delete": whether every target is inside its own copy. */
  own?: boolean;
  /** For "delete": git reset, restore or clean, which throw away unsaved edits as well as files. */
  discard?: boolean;
  /** For "delete": every target is one file (or empty folder) in its own copy, outside Git's own files and the rules. */
  tidy?: boolean;
  /** For "delete": every target is a link in its own copy, so only the link goes. */
  links?: boolean;
  /** For "delete": the names it removes. For "script": the files in its own copy the script names. */
  targets?: string[];
  /** For "script": the language it is written in. */
  language?: string;
  /** A read on GitHub (gh), with why auto mode leaves it to the operator when it does. */
  github?: { why?: string };
  /** For "share": it opens the builder's own pull request, or rewords one, on the project's own repository. */
  pullRequest?: "open" | "text";
  /** For "share": it files a new issue on the project's own repository, its text in the command itself or partly in a file. */
  issue?: "words" | "file";
  /** For "github": what changes there, in a few words. */
  change?: string;
  /** git archive of its own copy: what it writes out is only files the copy already tracks. */
  ownArchive?: boolean;
  /** tar unpacking what comes in: routine only when its own git archive is piped straight into it. */
  needsOwnArchive?: boolean;
}

const ROUTINE_KINDS = new Set<Kind>(["look", "edit", "test", "check", "build", "setup", "catchup", "save"]);

const PHRASE: Partial<Record<Kind, string>> = {
  catchup: "catch up with the latest changes",
  setup: "set up the building blocks it already uses",
  test: "test its work",
  build: "build its work",
  check: "check its work for mistakes",
  edit: "replace text in its own copy",
  save: "save its work"
};

/** Pieces that go live, publish or ship: any one of them decides the card, whatever else the command does. */
const GO_LIVE: Kind[] = ["live", "publish", "store"];

/** What a risky piece alongside going live adds to the card's "what happens". */
const ALSO: Partial<Record<Kind, string>> = {
  message: "a message goes out",
  github: "something on GitHub changes",
  edit: "files in its own copy change",
  delete: "files are deleted",
  outside: "files outside its job change",
  keys: "a password or key is used",
  rules: "Arcadia's own rules change",
  unknown: "it does something Arcadia can't explain",
  add: "code written by others joins the project",
  script: "a script it wrote runs"
};

/** What another non-routine piece of a chain adds, so the card never leaves out a step it would allow. */
const ALSO_ANY: Partial<Record<Kind, string>> = {
  ...ALSO,
  web: "it reads a web page",
  files: "files in its own copy move or appear",
  share: "its work is sent to the shared copy"
};

const PWD_PROGRAMS = new Set(["pwd", "/bin/pwd"]);

function bashRow(command: string, context: PlainContext, directory?: string): PlainAsk {
  // The shell fills in "tests/loop*" from the folder it stands in, so only a shell known to start at the top of its own copy is read.
  // Codex names that same folder with every command.
  const root = context.workspace ? path.resolve(context.workspace) : null;
  const read = readCommand(command, root !== null && context.shellStartsInWorktree === true && (directory === undefined || directory === root) ? root : null);
  if (!read?.pieces?.length) return unknown();
  const { pieces } = read;
  const [program, ...args] = pieces[0];
  if (pieces.length === 1 && program === "curl" && args.slice(0, -1).every((flag) => /^-[fsS]+$/.test(flag))) {
    const port = loopbackPort(args.at(-1) ?? "");
    if (port !== null) return loopbackRow(port, false);
  }
  const where: Where = {
    root: context.workspace ? path.resolve(context.workspace) : null,
    cwds: [""],
    confirmedCwd: directory !== undefined || context.shellStartsInWorktree === true,
    scripts: read.scripts,
    repo: context.repo ?? null,
    slug: context.slug ?? null,
    recordSlug: context.recordSlug ?? null,
    operatorPort: context.operatorPort ?? null
  };
  if (directory !== undefined) {
    const reached = resolveAll(directory, where);
    if (!reached) {
      // Outside its own copy nothing is approved, except one gh read that names the project's own repository:
      // it reads GitHub, not the folder. Without a name, gh would read whatever repository that folder belongs to.
      const read = pieces.length === 1 && program === "gh" ? classify(pieces[0], { ...where, confirmedCwd: false }) : null;
      return read?.kind === "look" && read.routine ? bashRowFor(pieces, [read], context) : unknown();
    }
    where.cwds = reached;
  }
  if (pieces.length === 1 && args.length === 0 && PWD_PROGRAMS.has(program)) {
    return {
      ...lookRow(context),
      sentence: "The builder wants to check which folder it is in.",
      happens: "It reads the path of its current folder"
    };
  }
  const classified = pieces.map((words) => classify(words, where));
  // tar unpacks whatever comes in: only its own git archive, piped straight in, is known not to plant hooks, rules or links.
  const aligned = read.joins.length >= pieces.length - 1 && read.joins.length <= pieces.length;
  classified.forEach((piece, index) => {
    if (piece.needsOwnArchive && !(aligned && index > 0 && read.joins[index - 1] === "|" && classified[index - 1].ownArchive)) classified[index] = { kind: "unknown" };
  });
  const { composed, ...row } = bashRowFor(pieces, classified, context);
  if (pieces.length < 2 || row.sentence === UNKNOWN_SENTENCE) return row;
  const kinds = classified.map(({ kind }) => kind);
  // A script's row already names every piece beside it.
  if (kinds.some((kind) => GO_LIVE.includes(kind)) || composed) return row;
  const gravest = kinds.reduce((worst, kind) => (GRAVITY.indexOf(kind) > GRAVITY.indexOf(worst) ? kind : worst));
  const extra = [...new Set(kinds.filter((kind) => kind !== gravest && ALSO_ANY[kind]).map((kind) => ALSO_ANY[kind]!))];
  return extra.length > 0 ? { ...row, happens: `${row.happens}, and ${joinWords(extra)}` } : row;
}

function bashRowFor(pieces: string[][], classified: Piece[], context: PlainContext): PlainAsk & { composed?: boolean } {
  const gravest = classified.reduce((worst, piece) => (GRAVITY.indexOf(piece.kind) > GRAVITY.indexOf(worst.kind) ? piece : worst));
  // Going live comes first: "Not yet" is its safe pick whatever else is chained to it.
  const live = classified.filter((piece) => GO_LIVE.includes(piece.kind));
  if (live.length > 0) {
    const row = goLiveRow(live.reduce((worst, piece) => (GRAVITY.indexOf(piece.kind) > GRAVITY.indexOf(worst.kind) ? piece : worst)).kind, context);
    const extra = [...new Set(classified.flatMap((piece) => (ALSO[piece.kind] ? [ALSO[piece.kind]!] : [])))];
    return extra.length > 0 ? { ...row, happens: `${row.happens}, and ${joinWords(extra)}` } : row;
  }
  // Only a piece that matches a routine template exactly may be allowed for the whole job.
  const templated = pieces.every((words, index) => classified[index].routine || routineTemplate(words));
  switch (gravest.kind) {
    case "unknown":
      return unknown();
    case "rules":
      return rulesRow();
    case "keys":
      return keysRow();
    case "outside":
      return outsideRow("change or delete");
    case "script":
      if (classified.some((piece) => piece.kind === "delete" && !piece.own)) return outsideRow("delete");
      return scriptRow(classified, context);
    case "delete":
      if (classified.every((piece) => piece.kind !== "delete" || piece.tidy) && pieces.every((words, index) => classified[index].kind === "delete" || (classified[index].routine || routineTemplate(words)) && TIDY_COMPANIONS.has(classified[index].kind))) {
        // Only looks and own-copy work ride along: a pull request or a download beside it gets its own row, never hidden behind "tidy".
        return {
          sentence: `The builder wants to tidy away leftovers it made in its own copy (archives, logs, pictures, empty folders)${on(context)}.`,
          happens: "Only those leftovers go; its code, Git's own files and the rules stay",
          undo: "Yes for anything saved in Git; the rest were throwaway files",
          cost: "Free",
          seenBy: "Nobody",
          tier: "routine",
          safe: ALLOW_ONCE
        };
      }
      return classified.some((piece) => piece.kind === "delete" && !piece.own)
        ? outsideRow("delete")
        : classified.some((piece) => piece.kind === "delete" && piece.discard)
          ? { sentence: `The builder wants to throw away work it hasn't saved, or files${on(context)}.`, happens: "Unsaved changes or files are thrown away", undo: "Maybe not", cost: "Free", seenBy: "Nobody", tier: "never-routine", safe: DONT_ALLOW }
          : classified.every((piece) => piece.kind !== "delete" || piece.links)
            ? {
              sentence: `The builder wants to remove ${linkWords(classified)} from its own copy${on(context)}.`,
              happens: "Only the link goes; what it points to stays",
              undo: "Yes: the link can be made again",
              cost: "Free",
              seenBy: "Nobody",
              tier: "never-routine",
              safe: DONT_ALLOW,
              risk: "Low: it removes a link in its own copy, not the files it points to",
              why: "Auto mode never approves removing anything, even a link."
            }
            : { sentence: `The builder wants to delete files${on(context)}.`, happens: "Files are deleted", undo: "Maybe not", cost: "Free", seenBy: "Nobody", tier: "never-routine", safe: DONT_ALLOW, risk: "Medium: only its own copy, but files may be lost", why: "Auto mode never approves deleting files." };
    case "message":
      return {
        sentence: "The builder wants to post a message that other people will see.",
        happens: "A message goes out under the project's name",
        undo: "Not once it's read",
        cost: "Free",
        seenBy: "Everyone who follows the project",
        tier: "always-ask",
        safe: DONT_ALLOW
      };
    case "add": {
      const names = [...new Set(classified.flatMap((piece) => piece.names ?? []))];
      const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? " and more" : "");
      return {
        sentence: `The builder wants to add ${names.length === 1 ? "a ready-made building block" : "ready-made building blocks"} (${shown}) to ${(context.project && plainName(context.project)) || "the project"}.`,
        happens: "Code written by others joins the project",
        undo: "Yes, until it goes live",
        cost: "Free",
        seenBy: "Nobody yet",
        tier: "check",
        safe: ALLOW_ONCE
      };
    }
    case "share":
      if (classified.every((piece) => piece.kind !== "share" || piece.pullRequest || piece.issue) && pieces.every((words, index) => classified[index].routine || routineTemplate(words))) {
        // An issue is the one more people may read, so its sentence speaks for the whole command.
        // A file is read now and sent later: anything beside it could change it in between, so only the command alone is certain.
        if (classified.some((piece) => piece.issue === "file") && classified.length > 1) return { ...newIssueRow(context), tier: "always-ask", safe: DONT_ALLOW, why: "Its text comes from a file that another part of the command could change, so Arcadia can't be sure what would be posted. The issue command by itself needs no card." };
        if (classified.some((piece) => piece.issue)) return newIssueRow(context);
        return classified.some((piece) => piece.pullRequest === "open") ? pullRequestRow(context) : pullRequestTextRow(context);
      }
      return {
        sentence: "The builder wants to send its saved work to the project's shared copy, so it can be reviewed.",
        happens: "Its work is copied to the shared place, and nothing goes live",
        undo: "Yes",
        cost: "Free",
        seenBy: "People who can see the project's code",
        tier: "check",
        safe: ALLOW_ONCE
      };
    case "web": {
      // Reading a page alongside anything but looking around is more than one sentence can say plainly.
      const hosts = [...new Set(classified.flatMap((piece) => (piece.host ? [piece.host] : [])))];
      if (hosts.length !== 1 || classified.some((piece) => piece.kind !== "web" && piece.kind !== "look")) return unknown();
      const routineReads = pieces.every((words, index) => classified[index].kind === "web" || classified[index].routine || routineTemplate(words));
      return routineReads ? webRow(hosts[0]) : { ...webRow(hosts[0]), tier: "check", safe: DONT_ALLOW };
    }
    case "files": {
      const routine = pieces.every((words, index) => classified[index].routine || routineTemplate(words));
      return { sentence: `The builder wants to make, copy or move files in its own copy${on(context)}.`, happens: "Files in its own copy or its scratch folder move or appear", undo: "Yes", cost: "Free", seenBy: "Nobody", tier: routine ? "routine" : "check", safe: ALLOW_ONCE };
    }
    case "github": {
      const changes = [...new Set(classified.flatMap((piece) => (piece.change ? [piece.change] : [])))];
      return {
        sentence: "The builder wants to change something on the project's GitHub page.",
        happens: changes.length > 0 ? changes.join("; ") : "Something on GitHub changes",
        undo: "Maybe not",
        cost: "Free",
        seenBy: "People who can see the project on GitHub",
        tier: "always-ask",
        safe: DONT_ALLOW,
        why: "It changes something on GitHub. Auto mode only approves reading the project's own pull requests and test runs there."
      };
    }
    default:
      break;
  }
  // Every piece is one the table can name: say what it does, in order, without the looking around.
  const kinds = [...new Set(classified.map((piece) => piece.kind))].filter((kind) => ROUTINE_KINDS.has(kind));
  const doing = kinds.filter((kind) => kind !== "look");
  const github = classified.some((piece) => piece.github);
  const plain = doing.length > 0 ? namedRow(doing, context) : github ? githubReadRow(context) : lookRow(context);
  if (templated) return plain;
  // Outside the templates it is at most worth a look, and the safe pick is no. A GitHub read says what kept it from auto mode.
  const why = classified.find((piece) => piece.github?.why)?.github?.why
    ?? (github ? "Another part of this command isn't one auto mode approves, so the whole command asks you." : undefined);
  const risk = github && doing.length === 0 ? { risk: "Medium: it only reads, but Arcadia can't confirm it stays within the project's own repository" } : {};
  return { ...plain, tier: "check", safe: DONT_ALLOW, ...risk, ...(why ? { why } : {}) };
}

function githubReadRow(context: PlainContext): PlainAsk {
  return {
    sentence: `${GITHUB_READ_SENTENCE}${on(context)}.`,
    happens: "It reads from GitHub and changes nothing",
    undo: "Nothing changes",
    cost: "Free",
    seenBy: "GitHub, which already holds the project",
    tier: "routine",
    risk: "Low: it only reads the project's own repository on GitHub",
    safe: ALLOW_ONCE
  };
}

/** Kinds a script's card can name beside the script itself; any other piece leaves the whole request unexplained. */
const BESIDE_SCRIPT = new Set<Kind>([...ROUTINE_KINDS, "files", "delete", "script"]);

/**
 * A short program the worker wrote and runs on the spot (python3 - <<EOF, or
 * python3 -c): named, with whatever it removes or runs beside it, in order.
 * Arcadia doesn't read the program line by line, so it is never routine; the
 * files it names are listed because they are in it, not as a promise that it
 * touches nothing else.
 */
function scriptRow(classified: Piece[], context: PlainContext): PlainAsk & { composed?: boolean } {
  if (classified.some((piece) => !BESIDE_SCRIPT.has(piece.kind))) return unknown();
  const doing: string[] = [];
  const happens: string[] = [];
  for (const piece of classified) {
    let words = "";
    if (piece.kind === "script") {
      words = `run a short ${piece.language ?? ""} script it wrote`.replace(/\s+/g, " ");
      const files = piece.targets ?? [];
      happens.push(files.length > 0 ? `a script it wrote runs and names ${joinWords(files)}` : "a script it wrote runs");
    } else if (piece.kind === "delete") {
      words = piece.links ? `remove ${linkWords([piece])}` : "delete files";
      happens.push(piece.links ? `${linkWords([piece])} goes, and what it points to stays` : "files are deleted");
    } else if (piece.kind === "files") {
      words = "make, copy or move files";
      happens.push("files in its own copy move or appear");
    } else if (piece.kind === "edit") {
      words = PHRASE.edit!;
      happens.push("files in its own copy change");
    } else if (PHRASE[piece.kind]) {
      words = PHRASE[piece.kind]!;
      if (piece.kind !== "look") happens.push(piece.kind === "save" ? "its work is saved" : piece.kind === "catchup" ? "it takes in the newest saved changes" : piece.kind === "setup" ? "it downloads what the project already lists" : "its checks run");
    }
    if (words && !doing.includes(words)) doing.push(words);
  }
  const unique = [...new Set(happens)];
  const named = context.project ? plainName(context.project) : "";
  const deletes = classified.some((piece) => piece.kind === "delete" && !piece.links);
  return {
    sentence: `The builder wants to ${joinWords(doing)} in its own copy${named ? ` of ${named}` : ""}.`,
    // One short clause per thing it does, each its own sentence.
    happens: unique.map(capital).join(". "),
    undo: deletes ? "Maybe not" : "Usually: its changes stay in its own copy until they are reviewed",
    cost: "Free",
    seenBy: "Nobody yet",
    tier: "never-routine",
    safe: DONT_ALLOW,
    risk: "Medium: Arcadia found nothing in the script that reaches outside its own copy, but it doesn't check a script line by line, so read it first",
    why: "Auto mode never approves a script the builder wrote, because Arcadia can't check what one does. Changing files with its editing tools needs no card.",
    composed: true
  };
}

function linkWords(pieces: Piece[]): string {
  const names = [...new Set(pieces.flatMap((piece) => (piece.kind === "delete" ? piece.targets ?? [] : [])))];
  return names.length === 1 ? `the link ${names[0]}` : `the links ${joinWords(names.slice(0, 3))}`;
}

function namedRow(doing: Kind[], context: PlainContext): PlainAsk {
  const phrases = doing.map((kind) => PHRASE[kind]!).filter(Boolean);
  const merged = phrases.includes(PHRASE.test!) && phrases.includes(PHRASE.build!)
    ? phrases.filter((phrase) => phrase !== PHRASE.build).map((phrase) => (phrase === PHRASE.test ? "test and build its work" : phrase))
    : phrases;
  const edit = doing.includes("edit");
  const changes = edit || doing.some((kind) => kind === "catchup" || kind === "save" || kind === "setup");
  const happens = doing.includes("catchup")
    ? "Its own copy takes in the newest saved changes"
    : doing.includes("save")
      ? "Its work is saved in its own copy"
      : doing.includes("setup")
        ? "It downloads what the project already lists"
        : "It runs its checks in its own copy";
  return {
    sentence: `The builder wants to ${joinWords(merged)}${on(context)}.`,
    happens: edit ? `Text changes in its own copy${doing.length > 1 ? `. ${happens}` : ""}` : happens,
    undo: edit ? "Yes, if the previous text was saved" : changes ? "Yes" : "Nothing changes",
    cost: "Free",
    seenBy: "Nobody",
    tier: "routine",
    safe: ALLOW_ONCE
  };
}

const RELEASE_EFFECT = {
  store: "A new version goes to the store for review, then to everyone",
  publish: "A new version goes out to the public",
  live: "The new version replaces what people use now"
};

/** Recognize the existing release classification, including cards written before triage used it. */
export function isReleaseAsk(plain: PlainAsk | undefined): boolean {
  return plain?.tier === "always-ask" && Object.values(RELEASE_EFFECT).includes(plain.happens);
}

function goLiveRow(kind: Kind, context: PlainContext): PlainAsk {
  if (kind === "store") {
    return {
      sentence: `The builder wants to send ${(context.project && plainName(context.project)) || "the app"} to the app store.`,
      happens: RELEASE_EFFECT.store,
      undo: "Not once it's out",
      cost: "Usually nothing",
      seenBy: "The store's reviewers, then everyone",
      tier: "always-ask",
      safe: NOT_YET
    };
  }
  if (kind === "publish") {
    return {
      sentence: `The builder wants to publish ${(context.project && plainName(context.project)) || "this project"} for anyone to download.`,
      happens: RELEASE_EFFECT.publish,
      undo: "Not fully: copies people already took stay out",
      cost: "Usually nothing",
      seenBy: "Everyone",
      tier: "always-ask",
      safe: NOT_YET
    };
  }
  return {
    sentence: `The builder wants to put ${whose(context, "the latest changes")} live.`,
    happens: RELEASE_EFFECT.live,
    undo: "Usually, by putting the old version back",
    cost: "Usually nothing",
    seenBy: "Everyone who visits",
    tier: "always-ask",
    safe: NOT_YET
  };
}

/** A short program the worker runs on the spot: its language and its text. */
interface InlineScript {
  language: string;
  body: string;
}

/** Programs that run a short script given on the spot, and the flag (or "-" with a here-document) that takes it. */
const SCRIPT_PROGRAMS: Record<string, { language: string; flags: string[] }> = {
  python: { language: "Python", flags: ["-c"] },
  python3: { language: "Python", flags: ["-c"] },
  node: { language: "JavaScript", flags: ["-e", "--eval"] },
  ruby: { language: "Ruby", flags: ["-e"] },
  perl: { language: "Perl", flags: ["-e"] }
};

/** A NUL can't come from a typed command's words, so this placeholder can't be forged by one. */
const SCRIPT_MARK = "\u0000script:";

/** The whole command saves plain text to a new note ("cat > /tmp/body.md <<'EOF' …"): the quoted end word keeps the shell from reading any of it. */
const NOTE_MARK = "\u0000note";
const NOTE = /^\s*cat[ \t]*>[ \t]*(\/[\w./-]+\.(?:md|txt))[ \t]*<<[ \t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\2[ \t]*\n([\s\S]*)\n\3\s*$/;

/**
 * A command split into pieces (splitCommand), after each here-document fed to
 * a script program ("python3 - <<'EOF' … EOF") is lifted out as one piece. A
 * here-document whose end word isn't quoted lets the shell expand $ and `
 * inside it, so one with either is left in place (and so unreadable).
 */
function readCommand(command: string, root: string | null = null): { pieces: string[][] | null; joins: string[]; scripts: InlineScript[] } | null {
  const note = command.includes("\u0000") || command.includes("\r") ? null : NOTE.exec(command);
  // The end word alone on an earlier line would end the note there, and the rest would run.
  if (note && !note[4].split("\n").includes(note[3])) return { pieces: [[NOTE_MARK, note[1]]], joins: [], scripts: [] };
  const scripts: InlineScript[] = [];
  // The end word must stand alone on its line, as the shell needs it (only <<- lets tabs lead it); a carriage return is never read.
  const heredoc = /(^|[\s;&|])(python3?|node|ruby|perl)[ \t]+-[ \t]*<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\4[ \t]*\n([\s\S]*?)\n(\t*)\5(?=\n|$)/g;
  const lifted = command.includes("\r") ? command : command.replace(heredoc, (whole, before: string, program: string, dash: string, quote: string, _end: string, body: string, tabs: string, at: number) => {
    // Inside quotes or a comment it is text, not a here-document: lifting it out could hide the commands around it.
    if (!topLevel(command, at + before.length)) return whole;
    if ((!dash && tabs) || (!quote && /[$`\\]/.test(body))) return whole;
    scripts.push({ language: SCRIPT_PROGRAMS[program].language, body });
    return `${before}${SCRIPT_MARK}${scripts.length - 1}`;
  });
  if (lifted.includes(SCRIPT_MARK) && command.includes(SCRIPT_MARK)) return null;
  const joins: string[] = [];
  // "$(git merge-base HEAD origin/main)" only looks up a commit, so it reads as one. It must be a whole word, or the start of a
  // range: beside anything else (":branch"), an empty answer would change what the command means.
  const plain = lifted.replace(/(^|[ \t])\$\(git merge-base (?!-)[\w./-]+ (?!-)[\w./-]+\)(?=\.\.|[ \t\n]|$)/g, `$1${"0".repeat(40)}`);
  return { pieces: splitCommand(plain, joins, root), joins, scripts };
}

/** True when a place in a command is outside any quotes and any comment, read from the start. Any backslash fails closed. */
function topLevel(command: string, index: number): boolean {
  let quote: "'" | '"' | null = null;
  let comment = false;
  for (let at = 0; at < index; at += 1) {
    const char = command[at];
    if (comment) {
      if (char === "\n") comment = false;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "\\") return false;
    if (char === "'" || char === '"') quote = char;
    else if (char === "#" && (at === 0 || /[\s;&|]/.test(command[at - 1]))) comment = true;
  }
  return quote === null && !comment;
}

/**
 * What makes a script more than one sentence can say: loading other code or
 * programs, reaching the system, the network or the environment, building
 * text Arcadia can't read (escapes, char codes, decoding), and any path that
 * starts outside its own copy. Such a script reads as unexplained. Passing
 * this is no proof a script stays in its own copy; the card says so.
 */
const SCRIPT_REACH = [
  /\b(import|require|__import__|importlib|exec|eval|compile|globals|locals|getattr|setattr|vars|breakpoint|input|subprocess|system|spawn|fork|socket|urllib|requests|http|https|fetch|environ|getenv|process|child_process|Function|chr|fromCharCode|decode|encode|base64|codecs|bytes|pickle|marshal|ctypes|shutil|rmtree|unlink|remove|rmdir|chmod|symlink|rename|constructor|prototype|globalThis|Deno|Bun)\b\s*[.(]?/,
  /\\(x|u|U|N|[0-7])/,
  /['"]\s*(\/|~|\.\.)/
];

/** A script's piece: the files in its own copy it names (at most three), found as quoted paths that are there. */
function scriptPiece(script: InlineScript, where: Where): Piece {
  if (SCRIPT_REACH.some((pattern) => pattern.test(script.body))) return { kind: "unknown" };
  const named: string[] = [];
  for (const match of script.body.matchAll(/['"]([A-Za-z0-9_][A-Za-z0-9_./-]{0,120}\.[A-Za-z0-9]{1,8})['"]/g)) {
    const file = match[1];
    if (named.includes(file) || climbsBack(file) || !where.root) continue;
    if (!where.cwds.every((cwd) => exists(path.join(where.root!, cwd, file)))) continue;
    if (ownPath(file, where)) named.push(file.replace(/[^A-Za-z0-9._/-]/g, "").slice(0, 80));
  }
  return { kind: "script", language: script.language, targets: named.slice(0, 3) };
}

function exists(place: string): boolean {
  try {
    return present(place);
  } catch {
    return false;
  }
}

/**
 * A command as pieces of words, split at && || ; | and newlines. Null when it
 * does something the table can't read safely: command substitution, variable
 * expansion, redirection into a file, background jobs, subshells, or
 * unbalanced quotes.
 */
/** The most words one brace list may become: past that the command is left unread. */
const BRACE_WORDS = 32;

/** Where the brace list that opens at `start` closes, or -1 when it runs into anything but plain names, commas and braces. */
function braceEnd(command: string, start: number): number {
  let depth = 0;
  for (let at = start; at < command.length; at += 1) {
    const char = command[at];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return at;
    } else if (!/[\w./,-]/.test(char)) return -1;
  }
  return -1;
}

/** "{a,b{c,d}}" as the shell expands it: ["a", "bc", "bd"]. Null for a list of fewer than two, or more than BRACE_WORDS words. */
function expandBraceList(list: string): string[] | null {
  const inner = list.slice(1, -1);
  const items: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= inner.length; at += 1) {
    const char = inner[at];
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if ((char === "," && depth === 0) || at === inner.length) {
      items.push(inner.slice(from, at));
      from = at + 1;
    }
  }
  if (items.length < 2) return null;
  const words: string[] = [];
  for (const item of items) {
    const expanded = expandBraceWord(item);
    if (!expanded) return null;
    words.push(...expanded);
    if (words.length > BRACE_WORDS) return null;
  }
  return words;
}

/** One item of a brace list, with any lists inside it expanded. */
function expandBraceWord(item: string): string[] | null {
  const open = item.indexOf("{");
  if (open === -1) return item.includes("}") ? null : [item];
  let depth = 0;
  let close = -1;
  for (let at = open; at < item.length; at += 1) {
    if (item[at] === "{") depth += 1;
    else if (item[at] === "}" && --depth === 0) { close = at; break; }
  }
  if (close === -1) return null;
  const middle = expandBraceList(item.slice(open, close + 1));
  const rest = expandBraceWord(item.slice(close + 1));
  if (!middle || !rest) return null;
  const words = middle.flatMap((m) => rest.map((r) => item.slice(0, open) + m + r));
  return words.length > BRACE_WORDS ? null : words;
}

/**
 * awk that only picks lines: conditions on the line number, a plain /pattern/ or a counter, and print, next, exit or a
 * counter change. No word after print, quote, pipe, call or variable file name, so it can write, run or open nothing.
 */
const AWK_TEST = String.raw`!?(?:\/[\w^$#.: *-]{1,60}\/|[a-z](?: ?[=!<>]= ?\d{1,6}| ?[<>] ?\d{1,6})?|(?:FNR|NR) ?(?:[=!<>]=|[<>]) ?\d{1,6})`;
const AWK_STEP = String.raw`(?:if ?\(${AWK_TEST}\) ?)?(?:print(?: \$0)?|next|exit|[a-z](?:\+\+| ?= ?\d{1,3}))`;
const AWK_PRINT = new RegExp(`^(?: *(?:${AWK_TEST}(?: ?(?:&&|\\|\\|) ?${AWK_TEST})* ?)?\\{ ?${AWK_STEP}(?: ?; ?${AWK_STEP})*;? ?\\})+ *$`);

/** "awk 'NR>=5 && NR<=9' file": a condition alone prints the lines that meet it. */
const AWK_LINES = new RegExp(`^ *${AWK_TEST}(?: ?(?:&&|\\|\\|) ?${AWK_TEST})* *$`);

/** awk that adds up one column and prints sums of it: no quote, call, pipe or redirect, so it can write, run or open nothing. */
const AWK_COLUMN = String.raw`\$\d{1,2} ?(?:~ ?\/\^\[[\w-]{1,20}\]\+\$\/|[=!<>]= ?\d{1,9}|[<>] ?\d{1,9})`;
const AWK_SUM = new RegExp(String.raw`^ *(?:${AWK_COLUMN}(?: ?&& ?${AWK_COLUMN})* ?)?\{ ?([a-z]{1,12}) ?\+= ?\$\d{1,2} ?;? ?\} ?END ?\{ ?print (?:\1|\d{1,12})(?:(?: ?[-+*/,] ?)(?:\1|\d{1,12}))* ?;? ?\} *$`);

/** Programs that only read the files they are given, so a pattern may stand for them. */
const STAR_READERS = new Set(["rg", "ls", "wc", "head", "tail", "cat"]);
/** More names than this are not worth reading one by one: the pattern is left unread. */
const STAR_NAMES = 200;

/** The names a plain pattern stands for, below the folder the shell is in: stars in the last part only. Null when it can't be told for sure. */
function starNames(word: string, root: string): string[] | null {
  const parts = /^((?:[\w@][\w.@-]*\/)*)([\w.@-]*\*[\w.@*-]*)$/.exec(word);
  if (!parts || parts[2].startsWith(".") || (parts[1] !== "" && !insideWord(parts[1]))) return null;
  const match = new RegExp(`^${parts[2].replace(/[.]/g, "\\.").replace(/\*+/g, ".*")}$`);
  let entries: string[];
  try {
    entries = fs.readdirSync(path.join(root, parts[1])).filter((name) => match.test(name));
  } catch {
    return null;
  }
  // A leading dot is hidden from the pattern unless the shell is set otherwise; a leading dash would be read as an option.
  if (entries.length === 0 || entries.length > STAR_NAMES || entries.some((name) => name.startsWith("-") || name.startsWith("."))) return null;
  return entries.sort().map((name) => parts[1] + name);
}

/**
 * `joins`, when given, gets what joins each piece to the next: "|", ";", "&&",
 * "||" or a newline, and "?" when more than one stands between them. `root`,
 * when given, is the folder the shell starts in: a plain pattern ("tests/loop*")
 * handed to a program that only reads becomes the names it stands for there.
 */
export function splitCommand(command: string, joins?: string[], root: string | null = null): string[][] | null {
  const pieces: string[][] = [];
  const marks: string[] = [];
  let words: string[] = [];
  let word = "";
  let quoted = false;
  let quote: "'" | '"' | null = null;
  // What a plain brace list ("docs/{a,b}.md") has made of the word so far: the shell expands it into one word for each.
  let heads: string[] | null = null;
  let starred = false;
  let moved = false;
  let unread = false;
  const endWord = () => {
    if (starred) {
      const names = root && !moved && !heads && !quoted && words.length > 0 && STAR_READERS.has(words[0]) ? starNames(word, root) : null;
      if (names) words.push(...names);
      else unread = true;
      starred = false;
    } else if (heads) words.push(...heads.map((head) => head + word));
    else if (word !== "" || quoted) words.push(word);
    word = "";
    quoted = false;
    heads = null;
  };
  const endPiece = (join = "") => {
    endWord();
    if (words.length > 0) {
      moved ||= /^(cd|pushd|popd|env|command|builtin)$/.test(words[0]);
      pieces.push(words);
      marks.push(join);
    } else if (join && marks.length > 0) marks[marks.length - 1] = "?";
    words = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const next = command[index + 1] ?? "";
    if (quote) {
      if (char === quote) quote = null;
      // Between double quotes a backslash stays as it is ("a\|b" for grep), unless it stands before one of these.
      else if (quote === '"' && (char === "$" || char === "`" || (char === "\\" && (next === "" || /[$`"\\\r\n]/.test(next))))) return null;
      else word += char;
      continue;
    }
    // A "#" that starts a word begins a comment, where a quote mark is only text: reading it as a quote would hide the lines after it.
    if (char === "#" && word === "" && !quoted) return null;
    if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
      continue;
    }
    if (char === "{") {
      // Only lists of plain names, at least two to a list, nested or not: anything else ("{}", "${x}", "{a..z}") is left unread.
      const end = braceEnd(command, index);
      const names = end === -1 ? null : expandBraceList(command.slice(index, end + 1));
      const next: string[] = names ? (heads ?? [""]).flatMap((head) => names.map((name) => head + word + name)) : [];
      if (!names || next.length > BRACE_WORDS) return null;
      heads = next;
      word = "";
      index = end;
      continue;
    }
    if (char === "*" && root) {
      starred = true;
      word += char;
      continue;
    }
    // An apostrophe inside quoted text ('it'\''s'): the shell takes the escaped one as itself.
    if (char === "\\" && next === "'" && quoted) {
      word += next;
      index += 1;
      continue;
    }
    if (/[$`\\(){}*?[\]]/.test(char)) return null;
    if (char === "&" && next === "&") {
      endPiece("&&");
      index += 1;
      continue;
    }
    if (char === "|" && next === "|") {
      endPiece("||");
      index += 1;
      continue;
    }
    if (char === "\r") return null;
    if (char === ";" || char === "|" || char === "\n") {
      endPiece(char);
      continue;
    }
    // A lone & runs a job in the background (2>&1 is read with the redirects below).
    if (char === "&") return null;
    if (char === ">" || char === "<") {
      // Only "2>&1", ">&2" and output thrown away (">/dev/null", "2>/dev/null") are read, and only when the redirect ends
      // there: ">&1foo" or ">/dev/nullfoo" writes a file. Any other redirect writes or reads a file.
      const rest = command.slice(index);
      const match = /^(>&[12]|>\s*\/dev\/null)(?=$|[\s;&|])/.exec(rest);
      if (char === ">" && !quoted && (word === "" || word === "2" || word === "1") && match) {
        index += match[0].length - 1;
        word = "";
        continue;
      }
      return null;
    }
    if (char === " " || char === "\t") {
      endWord();
      continue;
    }
    word += char;
  }
  if (quote) return null;
  endPiece();
  if (unread) return null;
  joins?.push(...marks);
  return pieces;
}

/**
 * Programs that only read, with the flags each may take. A flag outside its
 * list (one that runs a program, writes a file or pages output) makes the
 * piece unknown. `paths` says which plain arguments name files: those must be
 * inside the worker's own copy. "pattern" skips the first one (a search
 * pattern) unless -e/-f name the pattern instead.
 */
const LOOK: Record<string, { flags: RegExp; paths: "all" | "none" | "pattern" | "filter"; max?: number }> = {
  pwd: { flags: /^-[LP]$/, paths: "none", max: 0 },
  true: { flags: /^$/, paths: "none", max: 0 },
  ls: { flags: /^-[A-Za-z1]+$|^--(all|almost-all|long|human-readable|recursive|reverse|classify|directory|size|color(=\w+)?|sort=\w+|time=\w+)$/, paths: "all" },
  cat: { flags: /^-[AbeEnstTuv]+$|^--(number|number-nonblank|show-all|show-ends|show-tabs|squeeze-blank)$/, paths: "all" },
  head: { flags: /^-(\d+|[nc]\d*|[qvz])$|^--(lines|bytes)=\d+$|^--(quiet|silent|verbose)$/, paths: "all" },
  // -f, -F and --follow never finish, so the worker would wait forever: not a look.
  tail: { flags: /^-(\d+|[nc]\+?\d*|[qvz])$|^--(lines|bytes)=\+?\d+$|^--(quiet|silent|verbose)$/, paths: "all" },
  wc: { flags: /^-[lwcmL]+$|^--(lines|words|bytes|chars|max-line-length)$/, paths: "all" },
  grep: {
    flags: /^-[ABCEFGHILPRUVZabcefhilmnoqrsuvwxyz0-9]+$|^--(include|exclude|exclude-dir|color|colour)=[^=]+$|^--(color|colour|line-number|ignore-case|count|files-with-matches|files-without-match|recursive|fixed-strings|extended-regexp|perl-regexp|word-regexp|line-regexp|invert-match|only-matching|no-filename|with-filename|quiet|silent|no-messages|null)$|^--(max-count|context|after-context|before-context)=\d+$/,
    paths: "pattern"
  },
  rg: {
    flags: /^-[ABCcefFgHhiIjlLMmNnoqrSsTtUuvwx0-9]+$|^--(glob|iglob|type|type-not|max-count|max-depth|context|after-context|before-context|sort|sortr|color|colors|max-columns|max-filesize|replace|regexp|file)(=[^=]+)?$|^--(files|files-with-matches|files-without-match|count|count-matches|line-number|no-line-number|no-heading|heading|hidden|no-ignore|ignore-case|smart-case|case-sensitive|fixed-strings|word-regexp|line-regexp|invert-match|only-matching|json|vimgrep|follow|multiline|no-filename|with-filename|quiet|null|trim|stats|type-list|pcre2|unrestricted|no-messages|column)$/,
    paths: "pattern"
  },
  sort: { flags: /^-([bdfgiMhnRrsuVz]+|k[\d.,a-zA-Z]*|t.?)$|^--(reverse|numeric-sort|unique|ignore-case|version-sort|human-numeric-sort|general-numeric-sort|month-sort|stable|zero-terminated|key=[\w.,]+|field-separator=.)$/, paths: "all" },
  // "uniq in out" writes its second file: one file at most.
  uniq: { flags: /^-[cdiuz]+$|^--(count|repeated|ignore-case|unique)$/, paths: "all", max: 1 },
  diff: { flags: /^-[abBdEiNpqrstTuUwy0-9]+$|^--(unified(=\d+)?|recursive|brief|new-file|text|side-by-side|color(=\w+)?|ignore-[a-z-]+)$/, paths: "all" },
  file: { flags: /^-[bhiL]+$|^--(brief|mime|mime-type|mime-encoding|dereference)$/, paths: "all" },
  stat: { flags: /^-[cfLt]+$|^--(format|printf)=.*$|^--(dereference|terse|file-system)$/, paths: "all" },
  tree: { flags: /^-[adfilLpsughDFCnJPI]+$|^--(dirsfirst|noreport|gitignore|charset=\w+)$/, paths: "all" },
  du: { flags: /^-[hsackmxbL]+$|^-d\d*$|^--(max-depth=\d+|summarize|human-readable|apparent-size)$/, paths: "all" },
  df: { flags: /^-[hkTPaim]+$/, paths: "all" },
  echo: { flags: /^-[neE]+$/, paths: "none" },
  which: { flags: /^-[as]+$/, paths: "none" },
  type: { flags: /^-[aftpP]+$/, paths: "none" },
  basename: { flags: /^-[asz]+$|^--suffix=.*$/, paths: "none" },
  dirname: { flags: /^-z$/, paths: "none" },
  realpath: { flags: /^-[emsLPqz]+$/, paths: "all" },
  cut: { flags: /^-[bcdfsnz].*$|^--(delimiter|fields|characters|bytes|output-delimiter)=.*$|^--(complement|only-delimited)$/, paths: "all" },
  tr: { flags: /^-[cdsCt]+$/, paths: "none" },
  jq: { flags: /^-[rcjnsSeaCMR]+$|^--(raw-output|compact-output|sort-keys|slurp|null-input|tab|join-output|raw-input|exit-status|ascii-output|indent|arg|argjson)$/, paths: "filter" },
  nl: { flags: /^-[bdfhilnsvw].*$/, paths: "all" }
};
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const TEST_SCRIPTS = /^(test|tests|e2e|test:[\w:.-]+|spec)$/;
const CHECK_SCRIPTS = /^(lint|typecheck|type-check|check|tsc|format:check|lint:[\w:.-]+|typecheck:[\w:.-]+|check:[\w:.-]+)$/;
/** A script name that says it rewrites files ("lint:fix", "test:update"), whatever family it is in. */
const WRITING_SCRIPT = /(^|[:._-])(fix|write|update|updates|snapshot|snapshots|u|format|prettier|apply)($|[:._-])/;
const BUILD_SCRIPTS = /^(build|build:[\w:.-]+|compile)$/;
/** A script whose name speaks of going live goes live, whatever else its name says ("build:deploy", "test:release"). */
const LIVE_WORDS = /deploy|release|publish|(?<![a-z])ship(?![a-z])|(?<![a-z])prod(uction)?(?![a-z])/i;
const TEST_TOOLS = new Set(["vitest", "jest", "pytest", "mocha", "ava", "tap"]);
const CHECK_TOOLS = new Set(["tsc", "eslint", "prettier", "biome", "ruff", "mypy", "swiftlint", "stylelint"]);
/** Settings that never hold a secret, which printenv may show. */
const HARMLESS_SETTINGS = new Set(["HOME", "PATH", "PWD", "OLDPWD", "SHELL", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "CI", "NODE_ENV", "EDITOR", "HOSTNAME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CODEX_HOME"]);
/** Setting names that may hold a secret. */
const SECRET_SETTING = /TOKEN|SECRET|PASS|PWD|KEY|PRIVATE|AUTH|CREDENTIAL|COOKIE|SESSION|CERT/i;
/** Programs that read secrets or sign in. */
const KEY_PROGRAMS = new Set(["security", "ssh-keygen", "ssh-add", "gpg", "op", "pass", "printenv", "env", "keychain", "aws", "gcloud", "az", "doctl"]);
/** Programs that change Arcadia itself or the agent's permissions. */
const RULES_PROGRAMS = new Set(["arcadia", "claude", "codex", "opencode", "sudo", "su", "chmod", "chown", "crontab", "launchctl", "systemctl"]);
/** Settings a command may carry in front ("CI=1 pnpm test"). Any other (PATH, NODE_OPTIONS, …) can change what runs. */
// XDG_CACHE_HOME and npm_config_cache only move a tool's cache (Codex's sandbox sets it so gh can write one).
const SAFE_SETTINGS = new Set(["CI", "NODE_ENV", "FORCE_COLOR", "TZ", "DEBUG", "NO_COLOR", "XDG_CACHE_HOME", "npm_config_cache"]);
/** Settings that only move a tool's cache, so only into the scratch folder. */
const CACHE_SETTINGS = new Set(["XDG_CACHE_HOME", "npm_config_cache"]);
const SCRATCH_CACHE = /^\/(private\/)?tmp(\/[\w.-]+)*\/?$/;

/**
 * Where a command's pieces may be running: every folder, relative to the
 * worker's own copy ("" is its top), that a `cd` earlier in the command may
 * have left it in. A `cd` adds to the set rather than replacing it, since a
 * failed `cd`, `||` or a pipe can leave a later piece where it was.
 */
interface Where {
  root: string | null;
  /** The Project's slug, or null when unknown. */
  slug?: string | null;
  /** The name PROJECT.md gives the same Project, or null when unknown. */
  recordSlug?: string | null;
  /** The project's own GitHub repository, owner/name, or null when unknown. */
  repo?: string | null;
  /** The Operator app's own port, or null when unknown. */
  operatorPort?: number | null;
  cwds: string[];
  confirmedCwd: boolean;
  /** Scripts readCommand lifted out of the command, by their placeholder's number. */
  scripts?: InlineScript[];
}

function classify(raw: string[], where: Where): Piece {
  // "env NAME=value program …" is the same as "NAME=value program …". With no program after the settings, or with a flag, env prints or changes the whole environment.
  if (raw[0] === "env" && raw.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(raw[1])) {
    const rest = raw.slice(1);
    return rest.some((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) ? classify(rest, where) : { kind: "keys" };
  }
  let words = raw;
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
    const setting = words[0].slice(0, words[0].indexOf("="));
    if (SECRET_SETTING.test(setting)) return { kind: "keys" };
    if (!SAFE_SETTINGS.has(setting)) return { kind: "unknown" };
    // A cache moved anywhere but a scratch folder could write outside the worker's copy.
    if (CACHE_SETTINGS.has(setting) && !SCRATCH_CACHE.test(words[0].slice(setting.length + 1)) || /(^|\/)\.\.(\/|$)/.test(words[0])) return { kind: "unknown" };
    words = words.slice(1);
  }
  if (words.length === 0) return { kind: "look" };
  if (words[0] === NOTE_MARK) return raw.length === 2 && scratchPlace(raw[1], where) && newFile(raw[1]) ? { kind: "files", routine: true } : { kind: "unknown" };
  if (words[0].startsWith(SCRIPT_MARK)) {
    const script = words.length === 1 && raw.length === 1 ? where.scripts?.[Number(words[0].slice(SCRIPT_MARK.length))] : undefined;
    return script ? scriptPiece(script, where) : { kind: "unknown" };
  }
  const [named, ...given] = words;
  const program = systemProgram(named);
  // "gh api /repos/owner/name/…" is the same address without its first slash, not a folder on this computer.
  const args = program === "gh" && given[0] === "api" ? given.map((arg, index) => index > 0 && !given[index - 1].startsWith("-") ? arg.replace(/^\/(?=repos\/)/, "") : arg) : given;
  if (PWD_PROGRAMS.has(program)) return lookPiece("pwd", args, where);
  // An absolute or relative path to a program runs whatever that file is.
  if (program.includes("/")) return { kind: "unknown" };
  if (program === "cd") return cdPiece(args, where);
  // Every word of it is known, the thrown-away output (/dev/null) included.
  if (program === "curl" && operatorUp(args, where)) return { kind: "look", routine: true };
  if (program === "arcadia" && keepsPictures(args, where)) return { kind: "files", routine: true };
  const piece = classifyProgram(program, args, where);
  // Anything that would pass as harmless names only files inside its own copy: a config, a plugin or an output elsewhere runs or writes there.
  if (GRAVITY.indexOf(piece.kind) < GRAVITY.indexOf("message")) {
    const reach = argsReach(program, args, where);
    if (reach !== "inside") return { kind: reach === "keys" ? "keys" : "unknown" };
  }
  return piece;
}

function classifyProgram(name: string, args: string[], where: Where): Piece {
  if (name === "arcadia" && arcadiaRead(args, where)) return { kind: "look", routine: true };
  // The agent's own list of options: it starts no agent.
  if ((name === "claude" || name === "codex") && args.length === 1 && args[0] === "--help") return { kind: "look", routine: true };
  // Which version of an agent is installed: that starts none either.
  if ((name === "claude" || name === "codex" || name === "opencode") && args.length === 1 && args[0] === "--version") return { kind: "look", routine: true };
  if (RULES_PROGRAMS.has(name)) return { kind: "rules" };
  // printenv with names prints only those settings. Only names known to hold no secret pass (a database or webhook address can carry one); printing them all still asks.
  if (name === "printenv" && args.length > 0 && args.every(namedSetting)) return { kind: "look", routine: true };
  if (KEY_PROGRAMS.has(name)) return { kind: "keys" };
  // "set -o pipefail", "set -euo pipefail": shell options for the rest of the command, nothing else.
  if (name === "set" && args.length > 0 && args.every((arg) => /^[-+][euxo]{1,4}$/.test(arg) || arg === "pipefail")) return { kind: "look", routine: true };
  if (name === "date" && args.every((arg) => /^-[uRI]{1,3}$|^-I(date|hours|minutes|seconds|ns)$|^--(utc|iso-8601(=(date|hours|minutes|seconds|ns))?|rfc-3339=(date|seconds|ns))$|^\+[%\w:.,/\- ]{1,60}$/.test(arg))) return { kind: "look", routine: true };
  // "test -d node_modules": whether something is there, never what it holds.
  if (name === "test" && args.length === 2 && /^-[defsx]$/.test(args[0]) && !secretFile(args[1]) && (insideWord(args[1]) && ownPath(args[1], where) || scratchPlace(args[1], where))) return { kind: "look", routine: true };
  // Which programs run, by name only: a full command line (args, command, or -f) can carry a key.
  if (name === "ps" && args.length === 2 && /^-(axo|Ao|eo)$/.test(args[0]) && /^((pid|ppid|state|stat|etime|time|%cpu|%mem|pcpu|pmem|comm)(,(?!$)|$)){1,9}$/.test(args[1])) return { kind: "look", routine: true };
  if (name === "ps" && args.length === 4 && args[0] === "-o" && /^(pid|ppid|pgid|state|stat|etime|time|comm)=?$/.test(args[1]) && args[2] === "-p" && /^\d{1,9}$/.test(args[3])) return { kind: "look", routine: true };
  // How long the computer has been on, and how busy it is.
  if (name === "uptime" && args.length === 0) return { kind: "look", routine: true };
  if (name === "arcadia-app" && args.length === 1 && args[0] === "status") return { kind: "look", routine: true };
  // "awk '/^---$/{n++} {print} n==2{exit}' PROJECT.md": prints lines of its own files, and nothing else.
  if (name === "awk" && args.length > 1 && (AWK_PRINT.test(args[0]) || AWK_LINES.test(args[0])) && args.slice(1).every((file) => !/^-|=/.test(file))) return routineRead(args.slice(1), where);
  // "… | awk '{total += $4} END {print total}'": adds up what comes in, and opens nothing.
  if (name === "awk" && args.length === 1 && AWK_SUM.test(args[0])) return { kind: "look", routine: true };
  // "mise which node": where a program is installed.
  if (name === "mise" && args.length === 2 && args[0] === "which" && /^[a-z][\w-]{0,40}$/.test(args[1])) return { kind: "look", routine: true };
  // What kind of computer this is, never its name.
  if ((name === "uname" && args.every((arg) => /^-[smrpv]{1,5}$/.test(arg))) || (name === "arch" && args.length === 0)) return { kind: "look", routine: true };
  if ((name === "echo" || name === "basename" || name === "dirname") && args.every((arg) => !/[$`]/.test(arg))) return { kind: "look", routine: true };
  // "printf 'ready\n'": one piece of plain text. A flag ("-vPATH") or a "%" ("%n", or "%d" in zsh) can set a shell variable, and PATH decides what runs next.
  if (name === "printf" && args.length === 1 && /^[^-]/.test(args[0]) && !/[$`%]/.test(args[0])) return { kind: "look", routine: true };
  // "… | fold -w 200": wraps what comes in, and opens nothing. Any other bare number is a file.
  if (name === "fold" && args.length > 0 && /^(-[bs]{1,2}( |$))*(-[bs]{0,2}w ?\d{1,4})?$/.test(args.join(" "))) return { kind: "look", routine: true };
  if (name === "type" && args.length > 0 && args.every((arg) => /^-[aftpP]{1,3}$|^[A-Za-z0-9][\w.-]{0,60}$/.test(arg))) return { kind: "look", routine: true };
  // "command -v gh" says where a program is, and runs nothing.
  if (name === "command" && args[0] === "-v" && args.length > 1 && args.slice(1).every((arg) => /^[A-Za-z0-9][\w.-]{0,60}$/.test(arg))) return { kind: "look", routine: true };
  // Which local models are installed: "ollama run", "pull" and "rm" still ask.
  if (name === "ollama" && args.length === 1 && (args[0] === "list" || args[0] === "ps")) return { kind: "look", routine: true };
  if (name === "mktemp") return mktempPiece(args, where);
  if (["node", "npm", "pnpm", "yarn", "bun", "python3", "git", "gh"].includes(name) && args.length === 1 && (args[0] === "--version" || args[0] === "-v" || args[0] === "-V")) return { kind: "look", routine: true };
  if (name === "tar") return tarPiece(args, where);
  if (name === "rm" || name === "rmdir" || name === "unlink" || name === "shred") {
    const targets = args.filter((arg) => !arg.startsWith("-"));
    if (targets.length === 0) return { kind: "unknown" };
    // Its own copy: only what it plainly made and threw away (archives, logs, pictures) or an empty folder, since any other file may hold
    // edits not yet saved in Git. The scratch folder is shared with every other program, so deleting there still asks.
    if (name !== "shred" && args.every((arg) => !arg.startsWith("-") || arg === "-f" || arg === "--") && targets.every((target) => tidyTarget(target, where) && (name === "rmdir" || LEFTOVER_FILE.test(target)))) {
      return { kind: "delete", own: true, tidy: true, targets: targets.map((target) => nameOf(target)) };
    }
    // rm takes a link away and never follows it, so a link in its own copy is its own even when it points elsewhere.
    if (name !== "shred" && targets.every((target) => ownLink(target, where))) return { kind: "delete", own: true, links: true, targets: targets.map((target) => nameOf(target)) };
    return { kind: "delete", own: targets.every((target) => ownPath(target, where)) };
  }
  if (name === "mkdir" || name === "touch" || name === "cp" || name === "mv" || name === "ln") {
    const targets = args.filter((arg) => !arg.startsWith("-"));
    if (targets.length === 0) return { kind: "unknown" };
    if (targets.some((target) => secretFile(target))) return { kind: "keys" };
    // After "--" or the first name, a word like "-p" can be a file or folder (macOS reads it so), not a flag: the real destination.
    const names = args.findIndex((arg) => arg === "--" || !arg.startsWith("-"));
    if (args.slice(names + 1).some((arg) => arg.startsWith("-") && arg !== "--")) return { kind: "unknown" };
    // A flag can name a place of its own ("cp -t /etc", "--target-directory=…"), so only flags that name nothing pass as routine.
    const plainFlags = name !== "ln" && args.every((arg) => !arg.startsWith("-") || arg === "--" || FILE_FLAGS[name].test(arg));
    // Its scratch folder (/tmp) is shared: new folders there, or a copy onto a new name, touch nothing of anyone else's. A move
    // takes only its own leftovers out of its copy (any other file may hold unsaved edits); a scratch file may be someone else's.
    const moving = name === "cp" || name === "mv";
    if (plainFlags && !moving && name !== "touch" && targets.every((target) => scratchPlace(target, where))) return { kind: "files", routine: true };
    if (plainFlags && moving && targets.length >= 2 && scratchPlace(targets.at(-1)!, where) && newScratch(targets.slice(0, -1), targets.at(-1)!)
      && targets.slice(0, -1).every((target) => name === "cp" ? tidyTarget(target, where) || scratchPlace(target, where) : tidyTarget(target, where) && LEFTOVER_FILE.test(target))) {
      return { kind: "files", routine: true };
    }
    // Its run's artifacts folder is where it is told to leave pictures: a copy of its own onto a new name there.
    if (plainFlags && name === "cp" && targets.length >= 2 && where.confirmedCwd && artifactsPlace(targets.at(-1)!, where) && newScratch(targets.slice(0, -1), path.resolve(where.root!, targets.at(-1)!))
      && targets.slice(0, -1).every((target) => tidyTarget(target, where) && (resolveAll(target, where) ?? []).every((place) => plainFile(path.join(where.root!, place))))) return { kind: "files", routine: true };
    if (plainFlags && name === "cp" && targets.length >= 2 && copiesIn(targets.slice(0, -1), targets.at(-1)!, where)) return { kind: "files", routine: true };
    if (!targets.every((target) => ownPath(target, where))) return { kind: "outside" };
    // Where each name lands after any cd, not only the name as typed.
    // Both as named and where a link really leads ("notes.txt" pointing at ".env").
    const places = targets.flatMap((target) => realPlaces(target, where));
    if (places.some((place) => secretFile(place))) return { kind: "keys" };
    if (targets.some((target) => rulesFile(target)) || places.some((place) => rulesFile(place))) return { kind: "rules" };
    // A link can point anywhere; anything else stays in its own copy, where Git keeps what it saved.
    // Beyond plain copies (copiesIn), a copy or move must land on a new name: a folder or a move could wipe more than one line shows.
    const landsNew = !moving || targets.length >= 2 && landsOnNew(targets.slice(0, -1), targets.at(-1)!, where)
      && realPlaces(targets.at(-1)!, where).every((place) => !INSTALLED.test(place));
    return { kind: "files", routine: plainFlags && landsNew && places.every((place) => !buildFile(place) && !/(^|\/)\.git(\/|$)/i.test(place)) };
  }
  if (name === "rg") return rgPiece(args, where);
  if (Object.hasOwn(LOOK, name)) return lookPiece(name, args, where);
  if (name === "find") return findPiece(args, where);
  if (name === "sed") return sedPiece(args, where);
  if (name === "git") return gitPiece(args, where);
  // "command -v node" only says where a program is; any other form of it runs one.
  if (name === "command" && args[0] === "-v" && args.length > 1 && args.slice(1).every((arg) => /^[A-Za-z0-9][\w.-]{0,60}$/.test(arg))) return { kind: "look", routine: true };
  if (name === "gh") return ghPiece(args, where);
  if (PACKAGE_MANAGERS.has(name)) return packagePiece(name, args);
  if (name === "npx" || name === "pnpx" || name === "bunx") return toolPiece(args);
  if (TEST_TOOLS.has(name)) return testPiece(args);
  if (CHECK_TOOLS.has(name)) return checkToolPiece(name, args);
  if (name === "curl" || name === "wget") return fetchPiece(name, args, where);
  if (name === "go") return args[0] === "test" ? { kind: "test" } : args[0] === "build" || args[0] === "vet" ? { kind: "build" } : { kind: "unknown" };
  if (name === "cargo") {
    if (args[0] === "test") return { kind: "test" };
    if (args[0] === "build" || args[0] === "check" || args[0] === "clippy") return { kind: "build" };
    if (args[0] === "publish") return { kind: "publish" };
    return { kind: "unknown" };
  }
  if (name === "swift") return args[0] === "test" ? { kind: "test" } : args[0] === "build" ? { kind: "build" } : { kind: "unknown" };
  if (name === "make") return args.length === 0 || args.every((arg) => arg === "build" || arg === "all") ? { kind: "build" } : args.every((arg) => arg === "test" || arg === "check") ? { kind: "test" } : { kind: "unknown" };
  if (name === "xcodebuild") return args.includes("archive") || args.includes("-exportArchive") ? { kind: "unknown" } : args.includes("test") ? { kind: "test" } : { kind: "build" };
  if (Object.hasOwn(SCRIPT_PROGRAMS, name) && args.length === 2 && SCRIPT_PROGRAMS[name].flags.includes(args[0])) return scriptPiece({ language: SCRIPT_PROGRAMS[name].language, body: args[1] }, where);
  if (name === "python" || name === "python3") return args[0] === "-m" && args[1] === "pytest" ? { kind: "test" } : { kind: "unknown" };
  if (name === "wrangler") return wranglerPiece(args);
  if (HOSTING.has(name)) return hostingPiece(name, args);
  if (name === "twine" && args[0] === "upload") return { kind: "publish" };
  if (name === "docker" && args[0] === "push") return { kind: "publish" };
  if (name === "fastlane" || (name === "eas" && args[0] === "submit")) return { kind: "store" };
  if (name === "xcrun" && args[0] === "altool") return { kind: "store" };
  return { kind: "unknown" };
}

const CWD_BUDGET = 16;

/** "cd somewhere": fine while every place it may lead stays inside its own copy; otherwise nothing after it can be read. */
function cdPiece(args: string[], where: Where): Piece {
  if (args.length !== 1 || args[0].startsWith("-")) return { kind: "unknown" };
  const reached = resolveAll(args[0], where);
  if (!reached) return { kind: "unknown" };
  const next = [...new Set([...where.cwds, ...reached])];
  // Each cd can double the places a command may be: past a few, nothing after it can be read plainly.
  if (next.length > CWD_BUDGET) return { kind: "unknown" };
  where.cwds = next;
  return { kind: "look" };
}

function lookPiece(name: string, args: string[], where: Where): Piece {
  const rule = LOOK[name];
  const { flags, plain } = splitArgs(args);
  if (!flags.every((flag) => rule.flags.test(flag))) return { kind: "unknown" };
  if (rule.max !== undefined && plain.length > rule.max) return { kind: "unknown" };
  if (rule.paths === "none") return { kind: "look" };
  let files = plain;
  // "rg --files <path>" lists files and takes no pattern: every word is a place.
  const noPattern = name === "rg" && flags.some((flag) => flag === "--files" || flag === "--type-list");
  if (rule.paths === "pattern" && !noPattern && !flags.some((flag) => /^-[A-Za-z0-9]*[ef]/.test(flag) || /^--(regexp|file)\b/.test(flag))) files = plain.slice(1);
  if (rule.paths === "filter") {
    // jq can print the environment, where passwords and keys live.
    // Any word may be the filter once --arg and --argjson take theirs, so every word is read for it.
    if (plain.some((word) => /\benv\b|\$ENV|\$__loc__|input_filename/.test(word))) return { kind: "keys" };
    files = plain.slice(1);
    // "… | jq -r '.name'": sorts out what comes in, and reads no file. "jq -r '.name' package.json" reads its own.
    if (plain.length >= 1 && flags.every((flag) => /^-[rceS]{1,4}$|^--(raw-output|compact-output)$/.test(flag)) && GH_JQ.test(plain[0]) && !/\b(import|include|inputs?|debug)\b/.test(plain[0])) return files.length > 0 ? routineRead(files, where) : { kind: "look", routine: true };
  }
  return readPaths(files, where);
}

const RG_SWITCH = /^-[nFiSsHhilwvxoqcIN]{1,10}$|^--(line-number|no-line-number|no-heading|heading|ignore-case|smart-case|case-sensitive|fixed-strings|word-regexp|line-regexp|invert-match|only-matching|files-with-matches|files-without-match|count|json|vimgrep|no-filename|with-filename|column|trim|sort=path)$/;
const RG_NUMBER = /^(-[ABCm]|--(?:max-count|context|after-context|before-context|max-depth))$/;
const RG_TYPE = /^(-[tT]|--type(?:-not)?)$/;
const RG_GLOB = /^(-g|--i?glob)$/;
/**
 * "Only these files" ("*.test.ts", "docs/*vision*.md"): rg then also searches an ignored or hidden file of that name,
 * though not inside ignored or hidden folders. So the name must end like source or a document, never like a key or
 * settings, and no file named like a key may be there to match (keyWithin).
 */
const RG_ONLY_ENDING = /\.(tsx?|jsx?|mjs|cjs|css|html|md|swift|py|sh)$/i;
const RG_ONLY = /^(?:[\w*][\w.*-]*\/){0,6}[\w*][\w.*-]*\.[a-z]+$/;
/** More files than this are not looked through for keys: the search asks instead. */
const KEY_SEARCH_MAX = 20_000;

/**
 * Whether a folder an "only these files" search covers holds a file named like
 * a key with one of those endings ("credentials.ts", ".env.ts"): ignored or
 * hidden, the pattern would still open it. Skips the folders rg skips.
 */
function keyWithin(place: string, anyEnding = false): boolean {
  const waiting = [place];
  let seen = 0;
  while (waiting.length > 0) {
    const folder = waiting.pop()!;
    let entries: fs.Dirent[];
    try {
      if (!fs.statSync(folder).isDirectory()) continue;
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const entry of entries) {
      if ((seen += 1) > KEY_SEARCH_MAX) return true;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") waiting.push(path.join(folder, entry.name));
      } else if ((anyEnding || RG_ONLY_ENDING.test(entry.name)) && secretFile(entry.name)) return true;
    }
  }
  return false;
}

/** Parse option values in order so none can take the place of a path check. */
function rgPiece(args: string[], where: Where): Piece {
  const positional: string[] = [];
  let listing = false;
  let explicitPattern = false;
  let only = false;
  let anyEnding = false;
  let options = true;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (options && arg === "--") {
      options = false;
      continue;
    }
    if (!options || !arg.startsWith("-") || arg === "-") {
      positional.push(arg);
      continue;
    }
    if (arg === "--files") {
      listing = true;
      continue;
    }
    if (RG_SWITCH.test(arg) || /^-[ABCm]\d{1,6}$/.test(arg)) continue;
    const [flag, attached] = arg.split(/=(.*)/s);
    const value = attached ?? args[++i];
    if (value !== undefined) {
      if (RG_NUMBER.test(flag) && DIGITS.test(value)) continue;
      if (RG_TYPE.test(flag) && /^\w{1,20}$/.test(value)) continue;
      // Any other positive glob can override ignore rules and expose ignored or hidden files.
      // "*.ts*" also matches what comes after ("a.ts.pem"), so every file named like a key counts, whatever its ending.
      if (RG_GLOB.test(flag) && /^\*\.(ts|js|md)\*$/.test(value)) {
        only = true;
        anyEnding = true;
        continue;
      }
      if (RG_GLOB.test(flag) && value.length <= 120 && !value.includes("..") && (expandBraceWord(value) ?? [""]).every((name) => RG_ONLY.test(name) && RG_ONLY_ENDING.test(name) && !secretFile(name))) {
        only = true;
        continue;
      }
      if (RG_GLOB.test(flag) && /^![\w./*?-]{1,120}$/.test(value) && !value.startsWith("!/") && !value.split("/").includes("..")) continue;
      if (flag === "-e" || flag === "--regexp") {
        explicitPattern = true;
        continue;
      }
    }
    return lookPiece("rg", args, where);
  }
  if (!listing && !explicitPattern && positional.length === 0) return { kind: "unknown" };
  const named = listing || explicitPattern ? positional : positional.slice(1);
  const files = named.length ? named : ["."];
  if (only && files.some((file) => routinePlaces(file, where)?.some((place) => keyWithin(path.join(where.root!, place), anyEnding)) ?? true)) return lookPiece("rg", args, where);
  return routineRead(files, where);
}

/** The words without "--project <its own Project>", or null when they name another Project. */
function withoutOwnProject(args: string[], where: Where): string[] | null {
  const at = args.indexOf("--project");
  if (at === -1) return args;
  const named = args[at + 1];
  if (!named || (named !== where.slug && named !== where.recordSlug)) return null;
  return [...args.slice(0, at), ...args.slice(at + 2)];
}

/**
 * "arcadia asset add design/x shot.png": keeps copies of pictures the builder made beside its own Project's others, as
 * design work is told to. Without --replace the command refuses a name that is taken, so nothing is written over.
 */
function keepsPictures(args: string[], where: Where): boolean {
  if (args[0] !== "asset" || args[1] !== "add" || !where.slug || !where.root || !where.confirmedCwd) return false;
  const words = withoutOwnProject(args.slice(2), where)?.filter((arg) => arg !== "--json");
  if (!words || words.length < 2 || words.some((word) => word.startsWith("-"))) return false;
  // Without --project the command takes the nearest PROJECT.md's, which a folder inside the copy may have of its own.
  if (!args.includes("--project") && !where.cwds.every((cwd) => {
    const slug = projectSlugFrom(path.join(where.root!, cwd));
    return slug !== null && (slug === where.slug || slug === where.recordSlug);
  })) return false;
  const [folder, ...files] = words;
  if (!/^[A-Za-z0-9][\w-]*(\/[A-Za-z0-9][\w-]*)*$/.test(folder)) return false;
  return files.every((file) => {
    if (!/\.(png|jpe?g|webp|gif)$/i.test(file) || secretFile(file)) return false;
    if (scratchPlace(file, where)) return plainFile(file) && !secretFile(realNearest(file) ?? file);
    const places = tidyTarget(file, where) ? resolveAll(file, where) : null;
    return places !== null && places.length > 0 && places.every((place) => plainFile(path.join(where.root!, place)));
  });
}

/**
 * The two Arcadia commands every session is told to run before it edits, in exactly those forms, searching only its own
 * Project's lessons. They change no Project record; the CLI only logs that they ran. No other arcadia command, flag or workspace: those change Arcadia's records.
 */
function arcadiaRead(args: string[], where: Where): boolean {
  // Help only prints: subcommand names and then --help or -h, nothing else.
  if (args.length >= 1 && (args.at(-1) === "--help" || args.at(-1) === "-h") && args.slice(0, -1).every((arg) => /^[a-z][a-z0-9-]{0,40}$/.test(arg))) return true;
  if (args.length === 3 && args[0] === "work" && args[1] === "monitor") return args[2] === "--no-pull-requests";
  // Read-only views, with no flag that points them at another workspace or Project.
  if (args[0] === "workspace" && args[1] === "resolve") return args.slice(2).every((arg) => arg === "--json");
  if (args[0] === "loop" && args[1] === "status") return args.slice(2).every((arg) => arg === "--json");
  if (args[0] === "agent-ask" && args[1] === "vision") return args.slice(2).every((arg) => arg === "--json");
  if (args[0] === "design" && args[1] === "check") {
    const rest = args.slice(2);
    return rest.filter((arg) => !arg.startsWith("-")).length === 1 && rest.every((arg) => !arg.startsWith("-") || arg === "--json" || arg === "--ready" || arg === "--matrix");
  }
  // The vision views read records and change nothing ("read-only, creates no work"): show, trace and synthesis, never record or a write.
  if (args[0] === "loop" && args[1] === "vision") {
    const verb = args[2] === undefined || args[2].startsWith("-") ? "show" : args[2];
    if (verb !== "show" && verb !== "trace" && verb !== "synthesis") return false;
    const rest = args.slice(args[2] === verb ? 3 : 2);
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index] === "--json" || (verb === "show" && rest[index] === "--portfolio")) continue;
      if (verb !== "synthesis" && rest[index] === "--project" && Boolean(where.slug) && rest[index + 1] === where.slug) { index += 1; continue; }
      return false;
    }
    return true;
  }
  // Which releases reached customers: "show" (also what no verb means) and "weeks" read the record. "check" reaches the network and saves, "import" adds records.
  if (args[0] === "loop" && args[1] === "releases") {
    const verb = args[2] === undefined || args[2].startsWith("-") ? "show" : args[2];
    // "watch <project>" and "pages <project>" alone print which public addresses are checked; any option beside --json sets them.
    if (verb === "watch" || verb === "pages") {
      const named = args.slice(3).filter((arg) => arg !== "--json");
      return named.length === 1 && /^[a-z0-9][a-z0-9-]{0,60}$/.test(named[0]);
    }
    if (verb !== "show" && verb !== "weeks") return false;
    const rest = args.slice(args[2] === verb ? 3 : 2);
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index] === "--json") continue;
      if (verb === "show" && rest[index] === "--since" && /^\d{4}-\d\d-\d\d([T ][\d:.]{4,12}(Z|[+-]\d\d:\d\d)?)?$/.test(rest[index + 1] ?? "")) { index += 1; continue; }
      return false;
    }
    return true;
  }
  // Whether a run could cost money, which AGENTS.md makes a worker check first: it reads the sign-in state, prints no key and spends nothing.
  if (args[0] === "spend" && args[1] === "check") {
    const rest = args.slice(2).filter((arg) => arg !== "--json");
    return rest.length % 2 === 0 && rest.every((arg, index) => {
      if (index % 2 === 0) return /^--(provider|launch-env|model)$/.test(arg);
      const flag = rest[index - 1];
      return flag === "--provider" ? /^(claude|codex|opencode|all)$/.test(arg) : flag === "--launch-env" ? /^(current|stripped)$/.test(arg) : /^[A-Za-z0-9][\w.:/-]{0,80}$/.test(arg);
    });
  }
  // The name every agent must look up before it commits (AGENTS.md): it prints an identity and never writes Git's settings.
  if (args[0] === "identity" && (args[1] === "resolve" || args[1] === "roster")) {
    const rest = args.slice(2).filter((arg) => arg !== "--json");
    return rest.length % 2 === 0 && rest.every((arg, index) => index % 2 === 0 ? args[1] === "resolve" && /^--(agent|tier|model|effort|role)$/.test(arg) : /^[A-Za-z0-9][\w./:-]{0,80}$/.test(arg));
  }
  // Where a picture its own Project keeps is stored, or which ones there are: "asset add" copies files in, so it still asks.
  if (args[0] === "asset" && (args[1] === "path" || args[1] === "list")) {
    const own = args[1] === "list" ? withoutOwnProject(args.slice(2), where) : args.slice(2);
    if (own === null) return false;
    const [name, ...rest] = own.filter((arg) => arg !== "--json");
    if (rest.length > 0 || (name ?? "").includes("..")) return false;
    if (args[1] === "list") return name === undefined || /^[\w][\w./-]{0,200}$/.test(name);
    return Boolean(where.slug) && (name ?? "").startsWith(`asset:${where.slug}/`) && /^asset:[\w./-]{1,300}$/.test(name);
  }
  // Its own Project's cards, waiting or answered: a look never answers one.
  if (args[0] === "loop" && args[1] === "cards" && args.includes("--project")) {
    return withoutOwnProject(args.slice(2), where)?.every((arg) => arg === "--all" || arg === "--json") ?? false;
  }
  if (args[0] === "loop" && args[1] === "draft") {
    const showing = args[2] === "show";
    const shown = showing ? args.slice(3) : args.slice(2);
    // "loop draft show <slug>": its own Project, named. A bare word after "draft" is a verb that may change the draft.
    const rest = showing && shown[0] !== undefined && !shown[0].startsWith("-") && shown[0] === where.slug ? shown.slice(1) : shown;
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index] === "--json") continue;
      if (rest[index] === "--project" && Boolean(where.slug) && rest[index + 1] === where.slug) { index += 1; continue; }
      if (rest[index] === "--since" && /^\d{1,9}$/.test(rest[index + 1] ?? "")) { index += 1; continue; }
      return false;
    }
    return true;
  }
  const json = (rest: string[]) => rest.every((arg) => arg === "--json");
  const ownLessons = (scope: string | undefined) => [where.slug, where.recordSlug].some((name) => Boolean(name) && scope === `project:${name}`);
  const ownScope = (rest: string[]) => rest.length >= 2 && rest[0] === "--scope" && ownLessons(rest[1]) && json(rest.slice(2));
  if (args[0] === "learn" && args[1] === "search") return args.length >= 5 && !args[2].startsWith("-") && ownScope(args.slice(3));
  if (args[0] === "learn" && args[1] === "show") return args.length >= 3 && /^lesson_[0-9a-f]{6,40}$/.test(args[2]) && json(args.slice(3));
  // Capturing a lesson (a sentence, never a one-word subcommand) for its own Project is how every agent records what it learned (AGENTS.md): evidence, never authority.
  if (args[0] === "learn" && args.length >= 4 && !args[1].startsWith("-") && /\s/.test(args[1].trim())) {
    const rest = args.slice(2);
    for (let index = 0; index < rest.length; index += 1) {
      const value = rest[index + 1];
      if (rest[index] === "--scope" && ownLessons(value)) index += 1;
      else if (rest[index] === "--provenance" && /^(observation|inference)$/.test(value ?? "")) index += 1;
      else if (rest[index] === "--confidence" && /^(low|medium|high)$/.test(value ?? "")) index += 1;
      else if (rest[index] === "--evidence" && value !== undefined && !value.startsWith("-")) index += 1;
      else return false;
    }
    return rest.includes("--scope");
  }
  if ((args[0] === "project" && args[1] === "list") || (args[0] === "host-yield" && args[1] === "status")) return json(args.slice(2));
  if (args[0] === "portfolio") return json(args.slice(1));
  return false;
}

function routineRead(files: string[], where: Where): Piece {
  const read = readPaths(files, where);
  return read.kind === "look" && files.every((file) => routinePlaces(file, where)?.every((place) => !secretFile(place)))
    ? { kind: "look", routine: true }
    : read;
}

function sedPiece(args: string[], where: Where): Piece {
  const [mode, ...rest] = args;
  // -e keeps the expression from becoming another filename if GNU sed is on a Mac.
  const bsdInPlace = mode === "-i" && rest[0] === "" && rest[1] === "-e";
  const gnuInPlace = mode === "--in-place";
  const expression = bsdInPlace ? rest.slice(1) : rest;
  const [typed, ...files] = expression[0] === "-e" ? expression.slice(1) : expression;
  // "1,/^---$/{p;}" is "1,/^---$/p" with braces.
  const script = mode === "-n" ? typed?.replace(/\{ ?p ?;? ?\}$/, "p") : typed;
  // "… | sed -n '5,9p'": prints lines of what comes in, and reads no file.
  if (mode === "-n" && script && files.length === 0 && script.split(";").every((part) => SED_PRINT.test(part))) return { kind: "look", routine: true };
  // "… | sed 's@docs/@@g'": swaps words in what comes in, and reads or writes no file.
  if ((args.length === 1 && SED_SWAP.test(args[0])) || (args.length === 2 && /^-[Er]$/.test(mode) && SED_SWAP.test(args[1]))) return { kind: "look", routine: true };
  if (!script || files.length === 0) return { kind: "unknown" };
  if (mode === "-n" && script.split(";").every((part) => SED_PRINT.test(part)) && files.every((file) => !file.startsWith("-"))) {
    return routineRead(files, where);
  }
  if (!(bsdInPlace || gnuInPlace) || !/^s[/|#@:][^\\\r\n]*$/.test(script)) return { kind: "unknown" };
  const [pattern, , flags, extra] = script.slice(2).split(script[1]);
  // A basic-regexp wildcard can rewrite a whole file. Only literal text qualifies.
  if (!pattern || !/[\p{L}\p{N}_]/u.test(pattern) || /[.[*^$]/.test(pattern)) return { kind: "unknown" };
  if (extra !== undefined || flags === undefined || !/^(g|[1-9]\d{0,5})?$/.test(flags)) return { kind: "unknown" };
  let checksBuild = false;
  for (const file of files) {
    const places = routinePlaces(file, where);
    if (!places) return { kind: "unknown" };
    if (places.some(secretFile)) return { kind: "keys" };
    if (places.some((place) => rulesFile(place) || /^(docs\/plans\/|mission_log\.md$|\.agents\/)/i.test(place))) return { kind: "rules" };
    if (!places.every((place) => existingRegularFile(path.join(where.root!, place)))) return { kind: "unknown" };
    checksBuild ||= places.some(buildFile);
  }
  return { kind: "edit", routine: !checksBuild && (where.confirmedCwd || files.every((file) => path.isAbsolute(file))) };
}

const SED_ADDRESS = String.raw`(?:\d+|\$|/[^/\\\r\n]+/)`;
const SED_PRINT = new RegExp(`^${SED_ADDRESS}(?:, ?${SED_ADDRESS})?p$`);
/** One "s" with the same mark throughout, ending in nothing but g, I or a count: "w" writes a file and "e" runs a program. */
const SED_SWAP = /^s([/|#@:])(?:(?!\1)[^\\\r\n]|\\[^\r\n])+\1(?:(?!\1)[^\\\r\n]|\\[^\r\n])*\1[gI\d]{0,3}$/;

function existingRegularFile(file: string): boolean {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
}

/** Check both the supplied name and the real path relative to the worktree. */
function routinePlaces(file: string, where: Where): string[] | null {
  if (!where.root || file.startsWith("=") || !insideWord(path.isAbsolute(file) ? path.relative(where.root, file) : file)) return null;
  const places = resolveAll(file, where);
  if (!places) return null;
  const root = realOrSelf(where.root);
  const canonical = places.map((place) => realNearest(path.join(where.root!, place)));
  if (canonical.some((place) => place === null)) return null;
  const all = [...places, ...canonical.map((place) => path.relative(root, place!))];
  return all.every((place) => !place || insideWord(place)) ? all : null;
}

/** Reading files: a secret is a key, anything outside its own copy is more than one sentence can say. */
function readPaths(files: string[], where: Where): Piece {
  if (files.some((file) => secretFile(file))) return { kind: "keys" };
  // A glob or a git "rev:path" can reach a secret no plain name shows.
  if (files.some((file) => /[*?[{:]/.test(file))) return { kind: "unknown" };
  if (files.some((file) => (resolveAll(file, where) ?? []).some((place) => secretFile(place)))) return { kind: "keys" };
  return files.every((file) => resolveAll(file, where) !== null) ? { kind: "look" } : { kind: "unknown" };
}

/** find with only tests that read: no -exec, -delete, -fprint, -ok … */
function findPiece(args: string[], where: Where): Piece {
  const TESTS = /^-(name|iname|path|ipath|wholename|iwholename|type|maxdepth|mindepth|newer|mtime|mmin|size|empty|not|o|or|a|and|print|print0|prune|regex|iregex)$/;
  if (!args.every((arg) => !arg.startsWith("-") || TESTS.test(arg))) return { kind: "unknown" };
  if (args.includes("!")) return { kind: "unknown" };
  // The starting folders come before the first test; a test's value (a name pattern) isn't a folder.
  const start = args.slice(0, args.findIndex((arg) => arg.startsWith("-")) === -1 ? args.length : args.findIndex((arg) => arg.startsWith("-")));
  return readPaths(start, where);
}

/** A program's arguments, as flags (before a lone "--") and plain words. */
function splitArgs(args: string[]): { flags: string[]; plain: string[] } {
  const flags: string[] = [];
  const plain: string[] = [];
  let ended = false;
  for (const arg of args) {
    if (!ended && arg === "--") ended = true;
    else if (!ended && arg.startsWith("-") && arg !== "-") flags.push(arg);
    else plain.push(arg);
  }
  return { flags, plain };
}

/**
 * Every argument that could name a file (a plain word, a --flag=value's value
 * or a short flag's attached value, as in -F/file or -C/) stays inside its own
 * copy, and none is a secret. A commit's or pull request's message is skipped:
 * it is never a file.
 */
function argsReach(program: string, args: string[], where: Where): "inside" | "outside" | "keys" {
  // Programs that only read check their own files (a search pattern or a jq filter isn't one).
  if (Object.hasOwn(LOOK, program) || program === "find" || program === "sed") return "inside";
  const prose = program === "git" ? /^(-m|--message)$/ : program === "gh" ? /^(-b|--body|-t|--title)$/ : null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (prose && prose.test(arg)) {
      index += 1;
      continue;
    }
    if (prose && /^--(message|body|title)=/.test(arg)) continue;
    // gh's own jq filter (".[] | {state}") is never a file, however much it looks like a hidden folder.
    if (program === "gh" && (arg === "--jq" || arg === "-q") && GH_JQ.test(args[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    const value = arg.startsWith("--") ? (arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : "") : arg.startsWith("-") ? arg.slice(2) : arg;
    if (value === "" || value === "-") continue;
    // Any word may name a secret file ("git add certs/server.pem", "git add api/.env").
    if (secretFile(value)) return "keys";
    if (/^https?:\/\//.test(value)) continue;
    if (!looksLikePath(value)) continue;
    if (SCRATCH_PROGRAMS.has(program) && (scratchPlace(value, where) || ((program === "gh" || program === "cp") && artifactsPlace(value, where)))) continue;
    if (resolveAll(value, where) === null) return "outside";
  }
  return "inside";
}

/** A word that reaches outside if read as a path: absolute, from home, or climbing with "..". */
function looksLikePath(value: string): boolean {
  return value.startsWith("/") || value.startsWith("~") || value.split("/").some((part) => part === ".." || /^\.[*?[]/.test(part));
}

/** A web address with a sign-in inside it ("https://<token>@github.com/…"). */
const ADDRESS_WITH_KEY = /https?:\/\/[^\s/"]*@/i;

/**
 * Whether "git remote -v" prints only plain addresses: neither the copy's own Git settings nor the person's hold an address
 * with a sign-in in it. Settings it can't read, or that take in other files, leave it to the operator.
 */
function remotesArePlain(where: Where): boolean {
  if (!where.root || !where.confirmedCwd || !where.cwds.every((cwd) => cwd === "")) return false;
  try {
    let folder = path.join(where.root, ".git");
    const own = [];
    // A worktree's .git is a file naming its own folder, which names the shared one.
    if (fs.statSync(folder).isFile()) {
      const named = /^gitdir: (.+)$/m.exec(fs.readFileSync(folder, "utf8"));
      if (!named) return false;
      folder = path.resolve(where.root, named[1].trim());
      // Settings of this copy alone (extensions.worktreeConfig).
      own.push(path.join(folder, "config.worktree"));
      const shared = path.join(folder, "commondir");
      if (fs.existsSync(shared)) folder = path.resolve(folder, fs.readFileSync(shared, "utf8").trim());
    }
    own.push(path.join(folder, "config.worktree"));
    const personal = [path.join(os.homedir(), ".gitconfig"), path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "git", "config")];
    return settingsPlain(path.join(folder, "config")) && [...own, ...personal].every((file) => !fs.existsSync(file) || settingsPlain(file));
  } catch {
    return false;
  }
}

/** Whether a Git settings file, and every file it takes in, holds no address with a sign-in. Throws when one can't be read. */
function settingsPlain(file: string, depth = 0): boolean {
  const text = fs.readFileSync(file, "utf8");
  if (depth > 3 || ADDRESS_WITH_KEY.test(text)) return false;
  let including = false;
  for (const line of text.split("\n")) {
    if (/^\s*\[/.test(line)) {
      including = /^\s*\[include/i.test(line);
      // A setting on the heading's own line is left to the operator.
      if (including && !/\]\s*$/.test(line)) return false;
      continue;
    }
    if (!including || /^\s*([#;].*)?$/.test(line)) continue;
    const named = /^\s*path\s*=\s*"?([^"\\#;]+?)"?\s*$/i.exec(line);
    if (!named) return false;
    const taken = named[1].startsWith("~/") ? path.join(os.homedir(), named[1].slice(2)) : path.resolve(path.dirname(file), named[1]);
    // Git passes over a file that isn't there.
    if (fs.existsSync(taken) && !settingsPlain(taken, depth + 1)) return false;
  }
  return true;
}

function gitPiece(args: string[], where: Where): Piece {
  // It only keeps a look from taking Git's lock.
  const [verb, ...rest] = args[0] === "--no-optional-locks" ? args.slice(1) : args;
  const flags = rest.filter((arg) => arg.startsWith("-"));
  // Flags that run a program, write a file or page output, whatever the verb.
  if (flags.some((flag) => /^(-O|--open-files-in-pager|--output|--ext-diff|--textconv|--exec|--upload-pack|--receive-pack|--config|--template|--paginate|--no-verify|--git-dir|--work-tree)/.test(flag))) return { kind: "unknown" };
  switch (verb) {
    case "status":
    case "log":
    case "diff":
    case "show":
    case "rev-parse":
    case "ls-files":
    case "blame":
    case "describe":
    case "shortlog":
    case "grep":
    case "merge-base":
      // "rev:path" (git show HEAD:.env) reads a file from history; a secret name there is a key.
      if (rest.some((arg) => !arg.startsWith("-") && arg.includes(":") && secretFile(arg.slice(arg.indexOf(":") + 1)))) return { kind: "keys" };
      // One of its own files as it was at a version ("git show main:src/a.ts").
      if (verb === "show" && rest.length === 1) {
        const [version, ...named] = rest[0].split(":");
        if (named.length === 1 && gitRef(version) && insideWord(named[0])) return { kind: "look", routine: true };
      }
      // Names and commit ids only, never a file's contents.
      return { kind: "look", routine: ["rev-parse", "ls-files", "describe", "merge-base"].includes(verb) && rest.every((arg) => !arg.includes(":")) };
    case "rev-list":
      // Counting or listing commits: ids only.
      return rest.length > 0 && rest.every((arg) => /^--(count|left-right|no-merges|merges|first-parent|reverse|max-count=\d{1,6})$/.test(arg) || gitRange(arg)) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "merge-tree":
      // Tries a merge without touching any file or branch, and says whether it would conflict.
      return rest[0] === "--write-tree" && rest.slice(1).filter((arg) => arg !== "--name-only").length === 2 && rest.slice(1).every((arg) => arg === "--name-only" || gitRef(arg)) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "reflog":
      // Where its own copy has been, newest first: "expire" and "delete" are words, so they ask.
      return rest.every((arg) => /^-\d{1,4}$|^--format=[%\w :|,.-]{1,60}$/.test(arg)) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "ls-tree":
      // The names and sizes of its own files at a version, never what they hold.
      return flags.every((flag) => /^-[rltd]{1,4}$|^--(name-only|long|full-tree)$/.test(flag)) && rest.length > flags.length && rest.filter((arg) => !arg.startsWith("-")).every((arg, index) => index === 0 ? gitRef(arg) : insideWord(arg)) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "worktree":
      // Which copies there are; any other word makes, moves or removes one.
      return rest[0] === "list" && rest.slice(1).every((arg) => arg === "--porcelain") ? { kind: "look", routine: true } : { kind: "unknown" };
    case "var":
      return rest.length === 1 && /^GIT_(AUTHOR|COMMITTER)_IDENT$/.test(rest[0]) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "archive":
      // To its output, for a tar beside it to unpack: no --output, --remote or --exec.
      return rest.every((arg) => (/^--(format=(tar|zip)|prefix=[\w-][\w.-]{0,59}\/?)$/.test(arg) && !arg.includes("..")) || arg === "--" || (!arg.startsWith("-") && !arg.includes(":") && !/[$`]/.test(arg)))
        ? { kind: "look", routine: true, ownArchive: true }
        : { kind: "unknown" };
    case "branch":
      // Only listing is looking: a name, -u or any other flag writes refs or config.
      return rest.every((arg) => /^(-a|-r|-v|-vv|-l|--list|--all|--remotes|--verbose|--show-current|--no-color)$/.test(arg)) ? { kind: "look" } : { kind: "unknown" };
    case "remote":
      // "update" and "prune" reach the network and rewrite remote-tracking refs: catching up, not looking.
      if ((rest[0] === "update" || rest[0] === "prune") && rest.slice(1).every((arg) => /^[\w.-]+$/.test(arg))) return { kind: "catchup" };
      if (rest.length === 0) return { kind: "look", routine: true };
      if ((rest.length === 1 && rest[0] === "-v") || (rest.length === 2 && rest[0] === "get-url" && REMOTE_NAME.test(rest[1]))) return { kind: "look", routine: remotesArePlain(where) };
      return rest.length === 2 && (rest[0] === "show" || rest[0] === "get-url") && /^[\w.-]+$/.test(rest[1]) ? { kind: "look" } : { kind: "unknown" };
    case "ls-remote":
      // What the named remote has right now, by name: the same reach as catching up, and nothing is saved.
      return rest.length > 0 && rest.filter((arg) => !arg.startsWith("-"))[0] === "origin" && rest.every((arg) => /^(--heads|--tags|--refs|-q|--exit-code)$/.test(arg) || /^[\w][\w./-]*$/.test(arg)) ? { kind: "look", routine: true } : { kind: "unknown" };
    case "fetch":
      // Only from a named remote ("origin"): a URL or a path fetches from anywhere.
      return remoteNamed(rest) ? { kind: "catchup", routine: ownFetch(rest) } : { kind: "unknown" };
    case "pull":
      return flags.some((flag) => flag === "--force" || flag === "-f") || !remoteNamed(rest) ? { kind: "unknown" } : { kind: "catchup" };
    case "rebase":
      return flags.some((flag) => /^(-[a-zA-Z]*[ix]|--interactive|--exec)/.test(flag)) ? { kind: "unknown" } : { kind: "catchup" };
    case "merge":
      // Taking in the main line (origin/main and the like) is catching up; merging anything else is a decision.
      return rest.includes("--abort") || rest.includes("--continue") || rest.some((arg) => /^(origin|upstream)\//.test(arg)) ? { kind: "catchup" } : { kind: "unknown" };
    case "add":
    case "commit":
      // Marking named files of its own to be saved next: no pattern, no folder climbing, no key. Nothing is saved yet.
      if (verb === "add" && rest.length > 0 && rest.every((arg) => arg !== "." && insideWord(arg) && ownPath(arg, where))) return { kind: "save", routine: true };
      // -n (skip the checks) hides in a cluster too: -anm.
      return rest.some((arg) => /^--no-verify$|^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg)) ? { kind: "unknown" } : { kind: "save" };
    case "stash":
      return rest[0] === "drop" || rest[0] === "clear" ? { kind: "delete", own: true } : { kind: "save" };
    case "switch":
    case "checkout": {
      // A new work line; -B and -C reset one that may already exist, and the main line is never a new one.
      const name = splitArgs(rest).plain[0] ?? "";
      if (flags.some((flag) => /^-[BC]|^--force-create/.test(flag)) || MAIN_LINE.test(name)) return { kind: "unknown" };
      return flags.length === 1 && (flags[0] === "-b" || flags[0] === "-c") ? { kind: "save" } : { kind: "unknown" };
    }
    case "push":
      return pushPiece(rest);
    case "config":
      return { kind: "rules" };
    case "clean":
    case "reset":
    case "restore":
      return { kind: "delete", own: true, discard: true };
    default:
      return { kind: "unknown" };
  }
}

/** One version, or two joined by dots ("HEAD...origin/main"). */
function gitRange(value: string): boolean {
  const ends = value.split(/\.{2,3}/);
  return ends.length <= 2 && ends.every(gitRef);
}

/** Main lines: never a work line to send or create. */
const MAIN_LINE = /^(refs\/heads\/)?(main|master|trunk|develop|HEAD)$/;
/** A remote by its name ("origin"), never a URL or a path. */
const REMOTE_NAME = /^[A-Za-z][\w-]*$/;

/**
 * "git fetch origin main", or with that branch's own bookmark spelled out
 * (main:refs/remotes/origin/main): it downloads the project's saved work and
 * moves origin's bookmarks, adding any tag origin put on that work. It names no
 * branch, file or tag of its own to change ("tag v1" is Git's way to ask for one).
 */
function ownFetch(rest: string[]): boolean {
  const { flags, plain } = splitArgs(rest);
  const [remote, ...refs] = plain;
  return remote === "origin"
    && flags.every((flag) => /^(-q|--quiet|--no-tags)$/.test(flag))
    && !refs.includes("tag")
    && refs.every((ref) => {
      const [from, to, ...more] = ref.replace(/^\+/, "").split(":");
      const branch = from.replace(/^refs\/heads\//, "");
      return more.length === 0 && /^[A-Za-z0-9][\w./-]{0,120}$/.test(branch) && !branch.includes("..")
        && (to === undefined || to === `refs/remotes/origin/${branch}`);
    });
}

function remoteNamed(rest: string[]): boolean {
  const remote = splitArgs(rest).plain[0];
  return remote === undefined || REMOTE_NAME.test(remote);
}

/**
 * Sending saved work for review: a plain push of a work line to a named remote.
 * Tags and versions publish, release and production lines go live; forcing,
 * deleting, mirroring, renaming on the way ("a:b"), a URL or naming the main
 * line is not something one sentence can make safe.
 */
function pushPiece(rest: string[]): Piece {
  const { flags, plain } = splitArgs(rest);
  if (flags.some((flag) => flag === "--tags" || flag === "--follow-tags")) return { kind: "publish" };
  const targets = plain.slice(1).map((ref) => ref.replace(/^\+/, "").split(":").pop() ?? "");
  if (targets.some((ref) => ref.startsWith("refs/tags/") || /^v?\d+(\.\d+)+([-+.][\w.-]*)?$/.test(ref))) return { kind: "publish" };
  if (targets.some((ref) => /^(refs\/heads\/)?(release|releases|production|prod|live|gh-pages)([/_-]|$)/.test(ref))) return { kind: "live" };
  if (!flags.every((flag) => /^(-u|--set-upstream|-q|--quiet|-v|--verbose|--porcelain|--progress)$/.test(flag))) return { kind: "unknown" };
  if (!remoteNamed(rest)) return { kind: "unknown" };
  const refs = plain.slice(1);
  // Without a named branch it pushes whatever is current, which may be the main line.
  if (refs.length === 0 || refs.every((ref) => ref === "HEAD")) return { kind: "unknown" };
  if (refs.some((ref) => ref.includes(":") || ref.startsWith("+") || (MAIN_LINE.test(ref) && ref !== "HEAD") || ref.startsWith("refs/"))) return { kind: "unknown" };
  return { kind: "share" };
}

const GH_OTHER_READS = "Auto mode approves only checking pull requests and test runs (gh pr view, checks, list or diff, gh issue view or list, gh run view, watch or list) on the project's own repository.";

function ghPiece(args: string[], where: Where): Piece {
  const [group, verb, ...rest] = args;
  if (group === "--version" && args.length === 1) return { kind: "look", routine: true };
  // "gh auth status" says which account is signed in; the token stays hidden unless asked for (--show-token).
  if (group === "auth" && verb === "status" && rest.length === 0) return { kind: "look", routine: true, github: {} };
  if (group === "auth" || group === "secret" || group === "ssh-key" || group === "gpg-key") return { kind: "keys" };
  if (group === "release") return verb === "view" || verb === "list" ? { kind: "look", github: { why: GH_OTHER_READS } } : { kind: "publish" };
  // Running a workflow or merging a pull request is how most projects go live.
  if (group === "workflow" && verb === "run") return { kind: "live" };
  if (group === "pr" && verb === "merge") return { kind: "live" };
  const read = group !== undefined && verb !== undefined && Object.hasOwn(GH_READS, `${group} ${verb}`) ? GH_READS[`${group} ${verb}`] : null;
  if (read) {
    const why = ghReadWhy(read, rest, where);
    return why ? { kind: "look", github: { why } } : { kind: "look", routine: true, github: {} };
  }
  if ((group === "pr" || group === "issue") && (verb === "view" || verb === "list" || verb === "checks" || verb === "diff" || verb === "status")) return { kind: "look", github: { why: GH_OTHER_READS } };
  if (group === "pr" && (verb === "create" || verb === "edit")) {
    const own = ownPullRequest(verb, rest, where);
    if (own) return { kind: "share", routine: true, pullRequest: own };
  }
  if (group === "pr" && verb === "create") return { kind: "share" };
  const issue = group === "issue" && verb === "create" ? ownNewIssue(rest, where) : group === "api" ? ownIssuePost(args.slice(1), where) : null;
  if (issue) return { kind: "share", routine: true, issue };
  if ((group === "pr" || group === "issue") && (verb === "comment" || verb === "create" || verb === "review" || verb === "close" || verb === "edit")) return { kind: "message" };
  if (group === "run" && (verb === "rerun" || verb === "cancel" || verb === "delete")) {
    return { kind: "github", change: verb === "rerun" ? "A test run starts again on GitHub" : verb === "cancel" ? "A test run on GitHub is stopped" : "A test run's record on GitHub is deleted" };
  }
  if (group === "workflow" && (verb === "enable" || verb === "disable")) return { kind: "github", change: "A GitHub workflow is switched on or off" };
  // "gh repo view --json name…": which repository its own copy belongs to, or the project's own by name ("gh repo view owner/name --json …").
  if (group === "repo" && verb === "view") {
    const named = rest[0] !== undefined && !rest[0].startsWith("-") ? rest[0] : null;
    const options = named === null ? rest : rest.slice(1);
    const own = named === null
      ? where.confirmedCwd && where.cwds.every((cwd) => cwd === "")
      : Boolean(where.repo) && ghRepoName(named) === where.repo!.toLowerCase();
    const shows = (option: string, value: string | undefined) => value !== undefined && (option === "--json" ? /^[a-zA-Z,]{1,200}$/.test(value) : (option === "--jq" || option === "-q") && GH_JQ.test(value));
    if (own && options.length % 2 === 0 && options.every((arg, index) => index % 2 === 1 || shows(arg, options[index + 1]))) return { kind: "look", routine: true, github: {} };
  }
  if (group === "api" && ownRepoRead(args.slice(1), where)) return { kind: "look", routine: true, github: {} };
  if (group === "api") {
    const own = ownPullRequestPatch(args.slice(1), where);
    return own ? { kind: "share", routine: true, pullRequest: "text" } : ghApiPiece(args.slice(1));
  }
  return { kind: "unknown" };
}

/**
 * gh api reaches any part of GitHub, any repository. A request with a write
 * method or fields to send changes something there; any other is a read, but
 * one Arcadia can't confine to the project's own repository.
 */
function ghApiPiece(args: string[]): Piece {
  let method = "";
  let fields = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-X" || arg === "--method") method = (args[++index] ?? "").toUpperCase();
    else if (/^--method=/.test(arg)) method = arg.slice("--method=".length).toUpperCase();
    else if (/^-X./.test(arg)) method = arg.slice(2).toUpperCase();
    else if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(arg) || /^-[fF]./.test(arg)) fields = true;
  }
  // gh sends fields with POST unless the method says otherwise.
  if ((method && method !== "GET" && method !== "HEAD") || (fields && !method)) return { kind: "github", change: "Something on GitHub changes through its programming interface" };
  return { kind: "look", github: { why: "gh api can read any part of GitHub, not only the project's own repository, so auto mode leaves it to you." } };
}

interface GhRead {
  /** Options that take no value. */
  flags: RegExp;
  /** Options that take a value, and what the value may be. */
  valued: Record<string, RegExp>;
  /** The one thing it may name (a run, a pull request), or null for none. */
  target: RegExp | null;
  /** A pull request may also be named by its address on GitHub. */
  prAddress?: boolean;
  /** Without --repo it reads all of GitHub, wherever it runs. */
  namesRepo?: true;
}

const GH_RUN_ID = /^\d{1,20}$/;
const GH_COUNT = /^\d{1,4}$/;
/** A branch, label, login or workflow file: plain letters, no spaces, nothing that reads as a flag or an address. */
const GH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
/** A jq filter, but never one that can print the environment, where keys live. */
const GH_JQ = /^(?![\s\S]*(\benv\b|\$\s*ENV))[^\r\n]{1,300}$/;
/** --json fields, and a jq filter or Go template gh applies to the answer on this computer. */
const GH_FORMAT: Record<string, RegExp> = {
  "--json": /^[A-Za-z]{1,40}(,[A-Za-z]{1,40}){0,40}$/,
  "--jq": GH_JQ,
  "-q": GH_JQ,
  "--template": /^[^\r\n]{1,300}$/,
  "-t": /^[^\r\n]{1,300}$/
};

/** "gh search prs|issues <words> --repo <own>": plain words only, since repo: or org: in them could reach past it. */
const GH_SEARCH_WORDS = /^(?!-)(?!.*\b(?:OR|AND|NOT|or|and|not)\b)(?=.{1,200}$)(?:[\w]|"[\w][\w .-]*")(?:[\w .-]|"[\w][\w .-]*")*$/;
const GH_SEARCH: GhRead = {
  flags: /^$/,
  valued: { "--limit": GH_COUNT, "-L": GH_COUNT, "--state": /^(open|closed)$/, ...GH_FORMAT },
  target: GH_SEARCH_WORDS,
  namesRepo: true
};

/**
 * Read-only checks of the project's pull requests and test runs: each option
 * listed here only filters or formats what gh reads. Anything else (--web
 * opens a browser, a search, an unknown option) leaves the check to the
 * operator, as does naming any repository but the project's own.
 */
const GH_READS: Record<string, GhRead> = {
  "run watch": { flags: /^(--exit-status|--compact)$/, valued: { "--interval": GH_COUNT, "-i": GH_COUNT }, target: GH_RUN_ID },
  "run view": {
    flags: /^(--exit-status|--log|--log-failed|--verbose|-v)$/,
    valued: { "--job": GH_RUN_ID, "-j": GH_RUN_ID, "--attempt": GH_COUNT, "-a": GH_COUNT, ...GH_FORMAT },
    target: GH_RUN_ID
  },
  "run list": {
    flags: /^(--all|-a)$/,
    valued: {
      "--branch": GH_NAME, "-b": GH_NAME, "--workflow": GH_NAME, "-w": GH_NAME, "--user": GH_NAME, "-u": GH_NAME,
      "--status": /^[a-z_]{1,20}$/, "-s": /^[a-z_]{1,20}$/, "--event": /^[a-z_]{1,40}$/, "-e": /^[a-z_]{1,40}$/,
      "--commit": /^[0-9a-fA-F]{7,40}$/, "-c": /^[0-9a-fA-F]{7,40}$/, "--limit": GH_COUNT, "-L": GH_COUNT, ...GH_FORMAT
    },
    target: null
  },
  "pr view": { flags: /^(--comments|-c)$/, valued: { ...GH_FORMAT }, target: GH_NAME, prAddress: true },
  "pr checks": { flags: /^(--watch|--fail-fast|--required)$/, valued: { "--interval": GH_COUNT, "-i": GH_COUNT, ...GH_FORMAT }, target: GH_NAME, prAddress: true },
  "pr list": {
    flags: /^(--draft|-d)$/,
    valued: {
      "--state": /^(open|closed|merged|all)$/, "-s": /^(open|closed|merged|all)$/, "--limit": GH_COUNT, "-L": GH_COUNT,
      "--author": GH_NAME, "-A": GH_NAME, "--assignee": GH_NAME, "-a": GH_NAME, "--base": GH_NAME, "-B": GH_NAME,
      "--head": GH_NAME, "-H": GH_NAME, "--label": GH_NAME, "-l": GH_NAME, ...GH_FORMAT
    },
    target: null
  },
  "pr diff": { flags: /^(--name-only|--patch)$/, valued: { "--color": /^(always|never|auto)$/ }, target: GH_NAME, prAddress: true },
  "issue view": { flags: /^(--comments|-c)$/, valued: { ...GH_FORMAT }, target: /^#?\d{1,7}$/ },
  "issue list": {
    flags: /^$/,
    valued: {
      "--state": /^(open|closed|all)$/, "-s": /^(open|closed|all)$/, "--limit": GH_COUNT, "-L": GH_COUNT,
      "--author": GH_NAME, "-A": GH_NAME, "--assignee": GH_NAME, "-a": GH_NAME, "--label": GH_NAME, "-l": GH_NAME,
      "--milestone": GH_NAME, "-m": GH_NAME, "--search": GH_SEARCH_WORDS, "-S": GH_SEARCH_WORDS, ...GH_FORMAT
    },
    target: null
  },
  "search prs": GH_SEARCH,
  "search issues": GH_SEARCH
};

/** A worker's word as a card may quote it: plain characters only, or a stand-in. */
function quotable(value: string, otherwise: string): string {
  return /^[A-Za-z0-9_./:#-]{1,100}$/.test(value) ? value : otherwise;
}

/** A repository as gh takes it (owner/name, or github.com/owner/name), as owner/name in lower case, or null for another host. */
function ghRepoName(value: string): string | null {
  const bare = value.replace(/^https:\/\//, "").replace(/^github\.com\//i, "").replace(/\.git$/, "").replace(/\/$/, "");
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(bare) ? bare.toLowerCase() : null;
}

/**
 * "gh pr create" for its own loop/ branch, or "gh pr edit <n>" that only rewords it, on the project's own repository:
 * a title, a body, or a body file in its own copy or the scratch folder.
 */
function ownPullRequest(verb: "create" | "edit", args: string[], where: Where): "open" | "text" | null {
  if (!where.repo) return null;
  let repo: string | null = null;
  let addressed: string | null = null;
  let head = false;
  let target = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const value = args[index + 1];
    if (arg === "--title" || arg === "-t" || arg === "--body" || arg === "-b") {
      if (value === undefined) return null;
      index += 1;
    } else if (arg === "--body-file" || arg === "-F") {
      if (value === undefined || !(scratchPlace(value, where) || ownPath(value, where) || artifactsPlace(value, where)) || secretFile(value)) return null;
      index += 1;
    } else if (arg === "--repo" || arg === "-R") {
      repo = value ?? null;
      index += 1;
    } else if (verb === "create" && (arg === "--base" || arg === "-B")) {
      if (!gitRef(value)) return null;
      index += 1;
    } else if (verb === "create" && (arg === "--head" || arg === "-H")) {
      if (!gitRef(value) || !OWN_BRANCH.test(value)) return null;
      head = true;
      index += 1;
    } else if (verb === "create" && arg === "--draft") {
      continue;
    } else if (verb === "edit" && target === 0 && (/^\d{1,7}$/.test(arg) || /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d{1,7}$/i.test(arg))) {
      target += 1;
      const address = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\//i.exec(arg);
      if (address) addressed = address[1];
    } else {
      return null;
    }
  }
  if (verb === "edit" && target !== 1) return null;
  // Without --head, gh opens one for whatever branch is checked out, or asks to push one: only its own loop branch, named, is certain.
  if (verb === "create" && !head) return null;
  // A pull request's address names its repository: --repo, if given too, must name the same one.
  if (addressed !== null) {
    if (repo !== null && ghRepoName(repo) !== ghRepoName(addressed)) return null;
    repo = addressed;
  }
  if (repo !== null) return ghRepoName(repo) === where.repo.toLowerCase() ? (verb === "create" ? "open" : "text") : null;
  // Without --repo, gh uses the repository of the folder it runs in: only the top of its own copy is certain.
  return where.confirmedCwd && where.cwds.every((cwd) => cwd === "") ? (verb === "create" ? "open" : "text") : null;
}

/** The words of an issue's body file, from its own copy or the scratch folder, or null when it can't be read now. */
function issueFile(file: string | undefined, where: Where): string | null {
  if (file === undefined || secretFile(file) || !(scratchPlace(file, where) || ownPath(file, where) || artifactsPlace(file, where))) return null;
  if (!path.isAbsolute(file) && !(where.root && where.confirmedCwd && where.cwds.every((cwd) => cwd === ""))) return null;
  try {
    const real = fs.realpathSync(path.resolve(where.root ?? "/", file));
    return !secretFile(real) && fs.statSync(real).isFile() && fs.statSync(real).size <= 65_536 ? fs.readFileSync(real, "utf8") : null;
  } catch {
    return null;
  }
}

/** "gh issue create" with a title, a body and labels, on the project's own repository. Any other option (--assignee, --project, --web) asks. */
function ownNewIssue(args: string[], where: Where): "words" | "file" | null {
  if (!where.repo) return null;
  let repo: string | null = null;
  let title = false;
  let body = false;
  let file = false;
  for (let index = 0; index < args.length; index += 2) {
    const [option, value] = [args[index], args[index + 1]];
    if (value === undefined) return null;
    if (option === "--title" || option === "-t") {
      if (title || !ISSUE_TITLE(value)) return null;
      title = true;
    } else if (option === "--body" || option === "-b") {
      if (body || !ISSUE_BODY(value)) return null;
      body = true;
    } else if (option === "--body-file" || option === "-F") {
      if (body || !ISSUE_BODY(issueFile(value, where))) return null;
      body = file = true;
    } else if (option === "--label" || option === "-l") {
      if (!value.split(",").every((label) => ISSUE_LABEL.test(label))) return null;
    } else if (option === "--repo" || option === "-R") {
      if (repo !== null) return null;
      repo = value;
    } else return null;
  }
  // Without a title or a body, gh asks for them in a prompt or an editor.
  if (!title || !body) return null;
  const own = repo !== null ? ghRepoName(repo) === where.repo.toLowerCase() : where.confirmedCwd && where.cwds.every((cwd) => cwd === "");
  return own ? (file ? "file" : "words") : null;
}

/** "gh api repos/<own>/issues --method POST -f title=…": files a new issue and nothing else. */
function ownIssuePost(args: string[], where: Where): "words" | "file" | null {
  if (!where.repo) return null;
  let method = "";
  let address = "";
  let title = false;
  let body = false;
  let file = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-X" || arg === "--method") method = (args[++index] ?? "").toUpperCase();
    else if (arg === "-F" || arg === "-f" || arg === "--field" || arg === "--raw-field") {
      const match = /^(title|body|labels\[\])=(.*)$/s.exec(args[++index] ?? "");
      if (!match) return null;
      const fromFile = arg !== "-f" && arg !== "--raw-field" && match[2].startsWith("@");
      const value = fromFile ? issueFile(match[2].slice(1), where) : match[2];
      if (match[1] === "title" ? !ISSUE_TITLE(value) : match[1] === "body" ? !ISSUE_BODY(value) : value === null || !ISSUE_LABEL.test(value)) return null;
      if (match[1] === "title" ? title : match[1] === "body" && body) return null;
      title ||= match[1] === "title";
      body ||= match[1] === "body";
      file ||= fromFile;
    } else if (arg === "--jq" || arg === "-q") {
      if (!GH_JQ.test(args[++index] ?? "")) return null;
    } else if (!arg.startsWith("-") && address === "") address = arg;
    else return null;
  }
  return method === "POST" && title && body && address.toLowerCase() === `repos/${where.repo.toLowerCase()}/issues` ? (file ? "file" : "words") : null;
}

/** "gh api repos/<own>/…" read with GET, at most a --jq filter: it reads the project's own repository and nothing else. */
function ownRepoRead(args: string[], where: Where): boolean {
  if (!where.repo) return false;
  let address = "";
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--jq" || arg === "-q") {
      if (!GH_JQ.test(args[++index] ?? "")) return false;
    } else if ((arg === "-X" || arg === "--method") && (args[index + 1] ?? "").toUpperCase() === "GET") index += 1;
    else if (arg === "--paginate" || arg === "--allow-escape-sequences") continue;
    else if (!arg.startsWith("-") && address === "") address = arg;
    else return false;
  }
  const own = `repos/${where.repo.toLowerCase()}/`;
  // "compare/main...<commit>": those three dots join two versions, they don't climb.
  const climbs = address.replace(/(\/compare\/[\w-][\w./-]*?[\w-])\.\.\.(?=[\w-][^/]*$)/, "$1").includes("..");
  return address.toLowerCase().startsWith(own) && /^[\w./-]{1,300}$/.test(address) && !climbs
    // One job's log is what "gh run view --log" already prints.
    && !/\/(graphql|secrets|keys|hooks|invitations|(?<!\/actions\/jobs\/\d+\/)logs|artifacts|environments|variables)(\/|$)/i.test(address)
    // A file's contents through the API is still that file: never a key.
    && !(/\/contents\//i.test(address) && secretFile(address.slice(address.toLowerCase().indexOf("/contents/") + "/contents/".length)));
}

/** "gh api --method PATCH repos/<own>/pulls/<n> -F body=@file": rewords a pull request and nothing else. */
function ownPullRequestPatch(args: string[], where: Where): boolean {
  if (!where.repo) return false;
  let method = "";
  let address = "";
  let fields = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-X" || arg === "--method") method = (args[++index] ?? "").toUpperCase();
    else if (arg === "-F" || arg === "-f" || arg === "--field" || arg === "--raw-field") {
      const field = args[++index] ?? "";
      const match = /^(body|title)=(.*)$/s.exec(field);
      if (!match) return false;
      if (arg !== "-f" && arg !== "--raw-field" && match[2].startsWith("@")) {
        const file = match[2].slice(1);
        if (!(scratchPlace(file, where) || ownPath(file, where)) || secretFile(file)) return false;
      }
      fields += 1;
    } else if (arg === "--jq" || arg === "-q") index += 1;
    else if (!arg.startsWith("-") && address === "") address = arg;
    else return false;
  }
  return method === "PATCH" && fields > 0 && address.toLowerCase() === `repos/${where.repo.toLowerCase()}/pulls/${/\/pulls\/(\d{1,7})$/.exec(address)?.[1] ?? "x"}`;
}

/** Why a gh read can't be approved by auto mode, or null when it only reads the project's own repository. */
function ghReadWhy(read: GhRead, args: string[], where: Where): string | null {
  const own = where.repo ? where.repo.toLowerCase() : null;
  const repos: string[] = [];
  const targets: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("-") || arg === "-") {
      targets.push(arg);
      continue;
    }
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = equals > 0 ? arg.slice(0, equals) : arg;
    const attached = equals > 0 ? arg.slice(equals + 1) : undefined;
    if (flag === "--repo" || flag === "-R" || Object.hasOwn(read.valued, flag)) {
      const value = attached ?? args[++index];
      if (value === undefined) return `It gives ${flag} no value, so Arcadia can't tell what it reads.`;
      if (flag === "--repo" || flag === "-R") repos.push(value);
      else if (!read.valued[flag].test(value)) return `It gives ${flag} a value auto mode doesn't recognize, so it can't be sure the command only reads.`;
      continue;
    }
    if (attached === undefined && read.flags.test(flag)) continue;
    return `It uses the option ${flag}, which auto mode doesn't know to be only reading.`;
  }
  if (targets.length > (read.target ? 1 : 0)) return "It names more than one thing to read, which auto mode doesn't expect.";
  for (const target of targets) {
    const address = read.prAddress ? /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d{1,7}$/i.exec(target) : null;
    if (address) repos.push(address[1]);
    else if (!read.target?.test(target)) return `It names ${quotable(target, "something")}, which auto mode doesn't recognize as a run or pull request.`;
  }
  if (read.namesRepo && repos.length === 0) return `It searches all of GitHub. With plain words and --repo ${where.repo ?? "owner/name"} it would search only the project's own repository.`;
  if (!own) return "Arcadia doesn't know this project's GitHub repository, so it can't confirm the command reads only that.";
  for (const repo of repos) {
    if (ghRepoName(repo) !== own) return `It reads another repository (${quotable(repo, "one Arcadia can't name")}). Auto mode only approves reading the project's own, ${where.repo}.`;
  }
  // Without a repository named, gh reads the one its folder belongs to: only the top of its own copy is certain.
  if (repos.length === 0 && !(where.confirmedCwd && where.cwds.every((cwd) => cwd === ""))) {
    return `It doesn't name a repository and may run outside the top of the builder's own copy, so Arcadia can't confirm which one it reads. With --repo ${where.repo} it could.`;
  }
  return null;
}

/** Package-manager flags that take a value ("pnpm --filter web test"): the value isn't the verb. */
const VALUE_FLAGS = new Set(["--filter", "-F", "-C", "--dir", "--prefix", "--workspace", "--cwd"]);
/** Flags an install may carry; any other (a registry, a global install, …) changes what is fetched or where it goes. */
const INSTALL_FLAGS = /^(-D|--save-dev|-E|--save-exact|-O|--save-optional|-P|--save-prod|--frozen-lockfile|--prefer-frozen-lockfile|--immutable|--prefer-offline|--no-audit|--no-fund|--silent|--ignore-scripts|-w|--workspace-root|--filter|-F|-C|--dir|--prefix|--workspace|--cwd)$/;

function packagePiece(manager: string, args: string[]): Piece {
  if (args.some((arg) => arg === "-g" || arg === "--global" || /^--location=global/.test(arg))) return { kind: "unknown" };
  // What a package would hold, listed only: nothing is written, sent or run.
  if (manager === "npm" && args[0] === "pack" && args.includes("--dry-run") && args.includes("--ignore-scripts") && args.slice(1).every((arg) => /^--(dry-run|ignore-scripts|json|silent)$/.test(arg))) return { kind: "look", routine: true };
  const words: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (VALUE_FLAGS.has(arg) || (manager === "npm" && arg === "-w")) index += 1;
    else if (!arg.startsWith("-")) words.push(arg);
  }
  if (manager === "yarn" && words[0] === "global") return { kind: "unknown" };
  if (manager === "yarn" && words[0] === "workspace") words.splice(0, 2);
  let [verb, ...rest] = words;
  if (verb === "exec" || verb === "dlx" || verb === "x") return toolPiece(args.slice(args.indexOf(verb) + 1));
  if (verb === "run" || verb === "run-script") [verb, ...rest] = rest;
  if (verb === undefined) return manager === "yarn" ? { kind: "setup" } : { kind: "unknown" };
  // Going live is read first, so a script named "build:deploy" or "test:release" is never routine.
  if (verb === "publish") return { kind: "publish" };
  if (LIVE_WORDS.test(verb)) return { kind: "live" };
  // The verb's own flags stay with it: "pnpm eslint --fix src", "pnpm test -u".
  const after = args.slice(args.indexOf(verb) + 1);
  if (verb !== "format:check" && WRITING_SCRIPT.test(verb)) return { kind: "unknown" };
  if (verb === "test" || verb === "t" || TEST_SCRIPTS.test(verb) || TEST_TOOLS.has(verb)) return testPiece(after);
  if (CHECK_TOOLS.has(verb)) return checkToolPiece(verb, after);
  if (CHECK_SCRIPTS.test(verb)) return checkToolPiece(verb, after);
  if (BUILD_SCRIPTS.test(verb)) return { kind: "build" };
  if (verb === "login" || verb === "logout" || verb === "adduser" || verb === "token") return { kind: "keys" };
  if (verb === "install" || verb === "i" || verb === "add" || verb === "ci" || verb === "rebuild") {
    if (!args.filter((arg) => arg.startsWith("-")).every((flag) => INSTALL_FLAGS.test(flag) || (manager === "npm" && flag === "-w"))) return { kind: "unknown" };
  }
  if (verb === "ci" || verb === "rebuild") return rest.length === 0 ? { kind: "setup" } : { kind: "unknown" };
  if (verb === "install" || verb === "i" || verb === "add") {
    if (rest.length === 0) return verb === "add" ? { kind: "unknown" } : { kind: "setup" };
    const names = rest.map(packageName);
    if (names.some((value) => value === null)) return { kind: "unknown" };
    return { kind: "add", names: names as string[] };
  }
  if (verb === "list" || verb === "ls" || verb === "outdated" || verb === "why" || verb === "view" || verb === "info") return { kind: "look" };
  // "yarn wrangler deploy", "pnpm vercel": a tool by name, read as the tool.
  return toolPiece(args.slice(args.indexOf(verb)));
}

/** Programs that put a site live. */
const HOSTING = new Set(["vercel", "netlify", "firebase", "fly", "flyctl"]);

function hostingPiece(name: string, args: string[]): Piece {
  if (args.includes("login") || args.includes("logout") || args.includes("env") || args.includes("secrets")) return { kind: "keys" };
  // A bare "vercel" deploys, and so does nearly everything else it is given.
  if (name === "vercel" || args.includes("deploy") || args.includes("--prod")) return { kind: "live" };
  return { kind: "unknown" };
}

/**
 * A tool run through npx, pnpm exec or a package manager. Anything in front of
 * the tool's name that picks another package (--package, -p) or runs a command
 * (--call, -c) means the name no longer says what runs.
 */
function toolPiece(args: string[]): Piece {
  const at = args.findIndex((arg) => !arg.startsWith("-"));
  if (at === -1) return { kind: "unknown" };
  if (!args.slice(0, at).every((flag) => /^(-y|--yes|--no|--no-install|-q|--quiet|--silent)$/.test(flag))) return { kind: "unknown" };
  const words = args.slice(at).filter((arg) => !arg.startsWith("-"));
  const [tool, ...rest] = words;
  if (!tool) return { kind: "unknown" };
  if (TEST_TOOLS.has(tool)) return testPiece(args.slice(args.indexOf(tool) + 1));
  if (tool === "playwright" && rest[0] === "test") return testPiece(args.slice(args.indexOf(tool) + 1));
  if (CHECK_TOOLS.has(tool)) return checkToolPiece(tool, args.slice(args.indexOf(tool) + 1));
  if (tool === "vite" && rest[0] === "build") return { kind: "build" };
  // "wrangler@4" is the same tool with its version named.
  if (/^wrangler(@[\w.^~-]+)?$/.test(tool)) return wranglerPiece(args.slice(args.indexOf(tool) + 1));
  if (HOSTING.has(tool)) return hostingPiece(tool, args.slice(args.indexOf(tool) + 1));
  if (tool === "fastlane") return { kind: "store" };
  if (tool === "eas" && rest[0] === "submit") return { kind: "store" };
  return { kind: "unknown" };
}

/** A test run that also rewrites snapshots or files isn't "nothing changes". */
function testPiece(args: string[]): Piece {
  if (args.some((arg) => /^(-u|--update|--updateSnapshot|--update-snapshots|--snapshot-update|--fix|--write|-w)$|^--update[-=]|^--updateSnapshot=|^--update-snapshots=|^--snapshot-update=/.test(arg))) return { kind: "unknown" };
  return { kind: "test" };
}

function checkToolPiece(tool: string, args: string[]): Piece {
  if (tool === "tsc" && args.some((arg) => arg === "--build" || arg === "-b")) return { kind: "build" };
  // tsc writes its output unless told not to.
  if (tool === "tsc" && !args.some((arg) => arg === "--noEmit" || arg === "--noEmit=true")) return { kind: "build" };
  // "ruff format" and "swiftlint autocorrect" rewrite files unless only checking.
  if (tool === "ruff" && args.includes("format") && !args.some((arg) => arg === "--check" || arg === "--diff")) return { kind: "unknown" };
  if (tool === "swiftlint" && (args.includes("autocorrect") || args.includes("--autocorrect"))) return { kind: "unknown" };
  // A fix or write mode rewrites files, so it isn't "nothing changes".
  // Every --fix*, --write*, --apply*, --unsafe* form (--fix-only, --apply-unsafe, --unsafe-fixes) except a dry run.
  if (args.some((arg) => arg !== "--fix-dry-run" && /^(-w|-u|--(fix|write|update|apply|unsafe)([-=].*)?)$/.test(arg))) return { kind: "unknown" };
  return { kind: "check" };
}

function wranglerPiece(args: string[]): Piece {
  const words = args.filter((arg) => !arg.startsWith("-"));
  if (words.includes("secret")) return { kind: "keys" };
  if (words.includes("login") || words.includes("logout")) return { kind: "keys" };
  // A dry run only builds and checks; nothing goes live.
  // "--dry-run false" and "--no-dry-run" switch the dry run off again.
  const dry = args.filter((arg) => /dry-?run/i.test(arg));
  if (words.includes("deploy") && dry.length === 1 && dry[0] === "--dry-run" && !/^(false|0|no)$/i.test(args[args.indexOf("--dry-run") + 1] ?? "")) return { kind: "build" };
  if (words.includes("deploy") || words.includes("publish") || words.includes("rollback")) return { kind: "live" };
  if (words[0] === "dev" || words[0] === "whoami") return { kind: "unknown" };
  return { kind: "unknown" };
}

/** Public package CDNs: a file named with its package's exact version is the same file for everyone. */
const PACKAGE_CDN = /^https:\/\/(cdn\.jsdelivr\.net\/npm|unpkg\.com|esm\.sh)\/(@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+[\w.+-]*\/[\w./@+-]{1,200}$/;

/** A published version's record on the npm registry. */
const PACKAGE_REGISTRY = /^https:\/\/registry\.npmjs\.org\/(@[\w.-]+\/)?[\w.-]+\/\d+\.\d+\.\d+[\w.+-]*$/;

/** "curl -o <scratch or own file> <pinned CDN file>", once or many times: it saves a published building block and runs nothing. */
function cdnDownload(args: string[], where: Where): boolean {
  let outputs = 0;
  let urls = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-o" || arg === "--output") {
      const file = args[++index];
      // The scratch folder, or a new file of its own: a download never replaces a file in its copy.
      if (file === undefined || !((scratchPlace(file, where) && newFile(file)) || (ownPath(file, where) && newOwnFile(file, where) && tidyTarget(file, where))) || secretFile(file)) return false;
      outputs += 1;
    } else if (arg === "--max-time" || arg === "-m") {
      if (!/^\d{1,4}$/.test(args[++index] ?? "")) return false;
    } else if (/^-[fsSL]{1,4}$|^--(silent|show-error|location|fail|create-dirs|parallel|compressed)$/.test(arg)) {
      continue;
    } else if ((PACKAGE_CDN.test(arg) || PACKAGE_REGISTRY.test(arg)) && !arg.includes("..")) {
      urls += 1;
    } else {
      return false;
    }
  }
  // One file to its output, or each file to its own -o.
  return urls > 0 && (urls === outputs || (urls === 1 && outputs === 0));
}

/**
 * "curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3031/": whether the Operator app is up. Only its front page, on its
 * own port, and only the status or the headers: what the page says is thrown away.
 */
function operatorUp(args: string[], where: Where): boolean {
  if (!where.operatorPort) return false;
  let address = "";
  let discarded = false;
  let head = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-I" || arg === "--head" || /^-[sSf]{0,3}I[sSf]{0,3}$/.test(arg)) head = true;
    else if (/^-[sSf]{1,3}$|^--(silent|show-error|fail)$/.test(arg)) continue;
    else if (arg === "--max-time" || arg === "-m" || arg === "--connect-timeout") {
      if (!/^\d{1,3}$/.test(args[++index] ?? "")) return false;
    } else if (arg === "-o" || arg === "--output") {
      if (args[++index] !== "/dev/null") return false;
      discarded = true;
    } else if (arg === "-w" || arg === "--write-out") {
      if (!/^%\{(http_code|response_code)\}(\\n)?$/.test(args[++index] ?? "")) return false;
    } else if (address === "" && !arg.startsWith("-")) address = arg;
    else return false;
  }
  return (discarded || head) && address.replace(/\/$/, "") === `http://127.0.0.1:${where.operatorPort}`;
}

function fetchPiece(program: string, args: string[], where?: Where): Piece {
  if (program === "curl" && where && cdnDownload(args, where)) return { kind: "setup", routine: true };
  // Only a plain read of one https page: no sending data, no saving files, no other methods.
  const reading = program === "curl" ? /^(-s|-S|-sS|-Ss|-L|-sL|-Ls|-sSL|-fsSL|-fsS|-f|-I|-i|--silent|--show-error|--location|--fail|--head|--compressed)$/ : /^(-q|--quiet|-qO-|-O-|-S)$/;
  const urls = args.filter((arg) => !arg.startsWith("-"));
  const flags = args.filter((arg) => arg.startsWith("-"));
  if (urls.length !== 1 || !flags.every((flag) => reading.test(flag))) return { kind: "unknown" };
  if (program === "wget" && !flags.some((flag) => flag === "-qO-" || flag === "-O-")) return { kind: "unknown" };
  const host = safeHost(urls[0]);
  return host ? { kind: "web", host } : { kind: "unknown" };
}

/* ---------- Routine templates ---------- */

/**
 * The only shell pieces that may be "routine" (safe pick: allow for this job).
 * A positive list of exact shapes: a piece that doesn't match one is at most
 * "check", however harmless the table thinks it is. In every template each
 * flag is listed whole, with any value it carries ("-n5", "--filter=web"), a
 * flag's separate value must match its own pattern, and every other word must
 * stay inside the worker's own copy (see insideWord).
 *
 *   cd <dir>
 *   npm|pnpm|yarn test|lint|typecheck|build [words]
 *   npm|pnpm|yarn run <test|lint|typecheck|build|check[:name]|format:check> [words]
 *   npx|pnpm exec vitest|tsc|eslint [allowed flags] [words]
 *   npx|pnpm exec prettier --check [words]
 *   git status|diff|log|show [allowed flags] [words]; git branch [allowed flags]
 *   which [-as] <names>; command -v <names>
 *   ls|cat|head|tail|wc [allowed flags] [words]; grep [allowed flags] <pattern> [words]
 *   rg and sed use their own argument and path checks.
 */
interface Template {
  /** Flags allowed as written, value included. */
  flags: RegExp;
  /** Flags that take the next word as their value, and what that value may be. */
  valued?: Record<string, RegExp>;
  /** The first plain word is a search pattern, never opened as a file. */
  pattern?: boolean;
  /** At most this many plain words. */
  max?: number;
  /** Flags the general ban on running or writing would refuse, which in this program only read. */
  unbanned?: RegExp;
}

/** Never in a routine piece, whatever the program: they pick another package, run code, change folder or read a file of commands. */
const BANNED_FLAG = /^-[A-Za-z]*[pcCFe]|^--(package|call|eval|exec|config|pre|require|loader|import|output|dir|cwd|prefix|root|no-ignore|ext-diff|textconv|open-files|upload-pack|git-dir|work-tree|file)(=|$)/;
const DIGITS = /^\d{1,6}$/;
const ROUTINE_SCRIPT = /^(test|lint|typecheck|build|check)(:[a-z0-9-]+)?$|^format:check$/;

const GIT_TEMPLATES: Record<string, Template> = {
  status: { flags: /^(-s|--short|-b|--branch|-sb|-bs|--long|--porcelain(=v[12])?|-uno|--untracked-files=(no|normal|all))$/ },
  diff: { flags: /^(--stat|--shortstat|--numstat|--name-only|--name-status|--cached|--staged|--check|--no-color|--color(=(always|never|auto))?|-w|--ignore-all-space|--quiet|--exit-code|--diff-filter=[ACDMRTUXBacdmrtuxb]{1,9}|-U\d{1,3}|--unified=\d{1,3}|--no-ext-diff)$/ },
  log: {
    flags: /^(--oneline|-\d{1,4}|-n\d{1,4}|--max-count=\d{1,4}|--stat|--shortstat|--name-only|--name-status|--graph|--decorate|--no-decorate|--all|--reverse|--no-merges|--merges|--first-parent|--full-history|-m|--abbrev-commit|--no-color|--grep=[\w #.:-]{1,80}|--date=(short|iso|relative|local)|--(format|pretty)=[\w%:()<>|.,\- ]{0,80}|--(since|until)=[\w.:-]{1,40})$/,
    valued: { "-n": DIGITS }
  },
  show: { flags: /^(--stat|--shortstat|--name-only|--name-status|--oneline|--no-patch|-s|--quiet|--abbrev-commit|--no-color|--(format|pretty)=[\w%:()<>|.,\- ]{0,80})$/ },
  branch: { flags: /^(-a|--all|-r|--remotes|-v|-vv|-av|-va|-avv|--list|--show-current|--no-color)$/, max: 0 }
};

const READ_TEMPLATES: Record<string, Template> = {
  true: { flags: /^$/, max: 0 },
  nl: { flags: /^-(b[atn]|n(ln|rn|rz)|w\d{1,2}|v\d{1,6})$/ },
  which: { flags: /^-[as]+$/ },
  ls: { flags: /^-[alhtrRS1dA]{1,8}$|^--(all|almost-all|long|human-readable|recursive|reverse|color=(never|always|auto))$/ },
  cat: { flags: /^-[nbsAvET]{1,6}$|^--(number|number-nonblank|squeeze-blank)$/ },
  head: { flags: /^(-\d{1,6}|-[nc]\d{1,6}|--lines=\d{1,6}|-q)$/, valued: { "-n": DIGITS, "-c": DIGITS }, unbanned: /^-c\d{0,6}$/ },
  du: { flags: /^-[hsck]{1,4}$/, unbanned: /^-[hsck]{1,4}$/ },
  tail: { flags: /^(-\d{1,6}|-n\+?\d{1,6}|--lines=\+?\d{1,6}|-q)$/, valued: { "-n": /^\+?\d{1,6}$/ } },
  // -c counts bytes in wc and picks characters in cut; it runs nothing in either.
  wc: { flags: /^-[lwmcL]{1,5}$|^--(lines|words|chars|bytes)$/, unbanned: /^-[lwmcL]{1,5}$/ },
  cut: { flags: /^-[cbf]\d{1,6}(-\d{0,6})?(,\d{1,6}(-\d{0,6})?){0,8}$|^-d[^\w\s]$/, valued: { "-c": /^\d{1,6}(-\d{0,6})?(,\d{1,6}(-\d{0,6})?){0,8}$/ }, unbanned: /^-c$|^-c\d{1,6}(-\d{0,6})?(,\d{1,6}(-\d{0,6})?){0,8}$/ },
  grep: {
    flags: /^-[nilwvHhsoqxEIL]{1,10}$|^-[ABC]\d{1,3}$|^--(color|colour)=(never|always|auto)$|^--(line-number|ignore-case|files-with-matches|files-without-match|word-regexp|line-regexp|invert-match|only-matching|no-filename|with-filename|extended-regexp|quiet|silent|no-messages)$/,
    valued: { "-A": DIGITS, "-B": DIGITS, "-C": DIGITS, "-m": DIGITS },
    // Lines around a match: it runs nothing.
    unbanned: /^-C\d{0,3}$/,
    pattern: true
  }
};

const PM_TEMPLATE: Template = { flags: /^(--silent|-s|--if-present|-r|--recursive|--filter=[@\w.-][@\w./-]{0,60})$/, valued: { "--filter": /^[@\w.-][@\w./-]{0,60}$/ } };

const TOOL_TEMPLATES: Record<string, Template> = {
  vitest: { flags: /^(--run|--coverage|--passWithNoTests|--silent|--reporter=(default|verbose|dot|basic|json))$/ },
  tsc: { flags: /^(--noEmit|--pretty|--pretty=(true|false)|--skipLibCheck)$/ },
  eslint: { flags: /^(--quiet|--cache|--max-warnings=\d{1,5}|--format=(stylish|compact|json|unix)|--ext=[\w.,]{1,40})$/, valued: { "--max-warnings": DIGITS, "--ext": /^[\w.,]{1,40}$/ } },
  prettier: { flags: /^(--check|--list-different|-l|--log-level=(silent|error|warn|log))$/ }
};

/** A plain word that stays inside its own copy wherever it is read: relative, never climbing, never home, a variable, a URL, Git's own files or a secret. */
export function insideWord(word: string): boolean {
  // Globs ("*", "?", "[") could match a secret file, and "rev:path" (git show HEAD:.env) reads one from history.
  if (word === "" || word.length > 200 || /^[/~$-]/.test(word) || /[$`\\*?[:]/.test(word)) return false;
  if (word.split("/").some((part) => part === ".." || part.toLowerCase() === ".git" || /^\.[*?[]/.test(part))) return false;
  return !secretFile(word);
}

/** The plain words of a piece once its flags pass the template, or null. */
function matchTemplate(args: string[], template: Template): string[] | null {
  const plain: string[] = [];
  let ended = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!ended && arg === "--") {
      ended = true;
      continue;
    }
    if (!ended && arg.startsWith("-") && arg !== "-") {
      if (BANNED_FLAG.test(arg) && !template.unbanned?.test(arg)) return null;
      if (template.valued && Object.hasOwn(template.valued, arg)) {
        const value = args[index + 1];
        if (value === undefined || !template.valued[arg].test(value) || !insideWord(value)) return null;
        index += 1;
        continue;
      }
      if (!template.flags.test(arg)) return null;
      // An attached value ("--glob=x", "--filter=x") never reaches outside either.
      const value = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : "";
      if (/^[/~$]/.test(value) || value.split("/").some((part) => part === "..")) return null;
      continue;
    }
    plain.push(arg);
  }
  if (template.max !== undefined && plain.length > template.max) return null;
  return plain;
}

function wordsInside(plain: string[] | null, pattern = false): boolean {
  return plain !== null && plain.every((word, index) => (pattern && index === 0) || insideWord(word));
}

/** Whether one piece of a command matches a routine template exactly. */
export function routineTemplate(raw: string[]): boolean {
  // "env NAME=value program" is "NAME=value program" (classify reads it the same way).
  let words = raw[0] === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(raw[1] ?? "") ? raw.slice(1) : raw;
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
    const [setting, value] = [words[0].slice(0, words[0].indexOf("=")), words[0].slice(words[0].indexOf("=") + 1)];
    const plain = CACHE_SETTINGS.has(setting) ? SCRATCH_CACHE.test(value) && !value.split("/").includes("..") : /^[\w.:-]{0,40}$/.test(value);
    if (!SAFE_SETTINGS.has(setting) || !plain) return false;
    words = words.slice(1);
  }
  const [named, ...args] = words;
  if (named === undefined) return false;
  const program = systemProgram(named);
  if (PWD_PROGRAMS.has(program)) return args.length === 0;
  if (program === "cd") return args.length === 1 && insideWord(args[0]);
  if (program === "npm" || program === "pnpm" || program === "yarn") return packageTemplate(program, args);
  if (program === "npx") return toolTemplate(args);
  if (program === "git") {
    const [verb, ...rest] = args[0] === "--no-optional-locks" ? args.slice(1) : args;
    return verb !== undefined && Object.hasOwn(GIT_TEMPLATES, verb) && wordsInside(matchTemplate(rest, GIT_TEMPLATES[verb]));
  }
  if (Object.hasOwn(READ_TEMPLATES, program)) {
    const template = READ_TEMPLATES[program];
    return wordsInside(matchTemplate(args, template), template.pattern);
  }
  return false;
}

/** Which test to run, by its name: plain words the test runner compares names with. */
const TEST_NAME = /^[\w .,:()-]{1,160}$/;

/**
 * The files a "test" names, once "one at a time" and "only the test called …"
 * are taken out: "npm test -- --runInBand src/a.test.ts -t 'saves a game'".
 * Both follow the "--", so they reach the test runner and never the package manager.
 */
function testChoice(manager: string, args: string[], rest: string[]): string[] | null {
  const end = args.indexOf("--");
  if (manager !== "npm" || end === -1) return rest;
  const files = rest.slice(0, rest.length - (args.length - end - 1));
  const after = args.slice(end + 1);
  for (let index = 0; index < after.length; index += 1) {
    if (after[index] === "--runInBand") continue;
    if (after[index] === "-t" || after[index] === "--testNamePattern") {
      const name = after[++index];
      if (name === undefined || name.startsWith("-") || !TEST_NAME.test(name)) return null;
      continue;
    }
    files.push(after[index]);
  }
  return files;
}

function packageTemplate(manager: string, args: string[]): boolean {
  // "pnpm exec <tool>": nothing in front of exec.
  if (manager === "pnpm" && args[0] === "exec") return toolTemplate(args.slice(1));
  const plain = matchTemplate(args, manager === "pnpm" ? PM_TEMPLATE : { flags: /^(--silent|-s|--if-present)$/ });
  if (plain === null || plain.length === 0) return false;
  const [verb, ...rest] = plain;
  if (verb === "test") return wordsInside(testChoice(manager, args, rest));
  if (verb === "lint" || verb === "typecheck" || verb === "build") return wordsInside(rest);
  if (verb === "run") {
    const [script, ...more] = rest;
    return script !== undefined && ROUTINE_SCRIPT.test(script) && (script === "format:check" || !WRITING_SCRIPT.test(script)) && !LIVE_WORDS.test(script) && wordsInside(more);
  }
  return false;
}

function toolTemplate(args: string[]): boolean {
  const [tool, ...rest] = args;
  if (tool === undefined || !Object.hasOwn(TOOL_TEMPLATES, tool)) return false;
  if (tool === "prettier" && !rest.some((arg) => arg === "--check" || arg === "--list-different" || arg === "-l")) return false;
  return wordsInside(matchTemplate(rest, TOOL_TEMPLATES[tool]));
}

/* ---------- Events that aren't tool asks ---------- */

export type PlainEvent =
  /** Something goes live or is published: a deploy, a store release, a post. */
  | { kind: "publish"; what: string; where?: string | null }
  /** A paid service or fee. */
  | { kind: "spend"; what: string; amount: string; refundable?: boolean }
  /** A sign-in only the operator can do. */
  | { kind: "sign-in"; service: string; minutes?: number | null }
  /** A message to another person. */
  | { kind: "message"; to: string }
  /** A change to Arcadia's own rules, permissions or production switch. */
  | { kind: "rules" };

/** A non-tool event in everyday words. Each is always an ask; none is ever routine. */
export function plainForEvent(event: PlainEvent, context: PlainContext = {}): PlainAsk {
  switch (event.kind) {
    case "publish": {
      const what = plainName(event.what) || "the new version";
      const where = event.where ? plainName(event.where) : "";
      return {
        sentence: `Put ${what} live${where ? ` on ${where}` : ""}?`,
        happens: `${capital(what)} replaces what people see now`,
        undo: "Usually, by putting the old version back",
        cost: "Usually nothing",
        seenBy: "Everyone who visits",
        tier: "always-ask",
        safe: { label: "Not yet", optionId: null }
      };
    }
    case "spend": {
      const what = plainName(event.what) || "a paid service";
      const amount = plainName(event.amount) || "money";
      return {
        sentence: `${(context.project && plainName(context.project)) || "This project"} needs ${what}: ${amount}.`,
        happens: `You pay ${amount}`,
        undo: event.refundable ? "It can be refunded" : "No refund",
        cost: amount,
        seenBy: "Only you",
        tier: "always-ask",
        safe: { label: "Not now", optionId: null }
      };
    }
    case "sign-in": {
      const service = plainName(event.service) || "an account";
      const minutes = typeof event.minutes === "number" && event.minutes > 0 ? Math.round(event.minutes) : null;
      return {
        sentence: `${(context.project && plainName(context.project)) || "This project"} needs you to sign in to ${service} once.${minutes ? ` It takes about ${minutes} minute${minutes === 1 ? "" : "s"}.` : ""}`,
        happens: `You sign in to ${service} yourself, and Arcadia never sees the password`,
        undo: "Yes",
        cost: "Free",
        seenBy: "Only you",
        tier: "always-ask",
        safe: { label: "Do it now", optionId: null }
      };
    }
    case "message": {
      const to = plainName(event.to) || "someone";
      return {
        sentence: `The builder wants to send a message to ${to}.`,
        happens: `${capital(to)} gets a message`,
        undo: "Not once it's read",
        cost: "Free",
        seenBy: capital(to),
        tier: "always-ask",
        safe: { label: "Don't send", optionId: null }
      };
    }
    case "rules":
      return { ...rulesRow(), sentence: "Arcadia wants to change its own rules or permissions." };
  }
}

/** One ask standing for several identical ones (a worker that asked five times): "… (5 requests)." */
export function foldPlain(plain: PlainAsk, count: number): PlainAsk {
  if (!Number.isInteger(count) || count < 2) return plain;
  return { ...plain, sentence: plain.sentence.replace(/([.?!])?$/, (end) => ` (${count} requests)${end || "."}`) };
}

/* ---------- Helpers ---------- */

function on(context: PlainContext): string {
  const name = context.project ? plainName(context.project) : "";
  return name ? ` on ${name}` : "";
}

function whose(context: PlainContext, thing: string): string {
  return context.project && plainName(context.project) ? `${plainName(context.project)}'s ${thing.replace(/^the /, "")}` : thing;
}

/** Words fit for a sentence: letters, digits, spaces and a little punctuation, at most 80 characters. */
function plainName(value: string): string {
  return value.replace(/[^\p{L}\p{N} .,'&$€£@/+-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

function capital(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * An https URL's host, if it is an ordinary public name: never plain http, an
 * IP address (or a name that spells one), a port, a sign-in in the URL, or a
 * local, internal or cloud-metadata name.
 */
function safeHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    if (!/^[a-z0-9.-]{1,80}$/.test(host) || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(host)) return null;
    if (/(^|[.-])\d{1,3}[.-]\d{1,3}[.-]\d{1,3}[.-]\d{1,3}([.-]|$)/.test(host)) return null;
    if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(host)) return null;
    if (/(^|\.)(metadata|instance-data)(\.|$)/.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

/** A package name as npm spells it, version stripped; null for anything else (a URL, a path, a git source). */
function packageName(spec: string): string | null {
  const match = /^((?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*)(?:@[\w.^~<>=*|-]+)?$/.exec(spec);
  return match ? match[1].slice(0, 60) : null;
}

/** A file's name for a sentence: plain characters only. */
function nameOf(file: string): string {
  return path.basename(file).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 60);
}

/** Inside the worker's own copy: a relative path that never climbs out, or an absolute one under the workspace. */
function inside(file: string, workspace: string | null | undefined): boolean {
  // "~" is the home folder, never the workspace; a variable can be anywhere.
  if (!workspace || file.startsWith("~") || file.includes("$") || climbsBack(file)) return false;
  return realInside(path.resolve(workspace, file), path.resolve(workspace));
}
/** Whether a place, with every link on its way followed, is in root. A link that can't be followed is never inside. */
function realInside(place: string, root: string): boolean {
  const realRoot = realOrSelf(root);
  const resolved = realNearest(place);
  return resolved !== null && (resolved === realRoot || resolved.startsWith(`${realRoot}${path.sep}`));
}
/** True when something (a link too) is there, false when nothing is; throws on any other error, so callers fail closed. */
function present(place: string): boolean {
  try {
    fs.lstatSync(place);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}
/** "a/../b": ".." after a name. If "a" is a link, ".." leaves from wherever it points, so such a path is never read by name. */
function climbsBack(target: string): boolean {
  let named = false;
  for (const part of target.split(/[\\/]+/)) {
    if (part === "..") {
      if (named) return true;
    } else if (part !== "" && part !== ".") named = true;
  }
  return false;
}

function realOrSelf(place: string): string {
  try {
    return fs.realpathSync(place);
  } catch {
    return place;
  }
}

/** The real place a path reaches: links followed through its nearest folder that exists. */
/** The real path of a place that may not exist yet: its nearest existing part, links followed. Null when a link dangles or can't be read. */
function realNearest(place: string): string | null {
  let existing = place;
  const rest: string[] = [];
  try {
    // lstat, not exists: a dangling link is present, and a write through it lands wherever it points.
    while (!present(existing)) {
      const parent = path.dirname(existing);
      if (parent === existing) return place;
      rest.unshift(path.basename(existing));
      existing = parent;
    }
    return path.join(fs.realpathSync(existing), ...rest);
  } catch {
    return null;
  }
}

/**
 * A path as folders inside the worker's own copy ("" is its top), once for each
 * place the command may be running; null when any of them reaches outside or
 * can't be known (home, a glob that may climb, no known workspace for an absolute path).
 */
function resolveAll(target: string, where: Where): string[] | null {
  if (target === "" || target.startsWith("~") || target.split("/").some((part) => /^\.[*?[]/.test(part))) return null;
  // "a/../b" can't be read by name ("a" may be a link), absolute or not.
  if (climbsBack(target)) return null;
  if (path.isAbsolute(target)) {
    if (!where.root) return null;
    const resolved = path.resolve(target);
    if (resolved !== where.root && !resolved.startsWith(`${where.root}${path.sep}`)) return null;
    if (!realInside(resolved, where.root)) return null;
    return [path.relative(where.root, resolved)];
  }
  // Without a known worktree no place can be checked, and "a/../b" can't be read by name.
  if (!where.root) return null;
  const root = where.root;
  const realRoot = realOrSelf(root);
  const reached: string[] = [];
  for (const cwd of where.cwds) {
    let normal = path.posix.normalize(path.posix.join(cwd, target));
    if (normal === ".." || normal.startsWith("../")) return null;
    if (target.split("/")[0] === "..") {
      // "..": the parent of where the shell really is, which a link may have moved.
      const base = realNearest(path.join(root, cwd));
      if (base === null) return null;
      const real = path.resolve(base, target);
      if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) return null;
      normal = path.relative(realRoot, real).split(path.sep).join("/") || ".";
    }
    // A link in the worktree can lead out of it, so the real place is checked too.
    if (!realInside(path.join(root, normal), root)) return null;
    reached.push(normal === "." ? "" : normal.replace(/\/$/, ""));
  }
  return reached;
}

/** A file it may change or delete: inside its own copy wherever the command runs, and never the whole copy itself. */
function ownPath(target: string, where: Where): boolean {
  if (/[*?[\]]/.test(target)) return false;
  const reached = resolveAll(target, where);
  return reached !== null && reached.every((place) => place !== "");
}

/** A link (not what it points to) in its own copy, wherever the shell may be: its folder must be inside, and it must be a link there. */
function ownLink(target: string, where: Where): boolean {
  if (/[*?[\]]/.test(target) || target.endsWith("/") || target.startsWith("-") || !where.root) return false;
  const name = path.posix.basename(target);
  if (name === "" || name === "." || name === "..") return false;
  const folder = path.posix.dirname(target);
  const places = folder === "." ? where.cwds : resolveAll(folder, where);
  if (!places) return false;
  return places.every((place) => {
    try {
      return fs.lstatSync(path.join(where.root!, place, name)).isSymbolicLink();
    } catch {
      return false;
    }
  });
}

/** Files that decide what runs when the project is built, checked or saved: scripts, CI and hooks. */
function buildFile(file: string): boolean {
  const normal = file.replace(/\\/g, "/").toLowerCase();
  const base = path.posix.basename(normal);
  return ["package.json", "makefile", "justfile", ".gitlab-ci.yml", "lefthook.yml", ".pre-commit-config.yaml", "vite.config.ts", "vitest.config.ts"].includes(base)
    || /(^|\/)\.(github|husky|circleci|githooks)(\/|$)/.test(normal)
    || /(^|\/)\.git\//.test(normal);
}

/** Files that hold Arcadia's own rules or an agent's permissions. */
function rulesFile(file: string): boolean {
  // Lower case: macOS file names ignore case, so "claude.md" is CLAUDE.md.
  const normal = file.replace(/\\/g, "/").toLowerCase();
  const base = path.posix.basename(normal);
  return ["claude.md", "agents.md", "constitution.md", "project.md"].includes(base)
    || /(^|\/)\.(claude|arcadia|codex|opencode)(\/|$)/.test(normal)
    || /(^|\/)docs\/decisions\//.test(normal);
}

/** System folders whose read-only programs are the same as their bare names ("/bin/ls" is ls). */
const SYSTEM_PROGRAM = /^\/(?:usr\/)?bin\/([a-z][a-z0-9]{0,15})$/;
const SYSTEM_NAMES = new Set([...Object.keys(LOOK), "date", "echo", "basename", "dirname", "tar", "mktemp", "mkdir", "cp", "which", "type", "printenv"]);

function systemProgram(program: string): string {
  const match = SYSTEM_PROGRAM.exec(program);
  return match && SYSTEM_NAMES.has(match[1]) ? match[1] : program;
}

/** Settings whose value names a person or a place, never a secret: printenv may show them. */
function namedSetting(name: string): boolean {
  if (HARMLESS_SETTINGS.has(name) || /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL)$/.test(name)) return true;
  if (SECRET_SETTING.test(name) || /URL|URI|DSN|HOOK|CONN/.test(name)) return false;
  // How long an unanswered request waits: a number.
  if (name === "ARCADIA_PERMIT_WAIT_MINUTES") return true;
  // Which app started the command: a name.
  if (name === "ARCADIA_INVOKED_FROM") return true;
  // Arcadia's own folders and names (ARCADIA_ARTIFACTS_DIR, ARCADIA_PROJECT): places, never keys.
  return /^ARCADIA_[A-Z0-9_]*(DIR|PATH|ROOT|HOME|STATE|WORKSPACE|PROJECT|SLUG)$/.test(name);
}

/** Programs that may use the scratch folder. */
const SCRATCH_PROGRAMS = new Set(["mkdir", "cp", "mv", "touch", "tar", "mktemp", "curl", "gh", "rm", "rmdir", "unlink", "test"]);

/** A place in the computer's scratch folder (/tmp), below its top, reached by name with no climbing back and no link out. */
function scratchPlace(target: string, where: Where): boolean {
  if (!/^\/(private\/)?tmp\/[^/]/.test(target) || target.split("/").some((part) => part === ".." || part === ".") || /[*?[\]$`~]/.test(target) || secretFile(target)) return false;
  const real = realNearest(target);
  if (real === null || !/^\/(private\/)?tmp\/[^/]/.test(real)) return false;
  // A run kept under /tmp is not scratch: its own copy keeps its protected files, and its run folder holds its questions and answers.
  if (!where.root) return true;
  const run = realOrSelf(path.dirname(where.root));
  return [target, real].every((place) => place !== run && !place.startsWith(`${run}${path.sep}`) && place !== path.dirname(where.root!) && !place.startsWith(`${path.dirname(where.root!)}${path.sep}`));
}

/** "mktemp -d /tmp/name.XXXXXX": a new empty folder or file in the scratch folder. */
function mktempPiece(args: string[], where: Where): Piece {
  const plain = args.filter((arg) => arg !== "-d" && arg !== "-q");
  if (plain.length > 1 || plain.some((arg) => arg.startsWith("-"))) return { kind: "unknown" };
  if (plain.length === 1 && !(scratchPlace(plain[0], where) && /X{3,}$/.test(plain[0]))) return { kind: "unknown" };
  return { kind: "files", routine: true };
}

/**
 * tar that lists an archive (its own copy's or the scratch folder's), or unpacks
 * its own git archive, piped in, into the scratch folder. An archive file can
 * hold anything (.git/hooks, .claude, build files, links out), so unpacking one
 * always asks, and nothing is ever unpacked into its own copy.
 */
function tarPiece(args: string[], where: Where): Piece {
  let mode = "";
  let archive: string | null = null;
  let into: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "-C") {
      // One -C only: tar changes folder at each one, so an earlier one could decide where members land.
      if (into !== null) return { kind: "unknown" };
      into = args[++index] ?? null;
      continue;
    }
    if (arg === "-f") {
      archive = args[++index] ?? null;
      continue;
    }
    const bundle = /^-?([txvzjJ]{1,5})(f?)$/.exec(arg);
    if (bundle && index === 0 || bundle && arg.startsWith("-")) {
      mode += bundle[1];
      if (bundle[2]) archive = args[++index] ?? null;
      continue;
    }
    // Member names after the archive: plain words in its own copy's layout.
    if (archive !== null && insideWord(arg)) continue;
    return { kind: "unknown" };
  }
  const listing = mode.includes("t") && !mode.includes("x");
  const unpacking = mode.includes("x") && !mode.includes("t");
  if (!listing && !unpacking) return { kind: "unknown" };
  if (listing) {
    if (archive !== null && archive !== "-" && !scratchPlace(archive, where) && !ownPath(archive, where)) return { kind: "unknown" };
    return into === null ? { kind: "look", routine: true } : { kind: "unknown" };
  }
  // No -f (or -f -): what comes in, which bashRow lets through only from its own git archive (git archive … | tar -x -C /tmp/…).
  if (archive !== null && archive !== "-") return { kind: "unknown" };
  // An empty or new folder there (mktemp -d), so nothing of anyone else's is replaced.
  return into !== null && scratchPlace(into, where) && emptyFolder(into) ? { kind: "files", routine: true, needsOwnArchive: true } : { kind: "unknown" };
}

/** A folder with nothing in it yet, or nothing there at all. */
function emptyFolder(place: string): boolean {
  try {
    return fs.lstatSync(place).isDirectory() && fs.readdirSync(place).length === 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR";
  }
}

/** Kinds of step that may sit beside a tidy delete and still read as "tidying": nothing that shares, fetches or goes live. */
const TIDY_COMPANIONS = new Set<string>(["look", "files", "test", "check", "build"]);

/** Flags that only change how cp, mv, mkdir or touch work, never where. */
const FILE_FLAGS: Record<string, RegExp> = {
  cp: /^-[pnfvrRaL]{1,5}$/,
  mv: /^-[nfv]{1,3}$/,
  mkdir: /^-[pv]{1,2}$/,
  touch: /^-[acm]{1,3}$/,
};

/** Files a worker plainly made and threw away: archives, logs, pictures, temporary files. */
const LEFTOVER_FILE = /\.(tar|tgz|tar\.gz|zip|log|png|jpe?g|webp|tmp)$/i;

/** In the scratch folder, a copy or move lands on a name nothing has yet: the destination, or each source's name in a folder there. */
function newScratch(sources: string[], destination: string): boolean {
  let folder = false;
  try {
    folder = fs.lstatSync(destination).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") return false;
  }
  if (!folder) return !destination.endsWith("/") && sources.length === 1 && newFile(destination);
  return sources.every((source) => {
    const base = path.posix.basename(source);
    return base !== "" && base !== "." && base !== ".." && newFile(path.join(destination, base));
  });
}

/** Every copied or moved file lands on a name nothing has yet: the destination itself, or each source's name inside a folder that's already there. */
function landsOnNew(sources: string[], destination: string, where: Where): boolean {
  if (!where.root) return false;
  const places = resolveAll(destination, where);
  if (!places || places.length === 0) return false;
  return places.every((place) => {
    const full = path.join(where.root!, place);
    let folder = false;
    try {
      folder = fs.lstatSync(full).isDirectory();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return false;
    }
    if (!folder) return !destination.endsWith("/") && sources.length === 1 && newFile(full);
    return sources.every((source) => {
      const base = path.posix.basename(source);
      return base !== "" && base !== "." && base !== ".." && newFile(path.join(full, base));
    });
  });
}

/**
 * "cp /tmp/build/index.html site/index.html": plain files, from its own copy or the scratch folder, saved in its own copy. Like its
 * file-editing tools, it may replace a file of its own there. Folders and links still ask, since they carry more than their name
 * shows, and so does landing on Git's files, the rules, keys, build steps or installed packages.
 */
function copiesIn(sources: string[], destination: string, where: Where): boolean {
  if (!where.root) return false;
  const root = where.root;
  const places = ownPath(destination, where) || destination === "." ? resolveAll(destination, where) : null;
  if (!places || places.length === 0) return false;
  const plainSources = sources.every((source) => {
    if (scratchPlace(source, where)) return plainFile(source) && !secretFile(realNearest(source) ?? source);
    return tidyTarget(source, where) && (resolveAll(source, where) ?? []).every((place) => plainFile(path.join(root, place)));
  });
  return plainSources && places.every((place) => {
    const full = path.join(root, place);
    const folder = isFolder(full);
    if (!folder && (sources.length > 1 || destination.endsWith("/"))) return false;
    return sources.every((source) => {
      const landing = folder ? path.join(full, path.posix.basename(source)) : full;
      return tidyTarget(landing, where) && realPlaces(landing, where).every((at) => !INSTALLED.test(at)) && (newFile(landing) || plainFile(landing));
    });
  });
}

/** Installed packages: their code runs with the project's own tools. */
const INSTALLED = /(^|\/)node_modules(\/|$)/i;

/** A path inside its own copy as named, and where it really is once links are followed; empty when it can't be read. */
function realPlaces(target: string, where: Where): string[] {
  if (!where.root) return [];
  const root = where.root;
  return (resolveAll(target, where) ?? []).flatMap((place) => {
    const real = realNearest(path.join(root, place));
    return real === null ? [place] : [place, path.relative(realOrSelf(root), real)];
  });
}

/** An ordinary file with one name: not a link, a folder or anything missing. Writing to a file with a second name (a hard link) changes it there too. */
function plainFile(place: string): boolean {
  try {
    const stat = fs.lstatSync(place);
    return stat.isFile() && stat.nlink === 1;
  } catch {
    return false;
  }
}

/** A real folder that's already there, not a link to one. */
function isFolder(place: string): boolean {
  try {
    return fs.lstatSync(place).isDirectory();
  } catch {
    return false;
  }
}

/** Nothing is there yet in its own copy, wherever the shell may be standing. */
function newOwnFile(file: string, where: Where): boolean {
  const places = where.root ? resolveAll(file, where) : null;
  return places !== null && places.length > 0 && places.every((place) => newFile(path.join(where.root!, place)));
}

/** Nothing is there yet (an unreadable place counts as taken). */
function newFile(place: string): boolean {
  try {
    return !present(place);
  } catch {
    return false;
  }
}

/** A file in its run's artifacts folder, beside its own copy (ARCADIA_ARTIFACTS_DIR, "../artifacts/…"). */
function artifactsPlace(file: string, where: Where): boolean {
  if (!where.root || /[*?[\]$`~]/.test(file) || where.cwds.some((cwd) => cwd !== "")) return false;
  const artifacts = path.join(path.dirname(where.root), "artifacts");
  const resolved = path.resolve(where.root, file);
  if (!resolved.startsWith(`${artifacts}${path.sep}`)) return false;
  const real = realNearest(resolved);
  const realArtifacts = realNearest(artifacts);
  return real !== null && realArtifacts !== null && real.startsWith(`${realArtifacts}${path.sep}`);
}

/** One file or empty folder of its own: inside its own copy, not Git's own files, the rules or what builds it. */
function tidyTarget(target: string, where: Where): boolean {
  if (!ownPath(target, where) || target.endsWith("/")) return false;
  const places = routinePlaces(target, where);
  return places !== null && places.every((place) => place !== "" && !secretFile(place) && !rulesFile(place) && !buildFile(place) && !/(^|\/)\.git(\/|$)/i.test(place) && singleEntry(path.join(where.root!, place)));
}

/** A file, a link or an empty folder (or nothing yet): moving or copying it can't carry rules, keys or build files along unseen. */
function singleEntry(place: string): boolean {
  try {
    const stat = fs.lstatSync(place);
    return !stat.isDirectory() || fs.readdirSync(place).length === 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR";
  }
}

/** Files that hold passwords or keys. */
function secretFile(file: string): boolean {
  // Lower case: macOS file names ignore case, so ".ENV" opens ".env".
  const normal = file.replace(/\\/g, "/").toLowerCase();
  const base = path.posix.basename(normal);
  return /^\.env/.test(base) && base !== ".env.example"
    || /^\.dev\.vars/.test(base)
    || /(^|\/)\.(ssh|aws|gnupg|docker|kube)(\/|$)/.test(normal)
    || /\.(pem|key|p12|p8|keystore|mobileprovision)$/.test(base)
    || /(^|\/)\.config\/(gh|hub|gcloud)(\/|$)/.test(normal)
    || /^(id_rsa|id_ecdsa|id_ed25519|credentials|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|hosts\.yml)/.test(base);
}
