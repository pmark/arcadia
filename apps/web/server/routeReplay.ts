/**
 * Replays the room's last messages through the thread router (server/threadRoute.ts)
 * and scores it against the thread each message lives in now.
 *
 *   node --import tsx server/routeReplay.ts <loop state dir> [--model haiku] [--last 300] [--json out.json]
 *
 * It reads a copy of the loop's records (made in a temporary folder), never
 * the live files. Each operator message sent with no thread named is routed
 * as it would have been when sent: only the messages, thread marks and
 * corrections from before it are seen. Right: filed in the thread it lives in
 * now. Wrong-but-sure: filed sure, somewhere else. The bar is 85% right and
 * under 5% wrong-but-sure; below it the room ships ask mode (DEFAULT_ROUTE_MODE).
 * Without --model only plain reading runs (the echo host).
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/index.ts";
import { createLoopSource } from "../server/loopSource.ts";
import { threadsFile } from "../server/threads.ts";
import { createAgentSdkThreadClassifier } from "../server/agentSdkRuntime.ts";
import { createThreadRouter, type RouteContext, type ThreadClassifier } from "../server/threadRoute.ts";
import { GENERAL_KEY, foldMarks, isThreadEvent, listThreads, threadKey, type ThreadEvent } from "../src/contract/threads.ts";
import type { ConversationMessage, OperatorSource } from "../src/contract/operator.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const live = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--"));
if (!live || !existsSync(live)) throw new Error("Usage: routeReplay.ts <loop state dir> [--model haiku] [--last 300] [--json out.json]");
const last = Number(flag("--last") ?? 300);
const model = flag("--model");

// A copy, so nothing the loop reads or writes is touched.
const dir = mkdtempSync(join(tmpdir(), "route-replay-"));
for (const name of ["projects", "cards.json", "board.json", "config.json", "conversations", "operators", "watch.json", "pr-flow.json"]) {
  if (existsSync(join(live, name))) cpSync(join(live, name), join(dir, name), { recursive: true });
}
const ledger = threadsFile(join(dir, "operators"));
const source = createLoopSource(new LoopApi(dir), { conversationsDir: join(dir, "conversations"), threadsFile: ledger });
const events: ThreadEvent[] = existsSync(ledger)
  ? readFileSync(ledger, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((l) => {
        try {
          const e = JSON.parse(l) as unknown;
          return isThreadEvent(e) ? [e] : [];
        } catch {
          return [];
        }
      })
  : [];
const classify: ThreadClassifier | undefined = model ? createAgentSdkThreadClassifier({ model }) : undefined;

const portfolio = await source.portfolio();
const board = await source.board().catch(() => null);
const all: { slug: string; m: ConversationMessage; before: ConversationMessage[] }[] = [];
const per = new Map<string, { tasks: Awaited<ReturnType<typeof source.project>>["tasks"]; cards: Awaited<ReturnType<typeof source.cards>> }>();
for (const p of portfolio.projects) {
  const messages = await source.conversation(p.slug);
  per.set(p.slug, { tasks: (await source.project(p.slug)).tasks, cards: await source.cards({ project: p.slug }) });
  messages.forEach((m, i) => all.push({ slug: p.slug, m, before: messages.slice(0, i) }));
}
const window = all.sort((a, b) => a.m.at.localeCompare(b.m.at)).slice(-last);

interface Row {
  slug: string;
  id: string;
  at: string;
  words: string;
  truth: string;
  filed: string;
  sure: boolean;
  by: string;
  right: boolean;
}
const rows: Row[] = [];
/** Classifier calls that came back with nothing (a refused network, a timeout): the replay says so rather than scoring a guess. */
let modelFailures = 0;
for (const { slug, m, before } of window) {
  if (m.from.kind !== "operator") continue;
  // Asked about an item (a card, a step, a thread's own composer): named, so never routed.
  if (m.parts.some((p) => p.kind === "about") || (m.about && m.about.kind !== "topic" && !m.route && !startedFromRoom(m, before))) continue;
  const words = m.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join(" ").trim();
  if (!words) continue;
  const t = Date.parse(m.at);
  const { tasks, cards } = per.get(slug)!;
  const sliceEvents = events.filter((e) => e.at < m.at);
  const marks = foldMarks(sliceEvents, slug);
  const threads = listThreads({ messages: before, tasks: tasks.filter((x) => !x.createdAt || x.createdAt < m.at), cards: cards.filter((c) => !c.createdAt || c.createdAt < m.at), steps: board?.steps, marks }, { limit: 100 }).threads;
  const ctx: RouteContext = { now: t, messages: before, threads, tasks: tasks.filter((x) => !x.createdAt || x.createdAt < m.at), steps: (board?.steps ?? []).filter((s) => s.project === slug) };
  const truth = m.thread?.key ?? GENERAL_KEY;
  // The router itself, over what was there when the message was sent.
  const moves = sliceEvents.flatMap((e) => (e.kind === "move" && e.project === slug ? [{ at: e.at, messageId: e.messageId, to: e.to }] : []));
  const then = {
    conversation: async () => ctx.messages,
    threads: async () => ({ threads, next: null, total: threads.length }),
    project: async () => ({ tasks: ctx.tasks }),
    board: async () => ({ steps: ctx.steps }),
    threadCorrections: async (_: string, limit = 10) => moves.slice(-limit)
  } as unknown as OperatorSource;
  let calls = 0;
  const counted: ThreadClassifier | undefined = classify && (async (input) => {
    calls += 1;
    const guess = await classify(input);
    if (!guess) modelFailures += 1;
    return guess;
  });
  const routed = await createThreadRouter({ source: then, classify: counted, mode: "auto", now: () => new Date(t) }).route(slug, words);
  const filed = routed.newTopic ? "new" : threadKey(routed.about);
  const sure = routed.route.sure;
  const by = routed.route.by + (calls && routed.route.by === "none" ? " (model gave no answer)" : "");
  // A new topic is right when the message lives in a topic of its own now.
  const right = filed === truth || (filed === "new" && truth.startsWith("topic:") && truth !== GENERAL_KEY);
  rows.push({ slug, id: m.id, at: m.at, words: words.slice(0, 80), truth, filed, sure, by, right });
}

