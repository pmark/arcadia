import { describe, expect, it } from "vitest";

import { actorFromProvider, hostWorkerActor, operatorActor } from "../src/timeline/identity.js";

describe("operatorActor", () => {
  it("claims the operator at medium confidence with no account by default", () => {
    expect(operatorActor("typed it")).toEqual({
      actor: { tool: "operator", name: null, tier: null, role: null, account: null, confidence: "medium" },
      provenance: "typed it"
    });
  });

  it("carries a supplied account", () => {
    expect(operatorActor("typed it", "pmark").actor.account).toBe("pmark");
  });
});

describe("hostWorkerActor", () => {
  it("claims the host worker at high confidence", () => {
    expect(hostWorkerActor("tick")).toEqual({
      actor: { tool: "host-worker", name: null, tier: null, role: null, account: null, confidence: "high" },
      provenance: "tick"
    });
  });
});

describe("actorFromProvider", () => {
  it("maps known provider ids to their tool", () => {
    expect(actorFromProvider("codex-cli")?.actor.tool).toBe("codex");
    expect(actorFromProvider("claude-code-cli")?.actor.tool).toBe("claude-code");
    expect(actorFromProvider("opencode-cli")?.provenance).toBe("tool from provider opencode-cli");
  });

  it("returns null for an unknown or missing provider", () => {
    expect(actorFromProvider("gemini")).toBeNull();
    expect(actorFromProvider(null)).toBeNull();
  });
});
