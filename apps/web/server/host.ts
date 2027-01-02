/**
 * What the Arcadia host mounts: the operator API plus the built app, as one
 * node:http handler. The host passes its own LoopApi; nothing here starts the
 * loop, changes its gate or touches the existing dashboard.
 *
 *   // LoopApi comes from the loop's src/loop/index.ts (#3399).
 *   const handler = operatorAppHandler({ source: createLoopSource(new LoopApi(stateDir), { conversationsDir }) });
 *   http.createServer(handler).listen(3031, "127.0.0.1");
 *
 * The live coordinator conversation is off unless ARCADIA_COORDINATOR_CHAT is
 * set ("agent-sdk" for the Claude Agent SDK, "echo" for a canned stream):
 *
 *   const source = createLoopSource(api, { conversationsDir });
 *   const coordinator = coordinatorFromEnv({ source, log: new ConversationStore(conversationsDir), stateDir });
 *   operatorAppHandler({ source, coordinator });
 */
import { execFile } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { OperatorSource } from "../src/contract/operator.ts";
import { SITE_PREVIEW_PREFIX } from "../src/contract/projectSite.ts";
import { createOperatorHandler, hostAllowed, type OperatorHandlerOptions } from "./handler.ts";
import { createCoordinatorChat, createEchoRuntime, type CoordinatorChat, type ConversationLog } from "./coordinator.ts";
import { createAgentSdkRuntime } from "./agentSdkRuntime.ts";
import { createCodexRuntime } from "./codexRuntime.ts";
import type { AgentRest, CoordinatorAgent } from "./coordinatorAgents.ts";
export { sessionFromEnv } from "./session.ts";
import { createCoordinatorActions, ghPullRequests, projectCheckout, projectOfRepo, projectRepos, type CoordinatorDrafts, type PullRequests } from "./coordinatorActions.ts";
import { preferencesPath } from "./preferences.ts";
import { LearnedStore, learnedPath, selfProject } from "./learned.ts";
import { cliReviewRunner, createReviewGate, describeReceipt, REVIEW_COMMENT_MARKER, REVIEW_STATUS_CONTEXT, type ReviewCommentPublisher, type ReviewGate, type ReviewRunner, type ReviewStatusPublisher } from "./reviewGate.ts";
import { join as joinPath } from "node:path";
import { createAgentSdkClassifier, createAgentSdkThreadClassifier } from "./agentSdkRuntime.ts";
import { createThreadRouter, routeModeFromEnv, type ThreadRouter } from "./threadRoute.ts";
import { createAskRouter, type AskRouter } from "./askRoute.ts";
import type { PictureStore } from "./pictures.ts";
import type { OutputLedger } from "./library.ts";
import type { ApprovalsRead } from "./approvalLines.ts";

/** Turns on the coordinator's operator verbs (merge, answer a card, launch a step, loop switch). Needs the chat on. */
export const COORDINATOR_ACTIONS_ENV = "ARCADIA_COORDINATOR_ACTIONS";

/** Rowan runs every Project conversation on the standard tier unless the host names a model (operator, 2026-12-11). */
export const COORDINATOR_DEFAULT_MODEL = "sonnet";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json"
};

export function operatorAppHandler(opts: { source: OperatorSource; distDir?: string } & OperatorHandlerOptions) {
  const dist = opts.distDir ?? fileURLToPath(new URL("../dist/", import.meta.url));
  const api = createOperatorHandler(opts.source, opts);
  return (req: IncomingMessage, res: ServerResponse): void => {
    void api(req, res, () => {
      void (async () => {
        // The Lab's experiment pages and their store (lab.ts), only for this server's own names.
        let pathname = "/";
        try {
          pathname = new URL(req.url ?? "/", "http://l").pathname;
        } catch {
          /* the app's page */
        }
        if (opts.sites && pathname.startsWith(SITE_PREVIEW_PREFIX)) {
          // A project's site preview (publishing/projectSite.ts), only for this server's own names.
          if (!hostAllowed(req, opts.allowedHosts)) {
            res.statusCode = 403;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            return void res.end("This host doesn't answer to that name.");
          }
          if (await opts.sites.serve(req, res, pathname)) return;
        }
        if (opts.lab && (pathname.startsWith("/lab/") || pathname === "/lab")) {
          if (!hostAllowed(req, opts.allowedHosts)) {
            // A Lab page under a name that isn't this server's (DNS rebinding) is refused, never the app's page.
            if (pathname.length > "/lab/".length) {
              res.statusCode = 403;
              res.setHeader("content-type", "text/plain; charset=utf-8");
              return void res.end("This host doesn't answer to that name.");
            }
          } else if (await opts.lab.serve(req, res, pathname)) return;
        }
        await serveStatic(dist, req, res);
      })().catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    });
  };
}

