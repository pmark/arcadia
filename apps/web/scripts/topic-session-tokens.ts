/**
 * Input per reply, before and after each topic had its own coordinator
 * session, on the same ten invented exchanges over sample data (the fixture
 * Project "ppn" and its existing conversation). No model runs: a stand-in
 * runtime keeps each session's transcript and counts what the model would be
 * sent, the turn's prompt (turnPrompt) plus, on a resumed session, everything
 * already in it. Tokens are estimated as characters / 4. The system prompt and
 * tools are the same on both sides and left out.
 *
 *   pnpm exec tsx apps/web/scripts/topic-session-tokens.ts [base-revision]
 *
 * "Before" is apps/web/server/coordinator.ts at the base revision (default
 * HEAD), copied beside the current one for the run and removed after.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { About, ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { turnPrompt } from "../server/agentSdkRuntime.ts";
import type { CoordinatorTurnInput, createCoordinatorChat as Create, RuntimeEvent } from "../server/coordinator.ts";

const here = dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? "HEAD";

const topic = (id: string): About => ({ kind: "topic", id });
/** Ten invented exchanges over four topics, interleaved the way a day's messages are. */
export const EXCHANGES: { text: string; about: About }[] = [
  { text: "The reader photos on the intake page look blurry on my phone.", about: topic("reader-photos") },
  { text: "Invoice emails to two clinics bounced yesterday. Can you see why?", about: topic("invoice-emails") },
  { text: "For the photos, crop them square and keep the faces centred.", about: topic("reader-photos") },
  { text: "Idea for later: a weekly note to each clinic with their bookings.", about: topic("weekly-note") },
  { text: "The bounced invoices: were they the ones with the new domain?", about: topic("invoice-emails") },
  { text: "What does the intake form still need before it ships?", about: topic("intake-ship") },
  { text: "Photos again: the square crop cuts off tall people. Try 4:5.", about: topic("reader-photos") },
  { text: "For the weekly note, Monday morning is best.", about: topic("weekly-note") },
  { text: "Resend the March invoices once the domain is fixed.", about: topic("invoice-emails") },
  { text: "Is the intake form blocked on anything from me?", about: topic("intake-ship") }
];

const REPLY = "I read the thread and the records it points to. Here is where it stands, what I checked and the one thing still open. Nothing was changed; say the word and I'll start the work.";

function sink(): ServerResponse {
  const res = { statusCode: 0, writableEnded: false, writableFinished: false, setHeader() {}, flushHeaders() {}, write: () => true, end() { res.writableEnded = res.writableFinished = true; }, on: () => res, off: () => res };
  return res as unknown as ServerResponse;
}

/** Runs the exchanges through one coordinator build; `keep` false makes every turn a fresh session. */
async function measure(create: typeof Create, keep: boolean): Promise<number[]> {
  let append: (m: ConversationMessage) => void = () => {};
  const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
  const held = new Map<string, number>();
  const sent: number[] = [];
  let made = 0;
  const runtime = {
    async *turn(input: CoordinatorTurnInput): AsyncIterable<RuntimeEvent> {
      const prompt = turnPrompt(input);
      const session = input.resume ?? `s-${(made += 1)}`;
      const before = input.resume ? held.get(session) ?? 0 : 0;
      sent.push(before + prompt.length);
      held.set(session, before + prompt.length + REPLY.length);
      if (keep) yield { kind: "session", id: session };
      yield { kind: "delta", text: REPLY };
      yield { kind: "done", text: REPLY };
    }
  };
  const chat = create({ source, log: { append: (m) => append(m) }, runtime, stateDir: mkdtempSync(join(tmpdir(), "topic-tokens-")), now: () => new Date("2027-01-01T18:00:00Z") });
  for (const e of EXCHANGES) await chat.stream("ppn", { text: e.text, about: e.about }, {} as never, sink());
  return sent.map((chars) => Math.ceil(chars / 4));
}

async function main() {
  const copy = join(here, "../server/.coordinator-before.tmp.ts");
  writeFileSync(copy, execFileSync("git", ["show", `${base}:apps/web/server/coordinator.ts`], { encoding: "utf8" }));
  try {
    const before = (await import(pathToFileURL(copy).href)) as { createCoordinatorChat: typeof Create };
    const after = (await import("../server/coordinator.ts")) as { createCoordinatorChat: typeof Create };
    const rows = {
      beforeFresh: await measure(before.createCoordinatorChat, false),
      afterFresh: await measure(after.createCoordinatorChat, false),
      beforeKept: await measure(before.createCoordinatorChat, true),
      afterKept: await measure(after.createCoordinatorChat, true)
    };
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const lines = [
      `Base: ${execFileSync("git", ["rev-parse", "--short", base], { encoding: "utf8" }).trim()}. Estimated input tokens per reply (characters / 4), system prompt and tools left out.`,
      "",
      "| # | Topic | Fresh session, before | Fresh session, after | Kept session, before | Kept session, after |",
      "| --- | --- | ---: | ---: | ---: | ---: |",
      ...EXCHANGES.map((e, i) => `| ${i + 1} | ${e.about.kind === "topic" ? e.about.id : ""} | ${rows.beforeFresh[i]} | ${rows.afterFresh[i]} | ${rows.beforeKept[i]} | ${rows.afterKept[i]} |`),
      `| | **Total** | **${sum(rows.beforeFresh)}** | **${sum(rows.afterFresh)}** | **${sum(rows.beforeKept)}** | **${sum(rows.afterKept)}** |`
    ];
    console.log(lines.join("\n"));
  } finally {
    rmSync(copy, { force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
