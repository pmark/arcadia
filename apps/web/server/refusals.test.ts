import { describe, expect, it } from "vitest";
import { evaluateLaunchSpend, spendRefusalMessage } from "../../../src/spend/spendGuard.ts";
import type { SpendReport } from "../../../src/spend/spendCheck.ts";
import { plainRefusal } from "./refusals.ts";

const report = (verdict: SpendReport["verdict"], codes: string[], probes: SpendReport["providers"][number]["probes"]): SpendReport => ({
  verdict,
  providers: [{ id: "claude", verdict, codes: codes as SpendReport["providers"][number]["codes"], probes }],
  warnings: [],
  checkedAt: "2026-12-11T00:00:00Z"
});

/** The real refusal sentence the loop throws, from the real guard. */
const refusal = (r: SpendReport) => spendRefusalMessage(evaluateLaunchSpend("claude", undefined, { report: () => r }), "This loop worker")!;

describe("plainRefusal", () => {
  it("a sign-in check that didn't answer says to try once more, and hands out no command", () => {
    const plain = plainRefusal(refusal(report("unknown", [], [{ id: "not_subscription_auth", status: "unknown", reason: "probe_failed" }])));
    expect(plain.retry).toBe(true);
<<<<<<< HEAD
    expect(plain.text).toContain("whether it is signed in");
    expect(plain.text).toContain("once more");
    expect(plain.text).toContain("signed in");
    expect(plain.text).not.toContain("arcadia spend check");
  });

  it("a settings file that won't parse keeps its own cause, not sign-in advice", () => {
    const plain = plainRefusal(refusal(report("unknown", [], [{ id: "api_key_helper", status: "unknown", reason: "unreadable" }])));
    expect(plain.text).toContain("settings files doesn't parse");
    expect(plain.text).not.toContain("signed in");
  });

=======
    expect(plain.text).toContain("sign-in check");
    expect(plain.text).toContain("once more");
    expect(plain.text).not.toContain("arcadia spend check");
  });

>>>>>>> 81c1fe8ba6bbafca8944df89752db77a4252c35f
  it("a missing Claude Code binary is not a one-off", () => {
    const plain = plainRefusal(refusal(report("unknown", [], [{ id: "not_subscription_auth", status: "unknown", reason: "binary_missing" }])));
    expect(plain.retry).toBe(false);
    expect(plain.text).toContain("can't find Claude Code");
  });

  it("a risk names the cause in plain words and says not to retry", () => {
    const plain = plainRefusal(refusal(report("risk", ["extra_usage_enabled"], [{ id: "extra_usage_enabled", status: "risk" }])));
    expect(plain.retry).toBe(false);
    expect(plain.text).toContain("extra usage is on");
    expect(plain.text).not.toContain("arcadia spend check");
  });

  it("any other refusal passes through with the no-commands reminder", () => {
    const plain = plainRefusal("project is paused");
    expect(plain.text).toMatch(/^project is paused/);
    expect(plain.text).toContain("never hand them a shell command");
  });
});
