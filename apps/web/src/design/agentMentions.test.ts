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
    ["write some code", "ellis"],
    ["programing", "ellis"],
    ["who should program this", "ellis"],
    ["review code", "sage"],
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
    const all = agentsMatching("", (id) => SHIPPED_NAMES[id]);
    expect(all.map(({ name, label }) => `${name} · ${label}`)).toEqual([
      "Rowan · Coordinator", "Iris · Designer", "Mira · Investigator", "Ellis · Engineer", "Nadia · Plan critic",
      "Sage · Code reviewer", "Quinn · Acceptance verifier", "Clara · Technical writer", "Vida · Health assessor"
    ]);
    expect(search("code")).toContain("sage");
    expect(search("zzzzzz")).toEqual([]);
  });

  it("uses configured names and matches them with or without accents", () => {
    const results = agentsMatching("elise", (id) => id === "ellis" ? "Élise" : SHIPPED_NAMES[id]);
    expect(results[0]).toMatchObject({ persona: "ellis", name: "Élise", label: "Engineer" });
  });

  it("keeps typed @ shortcuts for names rather than task terms", () => {
    const nameOf = (id: keyof typeof SHIPPED_NAMES) => SHIPPED_NAMES[id];
    expect(agentsMatching("Ir", nameOf, "name").map(({ persona }) => persona)).toEqual(["iris"]);
    expect(agentsMatching("programming", nameOf, "name")).toEqual([]);
  });
});
