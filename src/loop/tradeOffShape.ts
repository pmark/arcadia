/**
 * The shape of money trade-offs (F11) shared by the host and the browser: the
 * four factors, a change and its checks, and the view. No file or network
 * access; the host store is tradeOffs.ts.
 */
export const TRADE_OFF_FACTORS = [
  { id: "income-at-risk", label: "Income at risk" },
  { id: "time-to-market", label: "Time to market" },
  { id: "ongoing-cost", label: "Ongoing cost" },
  { id: "future-value", label: "Future value" }
] as const;
export type TradeOffFactor = (typeof TRADE_OFF_FACTORS)[number]["id"];
const FACTOR_IDS: readonly string[] = TRADE_OFF_FACTORS.map(({ id }) => id);
export const TRADE_OFF_TEXT_MAX = 200;

/** One figure, exactly as the operator typed it. */
export interface TradeOffFigure {
  work: string;
  factor: TradeOffFactor;
  figure: string;
  source: string;
  /** The date the figure is about (YYYY-MM-DD), as the operator gave it. */
  asOf: string;
  uncertainty: string;
  enteredAt: string;
}

export type TradeOffChange =
  | { kind: "on" }
  | { kind: "off" }
  | { kind: "forget" }
  | { kind: "compare"; a: string; b: string }
  | { kind: "figure"; work: string; factor: TradeOffFactor; figure: string; source: string; asOf: string; uncertainty: string }
  | { kind: "clear"; work: string; factor: TradeOffFactor };

export interface TradeOffWork { id: string; kind: "plan" | "task"; title: string }

export interface TradeOffColumn extends TradeOffWork {
  /** The work is no longer in the Project record; its figures are kept but it can't be compared. */
  missing?: true;
  rows: { factor: TradeOffFactor; label: string; value: Omit<TradeOffFigure, "work" | "factor"> | null }[];
  /** Open customer outages whose reference is in this work's task title (productRecovery.ts). Records only. */
  outages: { id: string; since: string; channel: string | null }[];
}

export type TradeOffView =
  | { project: string; title: string; on: false; changedAt: string | null; kept: number }
  | { project: string; title: string; on: true; changedAt: string; choices: TradeOffWork[]; compare: [TradeOffColumn, TradeOffColumn] | null; unknown: number };

export class TradeOffRefusal extends Error {
  constructor(readonly code: "off" | "invalid" | "unknown-work" | "unknown-project", message: string) {
    super(message);
  }
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new TradeOffRefusal("invalid", `Type the ${name}. Leave the figure out to keep it unknown.`);
  if (value.length > TRADE_OFF_TEXT_MAX) throw new TradeOffRefusal("invalid", `Keep the ${name} under ${TRADE_OFF_TEXT_MAX} characters.`);
  return value.trim();
}

function day(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new TradeOffRefusal("invalid", "Give the figure's date as a calendar date.");
  }
  return value;
}

/** Checks a change's shape. Works are checked against the Project record when it is applied. */
export function checkTradeOffChange(body: unknown): TradeOffChange {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  switch (b.kind) {
    case "on": case "off": case "forget": return { kind: b.kind };
    case "compare": {
      if (typeof b.a !== "string" || typeof b.b !== "string" || !b.a || !b.b) throw new TradeOffRefusal("invalid", "Choose two pieces of work.");
      if (b.a === b.b) throw new TradeOffRefusal("invalid", "Choose two different pieces of work.");
      return { kind: "compare", a: b.a, b: b.b };
    }
    case "figure": case "clear": {
      if (typeof b.work !== "string" || !b.work) throw new TradeOffRefusal("invalid", "Choose the piece of work.");
      if (typeof b.factor !== "string" || !FACTOR_IDS.includes(b.factor)) throw new TradeOffRefusal("invalid", "Choose income at risk, time to market, ongoing cost or future value.");
      const factor = b.factor as TradeOffFactor;
      if (b.kind === "clear") return { kind: "clear", work: b.work, factor };
      return { kind: "figure", work: b.work, factor, figure: text(b.figure, "figure"), source: text(b.source, "source"),
        asOf: day(b.asOf), uncertainty: text(b.uncertainty, "uncertainty") };
    }
    default: throw new TradeOffRefusal("invalid", "Turn trade-offs on or off, choose two pieces of work, or enter a figure.");
  }
}
