import { describe, expect, it } from "vitest";
import { linkLabel, safeHref } from "./links.ts";
import { href, parse } from "../client/router.ts";

describe("links", () => {
  it("names links", () => {
    expect(linkLabel("https://github.com/pmark/arcadia/pull/3400")).toBe("PR 3400");
    expect(linkLabel("https://example.com/logs/run-7.txt")).toBe("run-7.txt");
  });
  it("lets only web links out", () => {
    expect(safeHref("https://x.dev/a")).toBe("https://x.dev/a");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "myapp://open", "not a url"]) expect(safeHref(bad)).toBeNull();
  });
});

describe("router", () => {
  it("falls back to the portfolio on a malformed hash", () => {
    expect(parse("#/p/%E0")).toEqual({ name: "board", step: null });
    expect(parse("#/p/ppn/task/a%20b")).toMatchObject({ slug: "ppn", sheet: { kind: "task", id: "a b" } });
  });
  it("puts a step or a card on the Focus Board's stage", () => {
    expect(parse("#/focus/PPN-2")).toEqual({ name: "board", step: null, focus: { kind: "step", id: "PPN-2" } });
    expect(parse("#/focus/card/card-1")).toEqual({ name: "board", step: null, focus: { kind: "card", id: "card-1" } });
    expect(parse("#/focus/card")).toEqual({ name: "board", step: null });
    expect(href({ name: "board", step: null, focus: { kind: "step", id: "NT 1" } })).toBe("#/focus/NT%201");
    expect(href({ name: "board", step: null, focus: { kind: "card", id: "c" } })).toBe("#/focus/card/c");
    expect(href({ name: "board", step: "PPN-2", focus: { kind: "card", id: "c" } })).toBe("#/board/PPN-2");
  });
});