/** The room's words that started a task: #3510 moved them into it, so they were sent with no thread named. */
function startedFromRoom(m: ConversationMessage, before: ConversationMessage[]): boolean {
  return m.about?.kind === "task" && !before.some((x) => x.about?.kind === "task" && x.about.id === (m.about as { id: string }).id);
}

const n = rows.length;
const right = rows.filter((r) => r.right).length;
const wrongSure = rows.filter((r) => !r.right && r.sure).length;
const score = {
  at: new Date().toISOString(),
  window: window.length,
  scored: n,
  model: model ?? null,
  modelFailures,
  right,
  rightPct: n ? Math.round((1000 * right) / n) / 10 : 0,
  wrongButSure: wrongSure,
  wrongButSurePct: n ? Math.round((1000 * wrongSure) / n) / 10 : 0,
  passes: n > 0 && right / n >= 0.85 && wrongSure / n < 0.05,
  byWay: Object.fromEntries([...new Set(rows.map((r) => r.by))].map((b) => [b, rows.filter((r) => r.by === b).length]))
};
console.log(JSON.stringify(score, null, 2));
for (const r of rows.filter((x) => !x.right)) console.log(`miss ${r.sure ? "SURE " : ""}${r.slug} ${r.at} "${r.words}" filed ${r.filed}, lives in ${r.truth}`);
const out = flag("--json");
if (out) writeFileSync(out, JSON.stringify({ score, rows: rows.map(({ words: _w, ...r }) => r) }, null, 2));
