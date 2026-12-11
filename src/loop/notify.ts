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
import type { LoopDiscordConfig } from "./store.js";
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
  return { message: `${batch.headline}${where}.`, link, kind: needsYou ? "attention" : "fyi" };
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
