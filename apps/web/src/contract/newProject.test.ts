import { describe, expect, it } from "vitest";
import { statusHueClash, deriveBrand, contrast, hexToRgb } from "../design/brand.ts";
import { BRAND_SWATCHES, MARK_CHOICES, githubFrom, newProjectNote, slugFrom } from "./newProject.ts";

describe("new project choices", () => {
  it("offers only colours that never look like a status", () => {
    for (const swatch of BRAND_SWATCHES) expect(statusHueClash(swatch.hex), swatch.name).toBeNull();
  });

  it("gives every colour and mark a distinct spoken name", () => {
    expect(new Set(BRAND_SWATCHES.map((s) => s.name)).size).toBe(BRAND_SWATCHES.length);
    expect(new Set(MARK_CHOICES.map((m) => m.name)).size).toBe(MARK_CHOICES.length);
  });

  it("derives readable accent text from every colour in both schemes", () => {
    for (const swatch of BRAND_SWATCHES) {
      const { light, dark } = deriveBrand({ accent: swatch.hex });
      expect(contrast(hexToRgb(light["--scope-accent-text"]), hexToRgb("#ffffff")), swatch.name).toBeGreaterThan(3);
      expect(dark["--scope-accent-text"]).toMatch(/^#/);
    }
  });

  it("makes short names and reads GitHub repos the way people paste them", () => {
    expect(slugFrom("martianrover-com3")).toBe("martianrover-com3");
    expect(slugFrom("  Café Société .com! ")).toBe("cafe-societe-com");
    expect(slugFrom("!!!")).toBe("project");
    expect(githubFrom("https://github.com/octocat/hello-world.git")).toBe("octocat/hello-world");
    expect(githubFrom("git@github.com:octocat/hello-world.git")).toBe("octocat/hello-world");
    expect(githubFrom("octocat/hello-world")).toBe("octocat/hello-world");
    expect(githubFrom("not a repo")).toBeNull();
  });

  it("opens the room with what it's for and who to talk to", () => {
    expect(newProjectNote("Kite Club", "A site for the club.")).toMatch(/^Kite Club is new\. It's for: A site for the club\. .*Rowan/);
    expect(newProjectNote("Kite Club", "")).not.toMatch(/It's for/);
  });
});
