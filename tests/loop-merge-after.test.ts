import { describe, expect, it } from "vitest";
import { mergeAfterHold, parseMergeAfter, type AfterState } from "../src/loop/mergeAfter.js";

const parse = (body: string) => parseMergeAfter("Acme/Site", body);
const ref = (repo: string, number: number) => ({ repo, number });

describe("parseMergeAfter", () => {
  it("takes a note in square brackets, but never a link it can't check", () => {
    expect(parseMergeAfter("acme/site", "Merge after: #12 [reports change]")).toEqual({ after: [{ repo: "acme/site", number: 12 }] });
    expect(parseMergeAfter("acme/site", "Merge after: #12 [reports change] (the counting fix)")).toEqual({ after: [{ repo: "acme/site", number: 12 }] });
    expect(parseMergeAfter("acme/site", "Merge after: #12 [the plan](https://example.com/plan)")?.unread).toBeTruthy();
    expect(parseMergeAfter("acme/site", "Merge after: #12 [the plan] (https://example.com/plan)")?.unread).toBeTruthy();
  });

  it("reads names, short numbers and addresses, several at once", () => {
    expect(parse("Counts visits.\n\nMerge after: acme/reports#13")).toEqual({ after: [ref("acme/reports", 13)] });
    expect(parse("- **Merge after:** #12, https://github.com/acme/reports/pull/13 and acme/reports#13 (the counting fix).\r\nmerge after: acme/app#4"))
      .toEqual({ after: [ref("acme/site", 12), ref("acme/reports", 13), ref("acme/app", 4)] });
  });

  it("says nothing of ordinary words, comments, code and \"none\"", () => {
    for (const body of ["", "We merge after lunch: #3", "See #3.", "<!-- Merge after: acme/reports#13 -->", "```\nMerge after: acme/reports#13\n```", "Use `Merge after: #3`.", "Merge after: none"]) expect(parse(body)).toBeNull();
  });

  it("keeps what it can't check, so no order is silently dropped", () => {
    expect(parse("Merge after: site-analytics 13")).toEqual({ after: [], unread: "site-analytics 13" });
    expect(parse("Merge after:")).toMatchObject({ after: [], unread: expect.any(String) });
    expect(parse("Merge after: #3 and the Mac is updated")).toMatchObject({ after: [ref("acme/site", 3)], unread: expect.stringContaining("the Mac") });
    expect(parse("Merge after: https://github.com/acme/reports/issues/13")?.unread).toBeTruthy();
    expect(parse("Merge after: ../..#1")?.after).toEqual([]);
  });
});

describe("mergeAfterHold", () => {
  const world = (states: Record<string, AfterState>) => async (repo: string, number: number) => {
    const state = states[`${repo}#${number}`];
    if (!state) throw new Error("404");
    return state;
  };
  const open = (body = ""): AfterState => ({ state: "open", merged: false, body });
  const merged: AfterState = { state: "closed", merged: true };
  const hold = (body: string, states: Record<string, AfterState>) => mergeAfterHold(ref("acme/site", 1), parse(body), world(states));

  it("lets it through only when every one has merged", async () => {
    const body = "Merge after: #2, acme/reports#13";
    expect(await hold(body, { "acme/site#2": merged, "acme/reports#13": merged })).toBeNull();
    expect(await hold(body, { "acme/site#2": merged, "acme/reports#13": open() })).toMatchObject({ kind: "open", line: expect.stringContaining("acme/reports#13") });
    expect(await hold(body, { "acme/site#2": merged })).toMatchObject({ kind: "unread" });
    expect(await hold(body, { "acme/site#2": merged, "acme/reports#13": { state: "closed", merged: false } })).toMatchObject({ kind: "ask" });
  });

  it("asks when they wait for each other, directly or through a third, and doesn't loop", async () => {
    expect(await hold("Merge after: #1", {})).toMatchObject({ kind: "ask" });
    expect(await hold("Merge after: #2", { "acme/site#2": open("Merge after: #3"), "acme/site#3": open("Merge after: #1") })).toMatchObject({ kind: "ask", line: expect.stringContaining("each wait") });
    expect(await hold("Merge after: #2", { "acme/site#2": open("Merge after: #3"), "acme/site#3": open("Merge after: #2") })).toMatchObject({ kind: "open" });
  });
});
