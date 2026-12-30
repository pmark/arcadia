/** Plugins over HTTP: the page reads and changes them through the host's loop, and nothing but a page's own press does. */
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.js";
import { OPERATOR_API_PREFIX } from "../src/contract/operator.ts";
import type { PluginsView } from "../src/contract/plugins.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createOperatorHandler, type OperatorHandlerOptions } from "./handler.ts";

const dirs: string[] = [];
let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = null;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-plugins-web-"));
  dirs.push(dir);
  return dir;
};

async function serve(plugins: OperatorHandlerOptions["plugins"], operator = true) {
  const handler = createOperatorHandler(createFixtureSource(), { plugins, authenticateActivation: () => operator });
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const url = `${origin}${OPERATOR_API_PREFIX}/plugins`;
  const post = async (path: string, body: unknown, headers: Record<string, string> = { origin }) => {
    const res = await fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as PluginsView & { message?: string; title?: string } };
  };
  return { url, post };
}

function clientFolder() {
  const dir = temp();
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name: "client", description: "Theirs.", extensions: { "com.martianrover.arcadia": { rules: "rules.md" } } }));
  writeFileSync(join(dir, "rules.md"), "Be brief.");
  return dir;
}

describe("/plugins", () => {
  it("adds, turns on for one project, and turns off, in the loop's own record", async () => {
    const api = new LoopApi(temp(), {});
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: temp() });
    const { url, post } = await serve({ list: () => api.plugins(), change: (change) => api.changePlugin(change) });
    const added = await post("", { op: "add", folder: clientFolder() });
    const plugin = added.body.plugins.find((item) => item.id === "client")!;
    expect(plugin.state).toBe("off");
    expect(added.body.canStart).toBe(false);
    await post("", { op: "on", id: "client", fingerprint: plugin.fingerprint, projects: ["ppn"] });
    expect(api.pluginLines("ppn").join("\n")).toContain("Be brief.");
    const read = (await (await fetch(url)).json()) as PluginsView;
    expect(read.plugins.find((item) => item.id === "client")).toMatchObject({ state: "on", projects: ["ppn"] });
    expect((await post("", { op: "off", id: "client" })).status).toBe(200);
    expect(api.pluginLines("ppn")).toEqual([]);
  });

  it("says a refusal in the loop's words, and refuses a request that isn't a page's press", async () => {
    const api = new LoopApi(temp(), {});
    const { post } = await serve({ list: () => api.plugins(), change: (change) => api.changePlugin(change) });
    const empty = temp();
    mkdirSync(join(empty, "x"));
    expect(await post("", { op: "add", folder: empty })).toMatchObject({ status: 409, body: { message: "There is no plugin.json in that folder." } });
    expect((await post("", { op: "add", folder: clientFolder() }, {})).status).toBe(403);
    expect((await post("", { op: "add", folder: clientFolder() }, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await post("", { op: "on", id: "client" })).status).toBe(400);
    expect((await post("/start", { id: "client", start: "x", project: "ppn", input: "hi" })).status).toBe(503);
    expect(api.plugins().some((item) => item.id === "client")).toBe(false);
  });

  it("takes a change only from the verified operator", async () => {
    const api = new LoopApi(temp(), {});
    const { url, post } = await serve({ list: () => api.plugins(), change: (change) => api.changePlugin(change) }, false);
    const { fingerprint } = api.changePlugin({ op: "add", folder: clientFolder() }).find((item) => item.id === "client")!;
    expect(((await (await fetch(url)).json()) as PluginsView).canChange).toBe(false);
    for (const change of [{ op: "add", folder: clientFolder() }, { op: "on", id: "client", fingerprint, projects: null }, { op: "off", id: "client" }, { op: "remove", id: "client" }]) {
      const refused = await post("", change);
      expect(refused.status).toBe(403);
      expect(refused.body.message).toContain(`arcadia loop plugin ${change.op} ${change.op === "add" ? "<folder>" : "client"} in`);
    }
    expect(api.plugins().find((item) => item.id === "client")!.state).toBe("off");
  });

  it("is unavailable, not broken, on a host without plugins", async () => {
    const { url } = await serve(undefined);
    expect((await fetch(url)).status).toBe(503);
  });
});
