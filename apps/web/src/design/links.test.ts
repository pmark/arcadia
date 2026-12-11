import { describe, expect, it } from "vitest";
import { linkLabel, safeHref } from "./links.ts";
import { parse } from "../client/router.ts";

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
});
