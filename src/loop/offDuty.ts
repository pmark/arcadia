import { WATCH_GAP_MINUTES, type CardsFile, type LoopStore } from "./store.js";
import type { CoverageGap } from "./focusFirewall.js";
import type { DecisionCard } from "./types.js";

export const OFF_DUTY_EXCEPTIONS = ["product-outage", "fix-it"] as const;
export type OffDutyException = typeof OFF_DUTY_EXCEPTIONS[number];
export type OffDutyChange = { returnAt: string; exceptions: OffDutyException[] } | { seen: string } | { returnNow: string };
export interface OffDutyRecord {
  since: string;
  returnAt: string;
  exceptions: OffDutyException[];
  lastWatch: string | null;
  gaps: CoverageGap[];
  attempted: { id: string; accepted: boolean }[];
}

interface Item { id: string; title: string; project: string; detail?: string }
/** Whether an exception could reach the operator now: read from the host's records on every read, never promised. */
export interface OffDutyCoverage {
  /** The worker watch ran within its gap limit. */
  watching: boolean;
  /** When it last ran, or null when that isn't recorded. */
  lastWatchAt: string | null;
  /** At least one notification channel is set up and a project may use it; null when the settings can't be read. */
  channel: boolean | null;
}

export function offDutyCoverage(lastWatchAt: string | null, channel: boolean | null, now: Date): OffDutyCoverage {
  const age = lastWatchAt ? now.getTime() - Date.parse(lastWatchAt) : NaN;
  return { watching: age >= 0 && age <= WATCH_GAP_MINUTES * 60_000, lastWatchAt, channel };
}

export interface OffDutyView {
  /** Absent from an older host, which can't say. */
  coverage?: OffDutyCoverage;
  period: Pick<OffDutyRecord, "since" | "returnAt" | "exceptions"> | null;
  needsYou: Item[];
  catchUp: { finished: Item[]; expired: Item[]; exceptions: Item[]; gaps: CoverageGap[] } | null;
}

export function activeOffDuty(file: CardsFile, now: Date): OffDutyRecord | undefined {
  return file.offDuty && now.toISOString() < file.offDuty.returnAt ? file.offDuty : undefined;
}

export function offDutyAllows(period: OffDutyRecord, card: DecisionCard, quiet: boolean): boolean {
  return card.answer === null && (card.kind === "fix-it" || (card.kind === "product-outage" && !quiet)) && period.exceptions.includes(card.kind);
}

function item(card: DecisionCard, detail?: string): Item {
  return { id: card.id, title: card.title, project: card.project, detail };
}

export function offDutyView(file: CardsFile, now: Date): OffDutyView {
  const record = file.offDuty;
  const needsYou = file.cards.filter((card) => !card.answer && (card.options.length || card.kind === "product-outage" || card.kind === "fix-it"))
    .map((card) => item(card, card.plain?.sentence ?? card.body));
  if (!record) return { period: null, needsYou, catchUp: null };
  const { since, returnAt, exceptions } = record;
  const period = { since, returnAt, exceptions };
  if (now.toISOString() < returnAt) return { period, needsYou, catchUp: null };
  const during = (at: string) => at >= since && at < returnAt;
  const gaps = [...record.gaps];
  const last = record.lastWatch ?? since;
  if (last < returnAt && (!record.lastWatch || Date.parse(returnAt) - Date.parse(last) > WATCH_GAP_MINUTES * 60_000)) {
    gaps.push({ from: last, to: returnAt });
  }
  return { period, needsYou, catchUp: {
    finished: file.cards.filter((card) => card.kind === "done" && during(card.createdAt)).map((card) => item(card, card.body)),
    expired: file.cards.filter((card) => card.answer?.expired && during(card.answer.answeredAt)).map((card) => item(card, card.answer?.note ?? undefined)),
    exceptions: record.attempted.flatMap(({ id, accepted }) => {
      const card = file.cards.find((entry) => entry.id === id);
      return card ? [item(card, accepted ? "Accepted by a notification channel." : "Arcadia could not confirm that a channel accepted the ping.")] : [];
    }),
    gaps
  } };
}

export function changeOffDuty(store: LoopStore, change: OffDutyChange, now: Date): OffDutyView {
  return store.updateCards((file) => {
    if ("seen" in change) {
      if (file.offDuty?.since === change.seen && !activeOffDuty(file, now)) delete file.offDuty;
    } else if ("returnNow" in change) {
      const active = activeOffDuty(file, now);
      if (active?.since === change.returnNow) active.returnAt = now.toISOString();
    } else {
      const end = Date.parse(change.returnAt);
      if (!Number.isFinite(end) || end <= now.getTime()) throw new Error("Choose a return time in the future.");
      if (change.exceptions.some((kind) => !OFF_DUTY_EXCEPTIONS.includes(kind))) throw new Error("Choose a listed exception.");
      // Off duty takes precedence over focus. Keep the protected step for the return.
      // Repeated or late presses can't replace another device's window or its unread catch-up.
      file.offDuty ??= { since: now.toISOString(), returnAt: new Date(end).toISOString(), exceptions: [...new Set(change.exceptions)],
        lastWatch: null, gaps: [], attempted: [] };
    }
    return offDutyView(file, now);
  });
}
