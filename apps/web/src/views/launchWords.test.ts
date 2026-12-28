import { describe, expect, it } from "vitest";
import { operatorMergeReason, type PrFile } from "../../../../src/loop/prFlow.ts";
import { launchReason } from "./launchWords.ts";

const why = (because: string) => ({ why: `Reviewed, green and merges cleanly. It needs your merge because ${because}.` });
const file = (filename: string, additions = 1): PrFile => ({ filename, additions, deletions: 0 });

describe("why a change is the operator's to launch", () => {
  it("says every reason Arcadia gives in plain words, without a path or a number", () => {
    const paths = ["docs/decisions/1.md", "docs/not-built.json", "scripts/check-not-built.mjs", ".github/x.yml", "AGENTS.md", "docs/strategy/a.md", "db/migrations/1.sql", "src/billing/a.ts", "fly.toml", "ios/a.entitlements"];
    const reasons = [...paths.map((path) => operatorMergeReason([file(path)])), operatorMergeReason([file("a.ts", 9000)]), operatorMergeReason(null), operatorMergeReason([], ["arcadia:operator-merge"]), operatorMergeReason([], [], "", ["it may leave out part of what you asked for, by its plan's or worker's own words"])];
    for (const reason of reasons) {
      const words = launchReason(why(reason!), []);
      expect(words, reason!).not.toMatch(/[/\d]|wants you to decide/);
    }
    expect(launchReason(why(reasons[7]!), [])).toBe("It touches sign-in, money or secrets.");
  });

  it("never reads a reason out of what a plan is quoted as saying", () => {
    expect(launchReason(why("it leaves out part of what you asked for: “the large print”"), [])).toBe("It leaves out part of what you asked for: “the large print”");
    expect(launchReason(why("the plan says not to merge this: “wait for the database schema”"), [])).toBe("Its plan says to wait with this one.");
  });

  it("still says something for a reason it doesn't know, and for none", () => {
    expect(launchReason(why("src/x.ts is odd"), [])).toBe("Arcadia wants you to decide this one.");
    expect(launchReason({ why: "Reviewed, green and merges cleanly. Only your merge is missing." }, [])).toBe("It's finished and tested.");
  });
});
