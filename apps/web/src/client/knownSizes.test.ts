import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "../contract/operator.ts";
import { baseOf } from "../views/world.ts";
import { withKnownSizes, type SizeStore } from "./knownSizes.ts";

const store = (value: string | null = null): SizeStore & { value: string | null } => {
  const box = { value, get: () => box.value, set: (next: string) => void (box.value = next) };
  return box;
};
type Sized = Pick<ProjectSummary, "slug" | "size" | "counts">;
const counts = { ready: 0, running: 0, "needs-you": 0, done: 30, failed: 0, skipped: 0 };
const project = (slug: string, size: Sized["size"]): Sized => ({ slug, size, counts });

describe("a base's last measured size on this device", () => {
  it("keeps the measured look while the host hasn't measured again, instead of falling back to the steps", () => {
    const kept = store();
    const measured = [60, 40, 30, 20, 12, 9, 8, 6];
    withKnownSizes([project("a", { parts: measured })], kept);
    // The host restarted: no size yet.
    const [after] = withKnownSizes([project("a", null)], kept);
    expect(baseOf(after)).toEqual(baseOf(project("a", { parts: measured })));
    expect(baseOf(after).measured).toBe(true);
    // Without it, the steps would have said less.
    expect(baseOf(project("a", null)).stage).not.toBe(baseOf(after).stage);
  });

  it("takes each new measure, forgets projects that left, and leaves an older host alone", () => {
    const kept = store(JSON.stringify({ a: [5], gone: [9] }));
    expect(withKnownSizes([project("a", { parts: [7, 3] })], kept)[0].size).toEqual({ parts: [7, 3] });
    expect(JSON.parse(kept.value!)).toEqual({ a: [7, 3] });
    const older = { slug: "a", counts } as Sized;
    expect(withKnownSizes([older], kept)[0]).toBe(older);
  });

  it("ignores a damaged or missing store", () => {
    expect(withKnownSizes([project("a", null)], store("{not json"))[0].size).toBeNull();
    expect(withKnownSizes([project("a", null)], store(JSON.stringify({ a: [-1, "x"] })))[0].size).toBeNull();
  });
});
