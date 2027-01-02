/** Read-only route replay. The only output is aggregate counts, shares and SDK costs. */
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { LoopApi } from "../../../src/loop/index.ts";
import { createAgentSdkClassifier, createAgentSdkThreadClassifier } from "./agentSdkRuntime.ts";
import { stripBillingEnv } from "../../../src/spend/spendCheck.ts";
import { defaultSpendCheck } from "../../../src/loop/rails.ts";
import { createAskRouter, type RouteClassifier } from "./askRoute.ts";
import { createLoopSource } from "./loopSource.ts";
import { createThreadRouter, type ThreadClassifier } from "./threadRoute.ts";
import { ThreadStore, threadsFile } from "./threads.ts";
import { GENERAL_KEY, foldMarks, listThreads, threadKey, withThreads, type ThreadEvent } from "../src/contract/threads.ts";
import type { ConversationMessage, OperatorSource } from "../src/contract/operator.ts";

type Filing = "right" | "wrongButSure" | "asked";
type Classifier<T> = (onCost: (usd: number) => void) => T;
type ReplaySource = Pick<OperatorSource, "portfolio" | "board" | "project" | "conversation" | "cards">;

function measure<Input, Guess>(factory?: Classifier<(input: Input) => Promise<Guess | null>>) {
  const auto = { right: 0, wrongButSure: 0, asked: 0 };
  const ask = { ...auto };
  let costUsd = 0;
  let costReports = 0;
  let modelCalls = 0;
  let modelFailures = 0;
  const classify = factory?.((usd) => {
    if (Number.isFinite(usd) && usd >= 0) {
      costUsd += usd;
      costReports++;
    }
  });
  return {
    async guess(input: Input) {
      if (!classify) return null;
      modelCalls++;
      const result = await classify(input).catch(() => null);
      if (!result) modelFailures++;
      return result;
    },
    record(baseline: Filing, withFix: Filing) {
      auto[baseline]++;
      ask[withFix]++;
    },
    report() {
      const scored = auto.right + auto.wrongButSure + auto.asked;
      const pct = (n: number) => scored ? Math.round(1_000 * n / scored) / 10 : null;
      const scores = (counts: typeof auto) => ({ ...counts, rightPct: pct(counts.right), wrongButSurePct: pct(counts.wrongButSure), askedPct: pct(counts.asked) });
      return {
        scored, ...scores(auto), modelCalls, modelFailures, costReports, reportedCostUsd: costUsd,
        costPerMessageUsd: scored && costReports === modelCalls ? costUsd / scored : null,
        passes: scored > 0 && modelCalls > 0 && modelFailures === 0 && auto.right * 100 >= 85 * scored && auto.wrongButSure * 100 < 5 * scored,
        askModeTrial: scores(ask)
      };
    }
  };
}

const filing = (sure: boolean, right: boolean): Filing => sure ? (right ? "right" : "wrongButSure") : "asked";

export async function replayRoutes(opts: {
  source: ReplaySource;
  events: ThreadEvent[];
  last: number;
  model?: string;
  projectClassifier?: Classifier<RouteClassifier>;
  threadClassifier?: Classifier<ThreadClassifier>;
}) {
  const { source, events } = opts;
  const portfolio = await source.portfolio();
  const steps = (await source.board().catch(() => null))?.steps ?? [];
  const project = measure(opts.projectClassifier);
  const thread = measure(opts.threadClassifier);
  const messages = await Promise.all(portfolio.projects.map(async ({ slug }) => ({ slug, messages: await source.conversation(slug) })));
  const window = messages.flatMap(({ slug, messages }) => messages.flatMap((m, i) => {
    if (m.from.kind !== "operator" || m.parts.some((part) => part.kind === "about")) return [];
    if (m.about && m.about.kind !== "topic" && !m.route && !startedFromRoom(m, messages.slice(0, i))) return [];
    const text = m.parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join(" ").trim();
    return text ? [{ slug, m, messages, text }] : [];
  }))
    .sort((a, b) => a.m.at.localeCompare(b.m.at)).slice(-opts.last);
  const finalMarks = new Map(portfolio.projects.map(({ slug }) => [slug, foldMarks(events, slug)]));
  const threadData = new Map<string, { tasks: Awaited<ReturnType<ReplaySource["project"]>>["tasks"]; cards: Awaited<ReturnType<ReplaySource["cards"]>> }>();
  let manuallyMoved = 0;
  for (const { slug, m, messages, text } of window) {
    // Reuse each model answer to try the fallback once on the same messages at the same cost.
    let projectAnswer: ReturnType<RouteClassifier> | undefined;
    const projectOpts = {
      source: { portfolio: async () => portfolio, board: async () => ({ steps }) } as OperatorSource,
      held: () => null,
      classify: (input: Parameters<RouteClassifier>[0]) => projectAnswer ??= project.guess(input)
    };
    const projectInput = { text, pictures: [] };
    const predictedProject = await createAskRouter({ ...projectOpts, mode: "auto" }).route(projectInput);
    const askedProject = await createAskRouter({ ...projectOpts, mode: "ask" }).route(projectInput);
    const projectFiling = (r: typeof predictedProject) => r.kind === "ask" ? "asked" : filing(true, r.slug === slug);
    project.record(projectFiling(predictedProject), projectFiling(askedProject));

    // Include unchanged placements and expose how many labels have a manual correction.
    const final = finalMarks.get(slug);
    const moved = final?.moves.get(m.id);
    const truth = moved ?? m.thread?.key ?? (m.about ? threadKey(m.about) : GENERAL_KEY);
    if (moved) manuallyMoved++;
    if (!threadData.has(slug)) threadData.set(slug, { tasks: (await source.project(slug)).tasks, cards: await source.cards({ project: slug }) });
    const data = threadData.get(slug)!;
    const priorEvents = events.filter((event) => event.project === slug && event.at < m.at);
    const marks = foldMarks(priorEvents, slug);
    const projectSteps = steps.filter((step) => step.project === slug);
    const tasks = data.tasks.filter((task) => !task.createdAt || task.createdAt < m.at);
    const cards = data.cards.filter((card) => !card.createdAt || card.createdAt < m.at);
    const history = withThreads(messages.filter((x) => x.at < m.at), { marks, tasks, cards, steps: projectSteps });
    const page = listThreads({ messages: history, marks, tasks, cards, steps: projectSteps }, { limit: 100 });
    const moves = priorEvents.flatMap((e) => e.kind === "move" ? [{ at: e.at, messageId: e.messageId, to: e.to }] : []);
    const then = {
      conversation: async () => history,
      threads: async () => page,
      project: async () => ({ tasks }),
      board: async () => ({ steps: projectSteps }),
      threadCorrections: async (_slug: string, limit = 10) => moves.slice(-limit)
    } as unknown as OperatorSource;
    let threadAnswer: ReturnType<ThreadClassifier> | undefined;
    const threadOpts = {
      source: then,
      classify: (input: Parameters<ThreadClassifier>[0]) => threadAnswer ??= thread.guess(input),
      now: () => new Date(m.at)
    };
    const predictedThread = await createThreadRouter({ ...threadOpts, mode: "auto" }).route(slug, text);
    const askedThread = await createThreadRouter({ ...threadOpts, mode: "ask" }).route(slug, text);
    const threadFiling = (r: typeof predictedThread) => filing(r.route.sure, r.newTopic
      ? truth !== GENERAL_KEY && !marks.topics.has(truth) && final?.topics.get(truth)?.title.trim().toLowerCase() === r.newTopic.trim().toLowerCase()
      : threadKey(r.about) === truth);
    thread.record(threadFiling(predictedThread), threadFiling(askedThread));
  }
  const { askModeTrial: projectTrial, ...projects } = project.report();
  const { askModeTrial: threadTrial, ...threads } = thread.report();
  const passes = !!opts.model && projects.passes && threads.passes;
  return {
    date: new Date().toISOString().slice(0, 10), model: opts.model ?? null, window: window.length,
    projects, threads: { ...threads, manuallyMoved }, passes,
    ...(passes ? {} : { fixTrial: { change: "Confirm Project name matches and classifier guesses", projects: projectTrial, threads: threadTrial } })
  };
}

