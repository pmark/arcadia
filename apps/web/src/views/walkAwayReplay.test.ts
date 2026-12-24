import { describe, expect, it } from "vitest";
import { capture, captureAttempts, eveningEvents, interveningChanges, offDuty, recheckM1, recheckM2, returnsLine, SAMPLE_CONSENT, threadRecord } from "./walkAwayReplay.ts";

const projects = ["Private Practice Now", "MIDI Opener", "NumberTrek"];

describe("M2 walk-away rehearsal", () => {
  it("keeps a permitted idea verbatim with its destination and revival trigger, and refuses one without consent", () => {
    const [ok, other] = captureAttempts("Get the open PRs ready to merge");
    expect(capture(ok, SAMPLE_CONSENT)).toEqual({ kind: "saved", at: "16:40", project: "Arcadia", text: ok.utterance,
      destination: "Arcadia back burner, beside “Get the open PRs ready to merge”", revival: "When PR #12 merges" });
    const refused = capture(other, SAMPLE_CONSENT);
    expect(refused.kind).toBe("refused");
    expect(JSON.stringify(refused)).not.toContain("sliding-scale");
    expect(refused.kind === "refused" && refused.reason).toContain("Not saved · Private Practice Now capture consent is off");
    expect(capture(other, new Set(["ppn"])).kind).toBe("saved");
  });

  it("alerts off duty only for an agreed exception and holds the rest for morning", () => {
    const { alerts, held } = offDuty(eveningEvents());
    expect(alerts.map((e) => e.exception)).toEqual(["Customer-facing outage"]);
    expect(held.map((e) => e.at)).toEqual(["19:10", "20:30", "21:05"]);
    expect(offDuty([{ at: "23:00", project: "X", text: "Looks urgent", exception: "Unagreed" }]).alerts).toEqual([]);
  });

  it("recovers the thread and the intervening changes that touch it", () => {
    const thread = threadRecord();
    expect(thread.hypothesis).toBeTruthy();
    expect(thread.ruledOut).toHaveLength(2);
    expect(thread.evidence.length).toBeGreaterThan(0);
    expect(thread.nextAction).toBe("Rebase PR #12 on main and rerun its checks.");
    const changes = interveningChanges(eveningEvents(), "Arcadia");
    expect(changes).toHaveLength(4);
    expect(changes.filter((c) => c.touchesThread).map((c) => c.at)).toEqual(["21:05"]);
  });

  it("rechecks M1 by replaying its focus period", () => {
    expect(recheckM1(projects)).toEqual({ passed: true, alerts: 1, missed: 0 });
  });

  it("rechecks M2 for the restored sample thread", () => {
    expect(recheckM2("Get the open PRs ready to merge", "Arcadia")).toBe(true);
    expect(recheckM2("Get the open PRs ready to merge", "Missing project")).toBe(false);
  });

  it("reports returns over attempts against an unknown baseline", () => {
    expect(returnsLine([])).toBe("Observed time to resume: unknown · returns: none attempted · comparable baseline: unknown");
    expect(returnsLine([{ seconds: 9, resumed: true }])).toBe("Observed time to resume: 9 s · successful returns: 1 of 1 · comparable baseline: unknown");
    expect(returnsLine([{ seconds: 9, resumed: true }, { seconds: 40, resumed: false }])).toBe("Observed time to resume: not resumed · successful returns: 1 of 2 · comparable baseline: unknown");
  });
});