async function serveStatic(dist: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(new URL(req.url ?? "/", "http://l").pathname);
  } catch {
    decoded = "/";
  }
  const rel = normalize(decoded).replace(/^([/\\])+/, "");
  const file = rel === "" || rel.split(/[/\\]/).includes("..") ? "index.html" : rel;
  try {
    const body = await readFile(join(dist, file));
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    if (file.startsWith("assets/")) res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.end(body);
  } catch {
    try {
      res.setHeader("content-type", TYPES[".html"]);
      res.end(await readFile(join(dist, "index.html")));
    } catch {
      res.statusCode = 503;
      res.end("The operator app isn't built. Run: pnpm --filter arcadia-web build");
    }
  }
}

/**
 * The live coordinator, or undefined when the flag is off (the default).
 * ARCADIA_COORDINATOR_CHAT: "agent-sdk" or "echo". With "agent-sdk" Rowan can run on Claude Code (the
 * Agent SDK) and on Codex (codexRuntime.ts): `agentOrder` is the operator's Coding agents setting, the
 * chosen agent first, and the next one answers when it is out of usage, signed out or refused; without
 * it, Claude Code alone. ARCADIA_COORDINATOR_MODEL picks Claude's model, default sonnet (the standard
 * tier); Rowan's model and effort in Settings (rowanChoice, codexChoice) come first.
 * ARCADIA_COORDINATOR_ACTIONS=1 adds its operator verbs, each gated on the
 * operator's words and logged to <stateDir>/coordinator-actions.jsonl;
 * ARCADIA_COORDINATOR_REPOS (owner/name, comma-separated) adds repositories
 * the merge verb may touch beyond the registered Projects' own.
 * Merging always needs a passing independent review of the PR's head
 * (reviewGate.ts), receipts in <stateDir>/reviews.jsonl. The reviewer runs on
 * ARCADIA_REVIEW_MODEL, default sonnet (the standard tier). Each review is
 * also published as the head's GitHub commit status "arcadia/independent-review"
 * (ARCADIA_REVIEW_STATUS=0 turns that off), so branch protection can require it.
 */
