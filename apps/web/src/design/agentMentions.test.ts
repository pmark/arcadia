import { describe, expect, it } from "vitest";
import { agentsMatching } from "./agentMentions.ts";
import { SHIPPED_NAMES } from "../contract/personaNames.ts";

const search = (query: string) => agentsMatching(query, (id) => SHIPPED_NAMES[id]).map(({ persona }) => persona);

describe("agent mention search", () => {
  it.each([
    ["code", "ellis"],
    ["coding", "ellis"],
    ["program", "ellis"],
    ["programming", "ellis"],
    ["programmer", "ellis"],
    ["programing", "ellis"],
    ["who should program this", "ellis"],
    ["review the code", "sage"],
    ["challenge a plan", "nadia"],
    ["acceptance criteria", "quinn"],
    ["review design", "iris"],
    ["find out", "mira"],
    ["delegate", "rowan"],
    ["write a blog post", "clara"],
    ["system health", "vida"]
  ])("ranks %s for the appropriate specialty", (query, expected) => {
    expect(search(query)[0]).toBe(expected);
  });

  it("offers all nine on an empty query, preserves relevant alternatives, and reports no matches", () => {
    expect(search("")).toHaveLength(9);
    expect(search("code")).toContain("sage");
    expect(search("zzzzzz")).toEqual([]);
  });

  it("uses configured names and matches them with or without accents", () => {
    const results = agentsMatching("elise", (id) => id === "ellis" ? "Élise" : SHIPPED_NAMES[id]);
    expect(results[0]).toMatchObject({ persona: "ellis", name: "Élise", label: "Engineer" });
  });
});
