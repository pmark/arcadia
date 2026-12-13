/**
 * The loop's Discord digest. One short line and one link per digest, never the
 * decision itself: the operator answers in the app. Delivery reuses the
 * operator-ping outbox that the Discord bot already drains, which brings its
 * dedup window and hourly cap.
 *
 * Off by default: it sends only when config.json has "discord": {"enabled": true}.
 */
import { withDatabase } from "../db/connection.js";
import { ensureOperatorPingTable, queueOperatorPing } from "../ping/operatorPing.js";
import { anyPushOn, guardedBackends, pushBackendsReporting, sendToAll, type PushBackend, type PushMessage } from "./push.js";
import type { LoopConfig, LoopDiscordConfig } from "./store.js";
import type { CardBatch, DecisionCard } from "./types.js";

export interface DigestPing {
  message: string;
  link: string | null;
  kind: "attention" | "fyi";
}

/**
 * The digest line and its one link. With an app URL, the link opens the
 * single task, the single project, or the portfolio. Without one, it opens
 * the first card's own link, such as a pull request.
 */
export function digestPing(batch: CardBatch, cards: readonly DecisionCard[], appUrl?: string | null): DigestPing {
  const projects = [...new Set(cards.map((card) => card.project))];
  const tasks = [...new Set(cards.map((card) => card.taskId).filter((id): id is string => id !== null))];
  const needsYou = cards.some((card) => card.kind !== "done" && card.answer === null);
  const where = projects.length === 1 ? ` in ${projects[0]}` : projects.length > 1 ? ` across ${projects.length} projects` : "";
  let link: string | null;
  const base = appUrl?.trim().replace(/\/+$/, "");
  if (base) {
    if (projects.length === 1 && tasks.length === 1) link = `${base}/#/p/${encodeURIComponent(projects[0])}/task/${encodeURIComponent(tasks[0])}`;
    else if (projects.length === 1) link = `${base}/#/p/${encodeURIComponent(projects[0])}`;
    else link = `${base}/#/`;
  } else {
    link = cards.flatMap((card) => card.links).find((url) => /^https?:\/\//.test(url)) ?? null;
  }
  // One ask with everyday words (Zen Mode): the ping says that sentence, the same words as the card.
  const asking = cards.filter((card) => card.kind !== "done" && card.answer === null);
  const plain = asking.length === 1 && cards.length === 1 && asking[0].kind === "needs-you" && asking[0].plain?.request ? asking[0].plain.sentence.replace(/[.?!]*$/, ".") : null;
  // Name the question, so two decisions close together are two different pings
  // (the outbox and push guard drop an identical line inside their windows).
  const question = asking.find((card) => card.kind === "needs-you");
  const named = question
    ? asking.length === 1 && cards.length === 1
      ? `Arcadia needs you${where}: ${clip(question.title)}`
      : `${batch.headline}${where}. First: ${clip(question.title)}`
    : null;
  return { message: plain ?? named ?? `${batch.headline}${where}.`, link, kind: needsYou ? "attention" : "fyi" };
}

/** One line, at most 140 characters. */
function clip(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line;
}

export function discordDigestNotifier(workspace: string, config: LoopDiscordConfig, appUrl?: string | null) {
  return (batch: CardBatch, cards: DecisionCard[]): void => {
    if (!config.enabled) return;
    const ping = digestPing(batch, cards, appUrl);
    withDatabase(workspace, (db) => {
      ensureOperatorPingTable(db);
      queueOperatorPing(db, { message: ping.message, kind: ping.kind, link: ping.link, channel: config.channel ?? null, agent: "arcadia-loop" });
    });
  };
}

/**
 * The PR flow's escalation pings: one short line and one link (the app's merge
 * sheet), through the same outbox as the digest, so the bot's dedup window
 * and hourly cap apply. Throws when the outbox refuses, so the sweep can say so.
 */
export function prFlowPinger(workspace: string, channel: string | null) {
  return (ping: { message: string; link: string | null; kind: "attention" }): void => {
    withDatabase(workspace, (db) => {
      ensureOperatorPingTable(db);
      queueOperatorPing(db, { message: ping.message, kind: ping.kind, link: ping.link, channel, agent: "arcadia-pr-flow" });
    });
  };
}

/** Discord as one backend: queues into the bot's outbox in the workspace database. */
export function discordBackend(workspace: string, channel: string | null, agent: string): PushBackend {
  return {
    name: "discord",
    send(message: PushMessage) {
      const queued = withDatabase(workspace, (db) => {
        ensureOperatorPingTable(db);
        return queueOperatorPing(db, { message: message.message, kind: message.kind, link: message.link, channel, agent });
      });
      return Promise.resolve(queued.deduplicated ? ("duplicate" as const) : undefined);
    }
  };
}

export interface LoopNotifierOptions {
  /** The loop's state folder, for the push duplicate window and hourly cap. */
  stateDir: string;
  /** The Arcadia workspace whose outbox Discord drains; null leaves Discord out. */
  workspace: string | null;
  fetchImpl?: typeof fetch;
  /** Hears about a push backend that is on but misconfigured (default: stderr). It is left out; the rest still send. */
  report?: (problem: string) => void;
  /** Hears one line per digest sent: the message and where it went (default: nowhere). */
  log?: (line: string) => void;
}

/**
 * Every backend the config switches on for the digest: Discord (when on and a
 * workspace resolved), ntfy, Pushover. Empty when all are off.
 */
export function digestBackends(config: LoopConfig, options: LoopNotifierOptions): PushBackend[] {
  const backends: PushBackend[] = [];
  if (config.discord.enabled && options.workspace) backends.push(discordBackend(options.workspace, config.discord.channel ?? null, "arcadia-loop"));
  const report = options.report ?? ((problem: string) => process.stderr.write(`Notification backend left out: ${problem}\n`));
  backends.push(...guardedBackends(pushBackendsReporting(config.push, report, options.fetchImpl), options.stateDir));
  return backends;
}

/** Whether a digest would go anywhere: the Discord digest or any push backend is on. */
export function anyDigestOn(config: LoopConfig): boolean {
  return config.discord.enabled || anyPushOn(config.push);
}

/** The digest notifier for ticks and the app's worker watch, or undefined when nothing is switched on. */
export function loopDigestNotifier(config: LoopConfig, options: LoopNotifierOptions): ((batch: CardBatch, cards: DecisionCard[]) => Promise<void>) | undefined {
  const backends = digestBackends(config, options);
  if (!backends.length) return undefined;
  return async (batch, cards) => {
    const ping = digestPing(batch, cards, config.appUrl);
    const what = `Digest ${batch.id} (${batch.cardIds.length} card${batch.cardIds.length === 1 ? "" : "s"}): "${ping.message}"`;
    try {
      const sent = await sendToAll(backends, ping);
      options.log?.(`${what} sent through ${sent.join(", ") || "nothing"}`);
    } catch (error) {
      // A partly sent digest is still logged, naming what went and what didn't.
      options.log?.(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };
}
