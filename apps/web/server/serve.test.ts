import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { serveOperatorApp } from "./serve.ts";

function loop() {
  const stateDir = mkdtempSync(join(tmpdir(), "loop-"));
  const api = new LoopApi(stateDir, {});
  api.registerProject({ slug: "demo", title: "Demo", repoPath: mkdtempSync(join(tmpdir(), "repo-")) });
  return { api, stateDir };
}

describe("arcadia loop serve", () => {
  it("refuses unless ARCADIA_OPERATOR_APP=1", async () => {
    const { api, stateDir } = loop();
    await expect(serveOperatorApp({ api, stateDir, port: 0, env: {} })).rejects.toThrow(/ARCADIA_OPERATOR_APP=1/);
    await expect(serveOperatorApp({ api, stateDir, port: 0, env: { ARCADIA_OPERATOR_APP: "true" } })).rejects.toThrow(/off/);
  });

  it("serves the real loop on loopback, with the coordinator off unless its own flag is set", async () => {
    const { api, stateDir } = loop();
    for (const [env, live] of [
      [{ ARCADIA_OPERATOR_APP: "1" }, false],
      [{ ARCADIA_OPERATOR_APP: "1", ARCADIA_COORDINATOR_CHAT: "echo" }, true]
    ] as const) {
      const served = await serveOperatorApp({ api, stateDir, port: 0, env });
      try {
        expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
        expect(served.coordinator).toBe(live ? "echo" : "off");
        const status = await (await fetch(`${served.url}api/v1/coordinator`)).json();
        expect(status.live).toBe(live);
        const portfolio = await (await fetch(`${served.url}api/v1/portfolio`)).json();
        expect(portfolio.projects.map((p: { slug: string }) => p.slug)).toEqual(["demo"]);
      } finally {
        await new Promise((r) => served.server.close(r));
      }
    }
    // Serving never turns the loop on.
    expect(api.status().gate.state).not.toBe("on");
  });
});
