import { describe, expect, it } from "vitest";
import { isSelfReferential, lexicalRefusal } from "../src/design/record.js";

describe("lexicalRefusal", () => {
  it("refuses a NUL byte, an absolute path and a .. escape before reading", () => {
    expect(lexicalRefusal("a\0b")).toBe("contains a NUL byte");
    expect(lexicalRefusal("/etc/passwd")).toBe("is an absolute path");
    expect(lexicalRefusal("C:\\x")).toBe("is an absolute path");
    expect(lexicalRefusal("../x")).toBe("escapes its directory with ..");
    expect(lexicalRefusal("a/../../x")).toBe("escapes its directory with ..");
  });

  it("accepts relative paths that stay inside their directory", () => {
    expect(lexicalRefusal("a/b.md")).toBeNull();
    expect(lexicalRefusal("dir/../x")).toBeNull();
    expect(lexicalRefusal(".")).toBeNull();
  });
});

describe("isSelfReferential", () => {
  it("is true for an object whose property points back at itself", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(isSelfReferential(loop)).toBe(true);
  });

  it("is false for a shared object that is not an ancestor, and for plain nesting", () => {
    const shared = { z: 1 };
    expect(isSelfReferential({ x: shared, y: shared })).toBe(false);
    expect(isSelfReferential({ a: { b: [1, 2] } })).toBe(false);
  });
});
