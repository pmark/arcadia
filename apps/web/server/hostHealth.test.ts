import { describe, expect, it } from "vitest";
import { healthSummary, type HealthCheck } from "../src/contract/health.ts";
import { memoryPressureLevel } from "./hostHealth.ts";
const check = (level: HealthCheck["level"]): HealthCheck => ({ name: "Test", level, message: "" });
describe("health summary", () => {
  it("does not treat missing or unknown evidence as healthy", () => {
    expect(healthSummary([])).toContain("could not");
    expect(healthSummary([check("good"), check("unknown")])).toContain("could not");
  });
  it("prioritizes attention over unknown evidence", () => {
    expect(healthSummary([check("unknown"), check("attention")])).toContain("attention");
    expect(healthSummary([check("good")])).toContain("healthy");
  });
});

describe("macOS memory pressure", () => {
  it("recognizes the documented pressure flags and leaves unknown output unverified", () => {
    expect(memoryPressureLevel("1\n")).toBe("good");
    expect(memoryPressureLevel("2")).toBe("attention");
    expect(memoryPressureLevel("4")).toBe("attention");
    expect(memoryPressureLevel("0")).toBe("unknown");
    expect(memoryPressureLevel("")).toBe("unknown");
  });
});
