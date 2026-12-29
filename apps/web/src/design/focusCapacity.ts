/** An estimate can rule a step out. Missing effort stays eligible and is shown as unknown. */
export function fitsCapacity(minutes: number | null, available: number | null): boolean {
  return available === null || minutes === null || minutes <= available;
}
