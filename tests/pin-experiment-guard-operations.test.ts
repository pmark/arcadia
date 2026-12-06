import { describe, expect, it } from "vitest";

import { isGuardedOperation } from "../src/workspace/experimentGuard.js";

describe("isGuardedOperation", () => {
  it.each(["services.restart", "services.stop", "discord-bot.start"])("guards %j", (operation) => {
    expect(isGuardedOperation(operation)).toBe(true);
  });

  it.each(["services.status", "not-an-operation", ""])("does not guard %j", (operation) => {
    expect(isGuardedOperation(operation)).toBe(false);
  });
});
