// @vitest-environment jsdom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PERSONA_IDS } from "../contract/operator.ts";
import { insigniaGeometry, makeBot } from "./models.ts";

describe("the robots", () => {
  it("each carry their own agent's insignia, whole and about the same size", () => {
    const shapes = PERSONA_IDS.map((persona) => {
      const shape = insigniaGeometry(persona);
      shape.computeBoundingBox();
      const size = shape.boundingBox!.getSize(new THREE.Vector3());
      expect(size.x).toBeGreaterThan(0.4);
      expect(size.x).toBeLessThan(0.8);
      expect([...shape.getAttribute("position").array].every(Number.isFinite)).toBe(true);
      return [...shape.getAttribute("position").array].map((n) => n.toFixed(3)).join();
    });
    expect(new Set(shapes).size).toBe(PERSONA_IDS.length);
  });

  it("are otherwise the same robot, with a plain light where no agent is named", () => {
    expect(makeBot("iris").userData.sign).toBeInstanceOf(THREE.Mesh);
    expect(makeBot(null).userData.sign).toBeUndefined();
  });
});
