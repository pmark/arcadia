import type { OperatorSource } from "../contract/operator.ts";
import { planRequest } from "../views/zen.ts";
import { coordinatorStatus, streamTurn } from "./coordinator.ts";

/**
 * "Yes, plan it" (Zen design §5.3): the operator's words go to the project's
 * planner as a request for a draft plan, the same message the room sends.
 * With a live coordinator the turn starts and runs on by itself; Zen doesn't
 * wait for the draft, which comes back as a "Start it?" ask. Without one the
 * message waits in the conversation. Drafting starts nothing.
 *
 * Resolves "planning" once the planner has the words, "waiting" when no
 * planner is live; rejects when the words couldn't be sent.
 */
export async function askForPlan(source: OperatorSource, overHttp: boolean, slug: string, words: string, live?: () => Promise<boolean>): Promise<"planning" | "waiting"> {
  const text = planRequest(words);
  const isLive = live ? await live() : overHttp ? (await coordinatorStatus()).live : false;
  if (!isLive) {
    await source.say(slug, text);
    return "waiting";
  }
  const turn = streamTurn(slug, { text });
  // The first event says the words were taken (or why not); the planner's work goes on without Zen watching.
  const first = await turn.next();
  if (!first.done && first.value.kind === "error") throw new Error(first.value.message);
  void (async () => {
    try {
      for await (const _event of turn) {
        /* the draft arrives as an ask */
      }
    } catch {
      /* a failed turn leaves its own note in the conversation */
    }
  })();
  return "planning";
}
