/**
 * Velocity in words and shapes (docs/design/velocity/README.md): the summary
 * sentence, the tiles' phrases, the day names and the chart's bars, from a
 * VelocityView. Pure, so the view and its tests share one source of truth.
 *
 * Points come from T-shirt sizes (src/loop/velocity.ts SIZE_POINTS). When
 * nothing this week has a size (view.sized false) every number counts tasks
 * instead, and the sentence says so: every number on screen is real.
 */
import type { VelocityDay, VelocityView, VelocityWeek } from "../contract/operator.ts";

export const SIZE_KEY = "Sizes: XS 1 · S 2 · M 3 · L 5 · XL 8";

export type Unit = "points" | "tasks";

export const unitOf = (view: VelocityView): Unit => (view.sized ? "points" : "tasks");

/** A day's planned and merged numbers in the view's unit. */
export function dayValues(day: VelocityDay, unit: Unit): { planned: number; merged: number } {
  return unit === "points" ? { planned: day.planned, merged: day.merged } : { planned: day.plannedTasks, merged: day.mergedTasks };
}

/** A week's planned and merged numbers in the view's unit. */
export function weekValues(week: VelocityWeek, unit: Unit): { planned: number; merged: number } {
  return unit === "points" ? { planned: week.planned, merged: week.merged } : { planned: week.plannedTasks, merged: week.mergedTasks };
}

const plural = (n: number, unit: Unit) => `${n} ${unit === "points" ? (n === 1 ? "point" : "points") : n === 1 ? "task" : "tasks"}`;

/** The short unit a tile prints after its number. */
export const unitShort = (unit: Unit) => (unit === "points" ? "pts" : "tasks");

/** Change as an arrow in ink, never a status colour: ↑7, ↓4 or =. */
export function arrow(now: number, was: number): string {
  return now > was ? `↑${now - was}` : now < was ? `↓${was - now}` : "=";
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(day: string): { weekday: string; date: number; month: string } {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return { weekday: WEEKDAY[at.getUTCDay()], date: d, month: MONTH[m - 1] };
}

/** Under a bar: "Mon", or "Today". */
export function dayShort(day: string, today: string): string {
  return day === today ? "Today" : parts(day).weekday.slice(0, 3);
}

/** In the table and the readout: "Monday 7 Dec", or "Today, Sunday 13 Dec". */
export function dayLong(day: string, today: string): string {
  const p = parts(day);
  const date = `${p.weekday} ${p.date} ${p.month}`;
  return day === today ? `Today, ${date}` : date;
}

/** A day button's name and the readout's words: "Saturday 12 Dec: planned 6, merged 8". */
export function dayReadout(day: VelocityDay, today: string, unit: Unit): string {
  const v = dayValues(day, unit);
  const suffix = unit === "tasks" ? (v.planned === 1 && v.merged === 1 ? " task" : " tasks") : "";
  return `${dayLong(day.day, today)}: planned ${v.planned}, merged ${v.merged}${suffix}`;
}

/**
 * A day button's name: its visible word first, then the readout ("Mon 7 Dec:
 * planned 11, merged 6"; "Today, Sunday 13 Dec: …"), so Voice Control's "tap
 * Mon" finds the button VoiceOver reads.
 */
export function dayButtonName(day: VelocityDay, today: string, unit: Unit): string {
  const readout = dayReadout(day, today, unit);
  return day.day === today ? readout : `${dayShort(day.day, today)}${readout.slice(parts(day.day).weekday.length)}`;
}

/** A tile's accessible name: "Merged: 21 points in the last 7 days, up 7 from 14". */
export function tilePhrase(kind: "Merged" | "Planned", now: number, was: number, unit: Unit): string {
  const change = now > was ? `up ${now - was} from ${was}` : now < was ? `down ${was - now} from ${was}` : `the same as the 7 days before`;
  return `${kind}: ${plural(now, unit)} in the last 7 days, ${change}`;
}

/**
 * The one sentence: what merged against the week before, what was planned,
 * and whether the queue grew. It is the chart's description and the voice answer.
 */
export function velocitySentence(view: VelocityView, who: string): string {
  const unit = unitOf(view);
  const now = weekValues(view.thisWeek, unit);
  const was = weekValues(view.lastWeek, unit);
  const versus = now.merged > was.merged ? `up from ${was.merged}` : now.merged < was.merged ? `down from ${was.merged}` : "the same as the 7 days before";
  const grew = now.planned - now.merged;
  const queue = grew > 0 ? `so the queue grew by ${grew}` : grew < 0 ? `so the queue shrank by ${-grew}` : "so the queue held steady";
  const lead = unit === "tasks" ? "No sizes yet, so this counts tasks. " : "";
  const n = view.unsizedTasks.length;
  const left = unit === "points" && n > 0 ? ` ${n} unsized ${n === 1 ? "task isn't" : "tasks aren't"} counted.` : "";
  return `${lead}${who} merged ${plural(now.merged, unit)} in the last 7 days, ${versus}. It planned ${now.planned}, ${queue}.${left}`;
}

export interface Bar {
  kind: "merged" | "planned";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartShape {
  width: number;
  height: number;
  base: number;
  /** The top gridline's value and height. */
  ceiling: number;
  ceilingY: number;
  bars: Bar[];
}

/**
 * The 7-day chart: in each day's column a filled merged bar, then an outlined
 * planned bar beside it. A zero draws no bar. The scale's top is the largest
 * value rounded up to an even number, never below 2.
 */
export function chartShape(days: VelocityDay[], unit: Unit, width = 320, height = 132): ChartShape {
  const top = 8;
  const base = height - 12;
  const values = days.map((d) => dayValues(d, unit));
  const max = Math.max(1, ...values.map((v) => Math.max(v.planned, v.merged)));
  const ceiling = Math.ceil(max / 2) * 2;
  const col = width / Math.max(days.length, 1);
  const bw = 14;
  const y = (v: number) => base - (v / ceiling) * (base - top);
  const bars: Bar[] = [];
  values.forEach((v, i) => {
    const cx = i * col + col / 2;
    if (v.merged > 0) bars.push({ kind: "merged", x: cx - bw - 1, y: y(v.merged), width: bw, height: base - y(v.merged) });
    // The outline sits inside its box, so its stroke never pokes past the baseline.
    if (v.planned > 0) bars.push({ kind: "planned", x: cx + 1.75, y: y(v.planned) + 0.75, width: bw - 1.5, height: base - y(v.planned) - 0.75 });
  });
  return { width, height, base, ceiling, ceilingY: y(ceiling), bars };
}

/** A Project row's mini merged bars: heights out of 18, a hairline for a day with none. */
export function miniBars(days: VelocityDay[], unit: Unit): number[] {
  const merged = days.map((d) => dayValues(d, unit).merged);
  const max = Math.max(1, ...merged);
  return merged.map((m) => (m / max) * 18);
}
