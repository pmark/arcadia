import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function api(env: NodeJS.ProcessEnv = {}): LoopApi {
  const dir = mkdtempSync(path.join(tmpdir(), "loop-switch-"));
  dirs.push(dir);
  return new LoopApi(dir, env);
}

describe("loop On/Off switch", () => {
  it("starts off and reads the flag from the process", () => {
    expect(api().switches()).toEqual({ enabled: false, killed: false, flag: false });
    expect(api({ ARCADIA_LOOP: "1" }).switches().flag).toBe(true);
  });

  it("On enables and clears the OFF switch; Off disables and leaves the OFF switch alone", () => {
    const loop = api();
    loop.turnOff("test");
    expect(loop.setLoopOn(true)).toEqual({ enabled: true, killed: false, flag: false });
    loop.turnOff("again");
    expect(loop.setLoopOn(false)).toEqual({ enabled: false, killed: true, flag: false });
    expect(loop.setLoopOn(false)).toEqual({ enabled: false, killed: true, flag: false });
  });

  it("never sets the environment flag", () => {
    const env: NodeJS.ProcessEnv = {};
    const loop = api(env);
    loop.setLoopOn(true);
    expect(env.ARCADIA_LOOP).toBeUndefined();
    expect(loop.status().gate.state).toBe("disabled");
  });
});