/** Room messages that started a task were assigned to it after sending. */
function startedFromRoom(m: ConversationMessage, before: ConversationMessage[]): boolean {
  const about = m.about;
  return about?.kind === "task" && !before.some((x) => x.about?.kind === "task" && x.about.id === about.id);
}

/** Starts the one line that says why nothing was sent. */
export const NOT_RUN = "Not run:";

const USAGE = "Usage: routeReplay.ts <loop state dir> [--model haiku] [--last 300] [--json out.json]";

/** The check below looks at an environment without billing names, and the model calls inherit this one, so they must match. */
export function leaveBillingOut(env: NodeJS.ProcessEnv): void {
  const kept = stripBillingEnv(env);
  for (const name of Object.keys(env)) if (!(name in kept)) delete env[name];
}

async function main(args: string[]) {
  const [live, ...flags] = args;
  const flag = (name: string) => flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
  const last = Number(flag("--last") ?? 300);
  const model = flag("--model");
  const out = flag("--json");
  if (!live || !existsSync(join(live, "projects")) || !Number.isInteger(last) || last < 1 || last > 300 ||
      flags.length % 2 || flags.some((arg, i) => i % 2 ? arg.startsWith("--") : !["--last", "--model", "--json"].includes(arg)) ||
      (model && !/^[a-zA-Z0-9._-]+$/.test(model))) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (out) {
    const fromState = relative(realpathSync(live), realpathSync(dirname(out)));
    if ((fromState !== ".." && !fromState.startsWith(`..${sep}`)) || existsSync(out)) {
      console.error("Choose a new report file outside the Loop state directory.");
      process.exitCode = 1;
      return;
    }
  }
  if (model) {
    leaveBillingOut(process.env);
    const spend = defaultSpendCheck("claude", model);
    if (!spend.ok) {
      console.error(`${NOT_RUN} ${spend.reason.replace("This loop worker", "The filing test").replace(/\s+/g, " ")}`);
      process.exitCode = 1;
      return;
    }
  }
  const dir = mkdtempSync(join(tmpdir(), "route-replay-"));
  // Stopped from outside (the app's time limit): `finally` doesn't run, so the copy is removed here.
  process.once("SIGTERM", () => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(143);
  });
  try {
    for (const name of ["projects", "cards.json", "board.json", "config.json", "conversations"]) {
      const path = join(live, name);
      if (existsSync(path)) cpSync(path, join(dir, name), { recursive: true });
    }
    const ledger = threadsFile(join(live, "operators"));
    const score = await replayRoutes({
      source: createLoopSource(new LoopApi(dir), { conversationsDir: join(dir, "conversations") }),
      events: new ThreadStore(ledger).read(), last, model,
      projectClassifier: model ? (onCost) => createAgentSdkClassifier({ model, onCost }) : undefined,
      threadClassifier: model ? (onCost) => createAgentSdkThreadClassifier({ model, onCost }) : undefined
    });
    const json = JSON.stringify(score, null, 2);
    if (out) writeFileSync(out, `${json}\n`, { flag: "wx", mode: 0o600 });
    console.log(json);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch {
    // Filesystem, SDK and fixture errors can carry private paths or content.
    console.error("Route replay could not complete. Check the state directory, model access and output path. Use --last with 1–300 messages.");
    process.exitCode = 1;
  }
}
