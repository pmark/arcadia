/**
 * The instruction ticks a step sheet shows. Board refreshes carry the host's
 * ticks, but one that started before this sheet's latest save can land after
 * it and would bring back an older list. The host stamps every change to a
 * step's ticks (`checkedAt`, strictly increasing), so the sheet keeps its own
 * save only against reads older than it, and takes every read at least as new:
 * another device's tick or untick shows here while the sheet stays open
 * (Zen launchpad plan, zen-handoffs). A host that sends no stamp leaves the
 * sheet's own save in charge until it closes, as before.
 */
export type Ticks = { ticks: number[]; savedHere: boolean; at?: string | null };

const ms = (at: string | null | undefined) => (at ? Date.parse(at) : Number.NaN);

export const ticksFromBoard = (prev: Ticks | null, fromBoard: number[], at?: string | null): Ticks => {
  const mine = ms(prev?.at);
  const theirs = ms(at);
  // Shown ticks carry a stamp: a read with none, or an earlier one, is older (a ticked step never loses its stamp).
  if (prev && !Number.isNaN(mine)) return Number.isNaN(theirs) || theirs < mine ? prev : { ticks: fromBoard, savedHere: false, at: at ?? null };
  // No stamp on either side (an older host): nothing tells which is newer, so this sheet's own save stays in charge.
  if (prev?.savedHere) return prev;
  return { ticks: fromBoard, savedHere: false, at: at ?? null };
};

export const ticksFromSave = (saved: number[], at?: string | null): Ticks => ({ ticks: saved, savedHere: true, at: at ?? null });

/** This sheet's save answered: it takes charge, unless a read stamped later already showed here. */
export const ticksAfterSave = (prev: Ticks | null, saved: number[], at?: string | null): Ticks =>
  prev && !prev.savedHere && ms(prev.at) > ms(at) ? prev : ticksFromSave(saved, at);

export function toggled(ticks: readonly number[], i: number): number[] {
  const next = new Set(ticks);
  if (next.has(i)) next.delete(i);
  else next.add(i);
  return [...next].sort((a, b) => a - b);
}
