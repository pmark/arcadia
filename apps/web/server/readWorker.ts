// The thread side of readThread.ts. It leaves the board alone: a change that came due is reported back, and the app makes it.
import { parentPort } from "node:worker_threads";
import { LoopApi } from "../../../src/loop/api.ts";
import { OperatorError, type DecisionCard, type OperatorSource } from "../src/contract/operator.ts";
import { withAskCards } from "./agentAsks.ts";
import { createLoopSource, type LoopApiLike } from "./loopSource.ts";
import { answerRead, isSourceRead, type ReadAnswer, type ReadAsk, type SourceRead } from "./readThread.ts";

/** Records that can't be read are never due: the read then reports them as unread, as it does in place. */
function refreshIsDue(api: LoopApi): boolean {
  try {
    return api.refreshIsDue();
  } catch {
    return false;
  }
}

// One source for the thread's life, so what it remembers between reads (each Project's size, say) stays; the api under it is each read's own.
let current: LoopApiLike;
let source: OperatorSource | null = null;
function readSource(api: LoopApi, read: SourceRead, asks: DecisionCard[]): Promise<unknown> {
  current = withAskCards(api, {
    cards: () => asks,
    matching: (query) => query?.open === false ? [] : asks.filter((card) => !query?.project || card.project === query.project)
  });
  source ??= createLoopSource(new Proxy({} as LoopApiLike, { get: (_, key) => Reflect.get(current, key) }), {
    // Neither read opens a conversation.
    conversationsDir: "",
    sessions: read.sessions
  });
  return read.kind === "portfolio" ? source.portfolio() : source.weather();
}

async function answerAsk({ context, read, refreshed, asks }: ReadAsk): Promise<void> {
  const answer = (value: ReadAnswer) => parentPort!.postMessage(value);
  try {
    const api = new LoopApi(context.stateDir, context.env, () => context.now);
    api.adoptWaits(context.waits);
    if (isSourceRead(read)) return answer({ value: await readSource(api, read, asks) });
    const onBoard = read.kind === "priority" || read.kind === "board";
    answer(onBoard && !refreshed && refreshIsDue(api) ? { refreshDue: true } : { value: answerRead(api, read) });
  } catch (error) {
    // Rebuilt from its message: some system errors can't be copied between threads.
    answer({ error: error instanceof Error ? error.message : String(error), ...(error instanceof OperatorError ? { code: error.code } : {}) });
  }
}

// The app sends one at a time and waits for its answer.
parentPort!.on("message", (ask: ReadAsk) => void answerAsk(ask));