export function coordinatorFromEnv(opts: { source: OperatorSource; log: ConversationLog; stateDir?: string; env?: NodeJS.ProcessEnv; pulls?: PullRequests; reviewRunner?: ReviewRunner; reviews?: ReviewGate; pictures?: PictureStore; learned?: LearnedStore; outputs?: OutputLedger; drafts?: CoordinatorDrafts; approvals?: () => ApprovalsRead; pluginLines?: (slug: string) => string[]; rowanChoice?: () => { model: string | null; effort: string | null }; codexChoice?: () => { model: string | null; effort: string | null }; agentOrder?: () => string[]; rest?: AgentRest }): CoordinatorChat | undefined {
  const env = opts.env ?? process.env;
  const mode = (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase();
  if (!mode || mode === "0" || mode === "off" || mode === "false") return undefined;
  const live = mode === "agent-sdk" || mode === "1" || mode === "on" || mode === "true";
  if (mode !== "echo" && !live) throw new Error(`ARCADIA_COORDINATOR_CHAT must be agent-sdk, echo or off, not "${mode}"`);
  const runtime = mode === "echo" ? createEchoRuntime() : undefined;
  // Session files keep their names: Claude's stay in coordinator-sessions.agent-sdk.json.
  const agents: CoordinatorAgent[] | undefined = live
    ? [
        { id: "claude", label: "Claude Code", runtime: createAgentSdkRuntime({ model: env.ARCADIA_COORDINATOR_MODEL || COORDINATOR_DEFAULT_MODEL, choice: opts.rowanChoice }), sessionName: "agent-sdk" },
        { id: "codex", label: "Codex", runtime: createCodexRuntime({ choice: opts.codexChoice, env }), sessionName: "codex" }
      ]
    : undefined;
  const learned = opts.learned ?? learnedFromEnv(opts.stateDir, env);
  const selfSlug = selfProject(env);
  const actions =
    env[COORDINATOR_ACTIONS_ENV] === "1" && opts.stateDir
      ? createCoordinatorActions({
          source: opts.source,
          log: opts.log,
          pulls: opts.pulls ?? ghPullRequests,
          reviews: opts.reviews ?? reviewGateFor({ ...opts, stateDir: opts.stateDir, env }),
          allowedRepos: projectRepos(opts.source, (env.ARCADIA_COORDINATOR_REPOS ?? "").split(",")),
          logFile: joinPath(opts.stateDir, "coordinator-actions.jsonl"),
          preferencesFile: preferencesPath(opts.stateDir),
          learned,
          selfSlug,
          drafts: opts.drafts,
          preparedSteps: env.ARCADIA_PREPARED_STEPS === "1"
        })
      : undefined;
  return createCoordinatorChat({ source: opts.source, log: opts.log, runtime, agents, order: live ? (opts.agentOrder ?? (() => ["claude"])) : undefined, rest: opts.rest, stateDir: opts.stateDir, runtimeName: mode === "echo" ? "echo" : "agent-sdk", actions, pictures: opts.pictures, learned, selfSlug, outputs: opts.outputs, approvals: opts.approvals, pluginLines: opts.pluginLines, router: threadRouterFromEnv({ source: opts.source, env, echo: mode === "echo" }) });
}

/**
 * Files room messages sent with no thread named (threadRoute.ts): plain
 * reading always; with the Agent SDK coordinator, a classifier on
 * ARCADIA_ROUTE_MODEL (default haiku). The replay gate also applies here.
 */
export function threadRouterFromEnv(opts: { source: OperatorSource; env: NodeJS.ProcessEnv; echo: boolean }): ThreadRouter | undefined {
  if (!opts.source.threads) return undefined;
  return createThreadRouter({ source: opts.source, classify: opts.echo ? undefined : createAgentSdkThreadClassifier({ model: routeModel(opts.env) }), mode: routeModeFromEnv(opts.env) });
}

/** The small model that files room messages: ARCADIA_ROUTE_MODEL, default haiku. */
export const routeModel = (env: NodeJS.ProcessEnv): string => env.ARCADIA_ROUTE_MODEL?.trim() || "haiku";

/** Turns off what Arcadia learns (the Learned store and its verbs) when set to 0. On by default. */
export const LEARNED_ENV = "ARCADIA_LEARNED";

/** The host's Learned store, in its web state folder beside the old preferences file it imports once; absent when off or stateless. */
export function learnedFromEnv(stateDir: string | undefined, env: NodeJS.ProcessEnv = process.env): LearnedStore | undefined {
  if (!stateDir || env[LEARNED_ENV] === "0") return undefined;
  return new LearnedStore(learnedPath(stateDir), { preferencesFile: preferencesPath(stateDir), selfSlug: selfProject(env) });
}

/**
 * Works out which Project a companion message is about when no item is in
 * view. Plain reading always; with the Agent SDK coordinator on, a no-tools
 * model turn that sees the pictures (ARCADIA_ROUTE_MODEL, default haiku) when
 * plain reading finds nothing. Undefined when the live coordinator is off.
 */
export function askRouterFromEnv(opts: { source: OperatorSource; pictures?: PictureStore; env?: NodeJS.ProcessEnv }): AskRouter | undefined {
  const env = opts.env ?? process.env;
  const mode = (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase();
  if (!mode || mode === "0" || mode === "off" || mode === "false") return undefined;
  const classify = !filingModel(env) ? undefined : createAgentSdkClassifier({ model: routeModel(env) });
  return createAskRouter({ source: opts.source, held: (id) => opts.pictures?.held(id) ?? null, classify, mode: routeModeFromEnv(env) });
}

/** The model that would file messages, or null when this host has no live coordinator to do it. */
export function filingModel(env: NodeJS.ProcessEnv): string | null {
  return ["", "0", "off", "false", "echo"].includes((env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase()) ? null : routeModel(env);
}

/**
 * The review gate the merge verb and the PR flow share: a fresh reviewer session per head, its result noted in the Project's conversation.
 * One per host process, so both see the same running reviews.
 */
export function reviewGateFor(opts: { source: OperatorSource; log: ConversationLog; stateDir: string; env: NodeJS.ProcessEnv; reviewRunner?: ReviewRunner }): ReviewGate {
  let seq = 0;
  return createReviewGate({
    file: joinPath(opts.stateDir, "reviews.jsonl"),
    runner: opts.reviewRunner ?? cliReviewRunner({ checkoutFor: projectCheckout(opts.source), model: opts.env.ARCADIA_REVIEW_MODEL || undefined, env: opts.env }),
    onStart: () => opts.source.visionReleaseReview?.(),
    // The setting of the Project that owns the PR's repository; the asking conversation's when none does.
    settingFor: async (request) => {
      const owner = (await projectOfRepo(opts.source)(request.repo)) ?? request.slug;
      return (await opts.source.project(owner)).settings.reviewSkill ?? "auto";
    },
    publish: opts.env.ARCADIA_REVIEW_STATUS === "0" ? undefined : ghReviewStatus,
    // One comment per pull request, edited as its review is queued, runs and ends (ARCADIA_REVIEW_COMMENTS=1).
    comment: opts.env.ARCADIA_REVIEW_COMMENTS === "1" ? ghReviewComment : undefined,
    onDone: (request, receipt) =>
      opts.log.append({
        id: `review-${Date.now().toString(36)}-${(seq += 1).toString(36)}`,
        project: request.slug,
        at: new Date().toISOString(),
        from: { kind: "system" },
        parts: [{ kind: "text", text: receipt.verdict === "pass" ? `${describeReceipt(receipt)} Say the word to merge it.` : describeReceipt(receipt) }]
      })
  });
}

/** The signed-in gh account, read once: only its own marked comment is ever edited. */
let ghLogin: Promise<string> | null = null;
/** Each pull request's comment id once known, and a chain that keeps its publications in order. */
const reviewCommentIds = new Map<string, number>();
const reviewCommentChains = new Map<string, Promise<unknown>>();

/**
 * Creates the pull request's review comment, or edits the one already there, through the host's gh.
 * Publications for one pull request run one at a time, so two heads can't both create one; the
 * comment is found by its marker and the signed-in account as author, never someone else's.
 */
export const ghReviewComment: ReviewCommentPublisher = (request, body) => {
  if (!/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/.test(request.repo) || !Number.isInteger(request.number) || request.number < 1) {
    return Promise.reject(new Error("not a pull request gh can address"));
  }
  const key = `${request.repo}#${request.number}`;
  const run = async (): Promise<string | null> => {
    ghLogin ??= ghText(["api", "user", "--jq", ".login"]).then((login) => login.trim());
    const login = await ghLogin.catch((error: unknown) => {
      ghLogin = null;
      throw error;
    });
    const find = async (): Promise<number | null> => {
      for (let page = 1; ; page += 1) {
        const batch = JSON.parse(await ghText(["api", `repos/${request.repo}/issues/${request.number}/comments?per_page=100&page=${page}`])) as { id: number; body?: string; user?: { login?: string } }[];
        const id = batch.find((c) => c.user?.login === login && (c.body ?? "").startsWith(REVIEW_COMMENT_MARKER))?.id ?? null;
        if (id !== null || batch.length < 100) return id;
      }
    };
    const publish = (id: number | null) =>
      id
        ? ghText(["api", "-X", "PATCH", `repos/${request.repo}/issues/comments/${id}`, "-f", `body=${body}`, "--jq", "[.id, .html_url] | @tsv"])
        : ghText(["api", "-X", "POST", `repos/${request.repo}/issues/${request.number}/comments`, "-f", `body=${body}`, "--jq", "[.id, .html_url] | @tsv"]);
    const cached = reviewCommentIds.get(key) ?? null;
    let out: string;
    try {
      out = await publish(cached ?? (await find()));
    } catch (error) {
      if (cached === null) throw error;
      // The remembered comment may be gone (deleted by someone): forget it and look again, creating one if need be.
      reviewCommentIds.delete(key);
      out = await publish(await find());
    }
    const [id, url] = out.trim().split("\t");
    if (Number.isInteger(Number(id)) && Number(id) > 0) reviewCommentIds.set(key, Number(id));
    return url || null;
  };
  const next = (reviewCommentChains.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
  reviewCommentChains.set(key, next);
  void next.finally(() => {
    if (reviewCommentChains.get(key) === next) reviewCommentChains.delete(key);
  }).catch(() => undefined);
  return next;
};

function ghText(args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("gh", args, { encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(new Error(`${stderr || error.message}`.trim().split("\n").at(-1))) : resolve(stdout)
    )
  );
}

/** Publishes a review's state as the head commit's status, through the host's signed-in gh. */
export const ghReviewStatus: ReviewStatusPublisher = (request, state, description, targetUrl) =>
  new Promise((resolve, reject) => {
    if (!/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/.test(request.repo) || !/^[0-9a-f]{7,64}$/i.test(request.headSha)) {
      reject(new Error("not a repository and commit gh can address"));
      return;
    }
    execFile(
      "gh",
      [
        "api",
        "-X",
        "POST",
        `repos/${request.repo}/statuses/${request.headSha}`,
        "-f",
        `state=${state}`,
        "-f",
        `context=${REVIEW_STATUS_CONTEXT}`,
        "-f",
        `description=${description}`,
        ...(targetUrl && /^https:\/\/github\.com\//.test(targetUrl) ? ["-f", `target_url=${targetUrl}`] : [])
      ],
      { encoding: "utf8", timeout: 30_000 },
      (error, _stdout, stderr) => (error ? reject(new Error(`${stderr || error.message}`.trim().split("\n").at(-1))) : resolve())
    );
  });
