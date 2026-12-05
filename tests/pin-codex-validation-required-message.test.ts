import { describe, expect, it } from "vitest";

import { codexValidationCommandsRequiredMessage } from "../src/projects/setup.js";

describe("codexValidationCommandsRequiredMessage", () => {
  it("refuses the arcadia build packet with the exact metadata command", () => {
    expect(codexValidationCommandsRequiredMessage("arcadia")).toBe(
      "Codex cannot prepare a build packet for this project until it declares at least one validation command. " +
        "Run: arcadia project metadata arcadia --validation-command <command>"
    );
  });

  it("names any other project id exactly once, in the closing command", () => {
    const message = codexValidationCommandsRequiredMessage("proj_42");
    expect(message.endsWith("Run: arcadia project metadata proj_42 --validation-command <command>")).toBe(true);
    expect(message.split("proj_42")).toHaveLength(2);
  });
});
