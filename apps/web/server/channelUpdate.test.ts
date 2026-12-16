import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createChannelUpdate } from "./channelUpdate.ts";

function harness(answers: Record<string, string | null> = {}, waiting: string[] = [], bad?: string) {
  const file = join(mkdtempSync(`${tmpdir()}/channel-`), "bad-update");
  if (bad) writeFileSync(file, `${bad}\n`);
  let exits = 0;
  let busy = waiting;
  const known: Record<string, string | null> = { "symbolic-ref": "beta", status: "", fetch: "", "rev-parse --verify": "new", "rev-parse HEAD": "old", "merge-base": "", "rev-list": "3", ...answers };
  const update = createChannelUpdate({
    root: "/r",
    channel: "beta",
    running: "old",
    waitingOn: () => busy,
    badUpdateFile: file,
    exit: () => void (exits += 1),
    log: () => {},
    lookEveryMs: 3_600_000,
    idleCheckMs: 5,
    git: async (args) => {
      const out = known[`${args[0]} ${args[1]}`] ?? known[args[0]] ?? null;
      const refused = known[`${args[0]} ${args[1]}`] === null || (known[args[0]] === null && known[`${args[0]} ${args[1]}`] === undefined);
      return { ok: !refused, out: out ?? "", err: "" };
    }
  });
  return { update, file, exits: () => exits, quiet: () => (busy = []) };
}
const tick = () => new Promise((r) => setTimeout(r, 40));

describe("an installed app following its release channel", () => {
  it("asks to be restarted once a newer version is promoted, and only once", async () => {
    const h = harness();
    await h.update.look();
    await tick();
    expect(h.exits()).toBe(1);
    expect(await h.update.view()).toMatchObject({ on: true, running: "old", latest: "new", behind: 3, state: "restarting" });
    h.update.stop();
  });

  it("waits for running work, and says what it waits for", async () => {
    const h = harness({}, ["a review"]);
    await h.update.look();
    await tick();
    expect(h.exits()).toBe(0);
    expect(await h.update.view()).toMatchObject({ state: "waiting", waitingOn: ["a review"] });
    h.quiet();
    await tick();
    expect(h.exits()).toBe(1);
    h.update.stop();
  });

  it("tries a version that didn't build again after a day", async () => {
    const h = harness({}, [], "new");
    const old = Date.now() / 1000 - 25 * 3600;
    utimesSync(h.file, old, old);
    await h.update.look();
    await tick();
    expect(h.exits()).toBe(1);
    h.update.stop();
  });

  it.each([
    ["it is already the newest", { "rev-parse --verify": "old" }, undefined, "current"],
    ["GitHub can't be reached", { fetch: null }, undefined, "current"],
    ["the checkout is on another branch", { "symbolic-ref": "mine" }, undefined, "failed"],
    ["the checkout has local changes", { status: " M src/cli.ts" }, undefined, "failed"],
    ["the checkout has its own commits", { "merge-base": null }, undefined, "failed"],
    ["that version didn't build before", {}, "new", "failed"]
  ])("never restarts when %s", async (_why, answers, bad, state) => {
    const h = harness(answers, [], bad);
    await h.update.look();
    await tick();
    expect(h.exits()).toBe(0);
    expect((await h.update.view()).state).toBe(state);
    h.update.stop();
  });
});
