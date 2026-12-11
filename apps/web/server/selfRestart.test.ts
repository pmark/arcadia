import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createSelfRestart, needsRestart } from "./selfRestart.ts";

function harness(opts: { changed?: string[]; busy?: boolean; buildOk?: boolean; busyAfterBuild?: boolean } = {}) {
  const root = mkdtempSync(`${tmpdir()}/app-root-`);
  const ran: string[] = [];
  const logs: string[] = [];
  let exits = 0;
  let busy = opts.busy ?? false;
  const restart = createSelfRestart({
    root,
    busy: () => busy,
    exit: () => void (exits += 1),
    log: (l) => void logs.push(l),
    everyMs: 60 * 60_000,
    run: async (cmd, args) => {
      ran.push(`${cmd} ${args.join(" ")}`);
      if (cmd === "git" && args[0] === "rev-parse") return { ok: true, out: "bbbbbbb\n" };
      if (cmd === "git") return { ok: true, out: (opts.changed ?? ["src/loop/prFlow.ts"]).join("\n") };
      if (args.includes("build") && opts.busyAfterBuild) busy = true;
      if (args.includes("build")) return { ok: opts.buildOk ?? true, out: opts.buildOk === false ? "error TS2322" : "" };
      return { ok: true, out: "" };
    }
  });
  return { restart, root, ran, logs, exits: () => exits, setBusy: (b: boolean) => (busy = b) };
}

describe("restarting the app to run newly pulled code", () => {
  it("installs, builds and exits when its own checkout moves and nothing is running", async () => {
    const h = harness();
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.ran).toEqual(["git rev-parse HEAD", "git diff --name-only aaaaaaa bbbbbbb", "pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("waits while a review or sweep runs", async () => {
    const h = harness({ busy: true });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBe("bbbbbbb");
    h.restart.stop();
  });

  it("builds once, then waits for a quiet moment without building again", async () => {
    const h = harness({ busyAfterBuild: true });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBe("bbbbbbb");
    h.setBusy(false);
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual(["pnpm install --frozen-lockfile", "pnpm --filter arcadia-web build"]);
    expect(h.exits()).toBe(1);
    h.restart.stop();
  });

  it("ignores a ref-only update that leaves the checked-out commit where it was", async () => {
    const h = harness();
    await h.restart.moved(h.root, "aaaaaaa", "ccccccc");
    expect(h.ran.filter((c) => c.startsWith("pnpm"))).toEqual([]);
    expect(h.restart.pending()).toBeNull();
    h.restart.stop();
  });

  it("ignores other checkouts and docs-only moves", async () => {
    const other = harness();
    await other.restart.moved(mkdtempSync(`${tmpdir()}/other-`), "a", "b");
    expect(other.ran).toEqual([]);
    const docs = harness({ changed: ["docs/loop.md", "README.md"] });
    await docs.restart.moved(docs.root, "a", "b");
    expect(docs.exits()).toBe(0);
    other.restart.stop();
    docs.restart.stop();
  });

  it("keeps the old app running when the build fails", async () => {
    const h = harness({ buildOk: false });
    await h.restart.moved(h.root, "aaaaaaa", "bbbbbbb");
    expect(h.exits()).toBe(0);
    expect(h.restart.pending()).toBeNull();
    expect(h.logs.at(-1)).toMatch(/not restarting; the build failed: error TS2322/);
    h.restart.stop();
  });

  it("restarts for code and dependencies, not docs", () => {
    expect(needsRestart(["apps/web/server/prFlow.ts"])).toBe(true);
    expect(needsRestart(["pnpm-lock.yaml"])).toBe(true);
    expect(needsRestart(["docs/loop.md", "AGENTS.md"])).toBe(false);
    expect(needsRestart(["apps/web/README.md"])).toBe(false);
  });
});
