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
import type { ReturnPing } from "./returns.js";
import type { LoopConfig, LoopDiscordConfig } from "./store.js";
import { pushAllows, type CardBatch, type DecisionCard, type RoomPush } from "./types.js";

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
  const outage = cards.find((card) => card.kind === "product-outage" && card.answer === null);
  const where = projects.length === 1 ? ` in ${projects[0]}` : projects.length > 1 ? ` across ${projects.length} projects` : "";
  let link: string | null;
  const base = appUrl?.trim().replace(/\/+$/, "");
  if (batch.focusAlert) {
    const alert = batch.focusAlert;
    const by = alert.dueAt ? `By ${alert.dueAt.replace("T", " ").slice(0, 16)} UTC` : "Now";
    return { message: `${clip(alert.title)} · ${by}. ${alert.why} Cost of waiting: ${clip(alert.waitingCost)}`,
      link: base ? `${base}/#/focus` : null, kind: "attention" };
  }
  if (base) {
    if (outage) link = `${base}/#/focus/card/${encodeURIComponent(outage.id)}`;
    else if (projects.length === 1 && tasks.length === 1) link = `${base}/#/p/${encodeURIComponent(projects[0])}/task/${encodeURIComponent(tasks[0])}`;
    else if (projects.length === 1) link = `${base}/#/p/${encodeURIComponent(projects[0])}`;
    else link = `${base}/#/`;
  } else {
    link = (outage?.links ?? cards.flatMap((card) => card.links)).find((url) => /^https?:\/\//.test(url)) ?? null;
  }
  if (outage) {
    const other = cards.length - 1;
    const extra = other ? ` Plus ${other} other ${other === 1 ? "card" : "cards"}.` : "";
    return { message: clip(`${outage.title}. ${outage.body}`, 140 - extra.length) + extra, link, kind: "attention" };
  }
  // One ask with everyday words (Zen Mode): the ping says that sentence, the same words as the card.
  const asking = cards.filter((card) => card.kind !== "done" && card.answer === null);
  const plain = asking.length === 1 && cards.length === 1 && asking[0].kind === "needs-you" && asking[0].plain?.request ? asking[0].plain.sentence.replace(/[.?!]*$/, ".") : null;
  // Name the question, so two decisions close together are two different pings
  // (the outbox and push guard drop an identical line inside their windows).
  const question = asking.find((card) => card.kind === "needs-you");
  // A broken setup outranks a question: while it is broken, no answer can start anything.
  const first = asking.find((card) => card.kind === "fix-it") ?? question;
  const named = first
    ? asking.length === 1 && cards.length === 1
      ? `Arcadia needs you${where}: ${clip(first.title)}`
      : `${batch.headline}${where}. First: ${clip(first.title)}`
    : null;
  return { message: plain ?? named ?? `${batch.headline}${where}.`, link, kind: needsYou ? "attention" : "fyi" };
}

/** One line, at most 140 characters. */
function clip(text: string, limit = 140): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line;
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
  /** A project's push choice (its Settings' Push channels row); absent or undefined follows the portfolio. */
  roomPush?: (slug: string) => RoomPush | undefined;
}

/**
 * Splits a digest by channel: each backend carries only the cards whose
 * project lets it ping there. A backend no card may use is left out.
 */
export function digestRoutes(backends: PushBackend[], cards: DecisionCard[], roomPush?: (slug: string) => RoomPush | undefined): { backend: PushBackend; cards: DecisionCard[] }[] {
  if (!roomPush) return backends.map((backend) => ({ backend, cards }));
  const choice = new Map<string, RoomPush | undefined>();
  const of = (slug: string) => {
    if (!choice.has(slug)) choice.set(slug, roomPush(slug));
    return choice.get(slug);
  };
  return backends.map((backend) => ({ backend, cards: cards.filter((card) => pushAllows(of(card.project), backend.name)) })).filter((route) => route.cards.length > 0);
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

/**
 * Sends each back-burner return's one ping (returns.ts) through the same
 * backends as the digest, honouring each project's push choice. Undefined
 * when nothing is switched on. Returns the pings that reached no backend
 * (the project's pings are off, or every send failed), to be tried again.
 */
export function loopReturnPinger(config: LoopConfig, options: LoopNotifierOptions): ((pings: ReturnPing[]) => Promise<ReturnPing[]>) | undefined {
  const backends = digestBackends(config, options);
  if (!backends.length) return undefined;
  return async (pings) => {
    const unsent: ReturnPing[] = [];
    for (const ping of pings) {
      const choice = options.roomPush?.(ping.project);
      const route = options.roomPush ? backends.filter((backend) => pushAllows(choice, backend.name)) : backends;
      if (!route.length) {
        options.log?.(`Return ping in ${ping.project}: its pings are off; nothing sent, kept for a later try`);
        unsent.push(ping);
        continue;
      }
      // Reaching one backend tells the operator; a ping is kept for another try only when none took it.
      const sent: string[] = [];
      for (const backend of route) {
        try {
          sent.push(...(await sendToAll([backend], { message: ping.message, link: ping.link, kind: ping.kind })));
        } catch (error) {
          options.log?.(`Return ping "${ping.message}": ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (sent.length) options.log?.(`Return ping "${ping.message}" sent through ${sent.join(", ")}`);
      else unsent.push(ping);
    }
    return unsent;
  };
}

/** The digest notifier for ticks and the app's worker watch, or undefined when nothing is switched on. */
export function loopDigestNotifier(config: LoopConfig, options: LoopNotifierOptions): ((batch: CardBatch, cards: DecisionCard[]) => Promise<boolean>) | undefined {
  const backends = digestBackends(config, options);
  if (!backends.length) return undefined;
  return async (batch, cards) => {
    const routes = digestRoutes(backends, cards, options.roomPush);
    if (!routes.length) {
      options.log?.(`Digest ${batch.id}: every card's project has its pings off; nothing sent`);
      return false;
    }
    // Backends that carry the same cards send one ping together; a project's own channel choice can split the digest.
    const groups = new Map<string, { cards: DecisionCard[]; backends: PushBackend[] }>();
    for (const route of routes) {
      const key = route.cards.map((card) => card.id).join("\n");
      const group = groups.get(key) ?? { cards: route.cards, backends: [] };
      group.backends.push(route.backend);
      groups.set(key, group);
    }
    const failures: unknown[] = [];
    let accepted = false;
    for (const group of groups.values()) {
      const ping = digestPing(batch, group.cards, config.appUrl);
      const what = `Digest ${batch.id} (${group.cards.length} card${group.cards.length === 1 ? "" : "s"}): "${ping.message}"`;
      try {
        const sent = await sendToAll(group.backends, ping);
        accepted ||= group.backends.some(({ name }) => sent.includes(name));
        options.log?.(`${what} sent through ${sent.join(", ") || "nothing"}`);
      } catch (error) {
        // A partly sent digest is still logged, naming what went and what didn't.
        options.log?.(`${what}: ${error instanceof Error ? error.message : String(error)}`);
        failures.push(error);
      }
    }
    if (failures.length) throw failures[0];
    return accepted;
  };
}
