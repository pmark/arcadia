/**
 * The instruction ticks a step sheet shows. Board refreshes carry the server's
 * ticks, but one that started before this sheet's latest save can land after
 * it and would bring back an older list. So once the sheet has saved, its own
 * saved answer stays in charge until the sheet is closed; reopening reads the
 * board afresh.
 */
export type Ticks = { ticks: number[]; savedHere: boolean };

export const ticksFromBoard = (prev: Ticks | null, fromBoard: number[]): Ticks =>
  prev?.savedHere ? prev : { ticks: fromBoard, savedHere: false };

export const ticksFromSave = (saved: number[]): Ticks => ({ ticks: saved, savedHere: true });

export function toggled(ticks: readonly number[], i: number): number[] {
  const next = new Set(ticks);
  if (next.has(i)) next.delete(i);
  else next.add(i);
  return [...next].sort((a, b) => a - b);
}
