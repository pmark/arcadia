import { describe, expect, it } from "vitest";
import { duplicateWorkerRemedy } from "../src/runtime/launchAgents.js";

const NOTE = " A cleanly-exited duplicate is not failover: launchd leaves it stopped, so"
  + " reload it with launchctl kickstart -k gui/$(id -u)/<label> once the surviving worker is gone.";

describe("duplicateWorkerRemedy", () => {
  it("keeps the Arcadia-installed worker and removes the first other label", () => {
    expect(duplicateWorkerRemedy("com.arcadia.worker", ["com.x.a", "com.x.b"])).toBe(
      "This is the Arcadia-installed worker, but com.x.a, com.x.b also serves the same workspace."
        + " Keep this one and remove com.x.a: launchctl bootout gui/$(id -u)/com.x.a, then delete its plist."
        + NOTE,
    );
  });

  it("names a placeholder label when the Arcadia-installed worker has no listed others", () => {
    const remedy = duplicateWorkerRemedy("com.arcadia.worker", []);
    expect(remedy).toContain("Keep this one and remove <other-label>: launchctl bootout gui/$(id -u)/<other-label>");
    expect(remedy.endsWith(NOTE)).toBe(true);
  });

  it("removes an unmanaged label instead of reinstalling", () => {
    expect(duplicateWorkerRemedy("com.other.thing", ["com.arcadia.worker"])).toBe(
      "No Arcadia installer owns this label, and com.arcadia.worker already serves the same workspace."
        + " Remove this one: launchctl bootout gui/$(id -u)/com.other.thing, then delete its plist."
        + " Reinstalling would only add a third agent."
        + NOTE,
    );
  });
});
