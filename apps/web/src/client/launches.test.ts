import { afterEach, describe, expect, it, vi } from "vitest";
import { PR_FLOW_OFF, type FlowPr, type PrActInput, type PrActResult } from "../contract/prFlow.ts";
import { groundedWords, sequenceWords, withLaunches } from "../views/launching.ts";
import type { World } from "../views/world.ts";
import { forgetLaunches, hearLanded, startLaunches, underWay, useLaunches, type Launch } from "./launches.ts";
import { httpPrFlow } from "./prFlow.ts";

// The store without React: the hook hands over the snapshot.
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
const now = () => useLaunches();
const states = () => now().map(({ pr, state }) => [pr.number, state]);

const pr = (number: number) => ({ repo: "maker/shop", number, title: `Finished change ${number}`, headSha: `sha${number}`, project: "shop" }) as FlowPr;
const landed = (...numbers: number[]) => ({ ...PR_FLOW_OFF, landed: numbers.map((number) => ({ repo: "maker/shop", number, title: "", project: "shop", at: "2026-12-27T00:00:00Z" })) });
const said = (ok: boolean, line: string, ...numbers: number[]): PrActResult => ({ ok, line, view: landed(...numbers) });

afterEach(() => {
  vi.unstubAllGlobals();
  hearLanded(landed(...now().map(({ pr: { number } }) => number)));
  forgetLaunches();
});

describe("approved merges", () => {
  it("sends them one after another, and launches only what the host lists as merged", async () => {
    const answers = [said(true, "", 1), said(true, "Asked GitHub to merge it."), said(false, "It clashes with a newer change.")];
    let open = 0;
    const act = vi.fn(async (_: PrActInput) => {
      expect(++open).toBe(1);
      await Promise.resolve();
      open--;
      return answers.shift()!;
    });
    await startLaunches([pr(1), pr(2), pr(3)], act, () => {});
    expect(act.mock.calls.map(([{ number, headSha }]) => [number, headSha])).toEqual([[1, "sha1"], [2, "sha2"], [3, "sha3"]]);
    expect(states()).toEqual([[1, "launched"], [2, "waiting"], [3, "held"]]);
    hearLanded(landed(1, 2));
    expect(states()).toEqual([[1, "launched"], [2, "launched"], [3, "held"]]);
    forgetLaunches();
    expect(now()).toEqual([]);
  });

  it("goes on after one that got no answer, and takes no answer for a no", async () => {
    const act = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(said(true, "", 2));
    await startLaunches([pr(1), pr(2)], act, () => {});
    expect(states()).toEqual([[1, "waiting"], [2, "launched"]]);
  });

  it("reports a host refusal as held and keeps the reason", async () => {
    const line = "The PR flow is off on this host";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "unavailable", message: line }, { status: 503 })));
    const client = httpPrFlow();
    await startLaunches([pr(1)], (input) => client.act(input), () => {});
    expect(now()).toMatchObject([{ state: "held", line }]);
    expect(groundedWords(now(), [], { prs: [], canFix: false })?.lines[0]).toContain(`Merge refused. ${line}`);
  });

  it("still waits for confirmation after a temporary HTTP failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "rate_limit", message: "Too many requests" }, { status: 429 })));
    const client = httpPrFlow();
    await startLaunches([pr(1)], (input) => client.act(input), () => {});
    expect(now()).toMatchObject([{ state: "waiting" }]);
  });

  it("never sends one twice while it is under way, and adds later ones to the same line", async () => {
    let free = () => {};
    const act = vi.fn(async ({ number }: PrActInput) => {
      if (number === 1) await new Promise<void>((resolve) => (free = resolve));
      return said(true, "", number!);
    });
    const first = startLaunches([pr(1)], act, () => {});
    await startLaunches([pr(1), pr(2)], act, () => {});
    expect([act.mock.calls.length, now().filter(underWay).length]).toEqual([1, 2]);
    free();
    await first;
    expect(states()).toEqual([[1, "launched"], [2, "launched"]]);
    expect(act).toHaveBeenCalledTimes(2);
  });
});

describe("launches in the scene", () => {
  const launch = (number: number, state: Launch["state"], line = ""): Launch => ({ key: `maker/shop#${number}`, pr: pr(number), state, line });
  const pad = (...numbers: number[]) => ({ ready: numbers.map((number) => ({ key: `maker/shop#${number}`, title: `Finished change ${number}` })), landed: [] });
  const world = { pad: pad(), rovers: [{ slug: "shop", pad: pad(1, 2) }] } as unknown as World;

  it("keeps every approved rocket standing with how its merge goes, also after the host drops it", () => {
    const [shop] = withLaunches(world, [launch(1, "sending"), launch(3, "held")], []).rovers;
    expect(shop.pad.ready.map(({ key, phase }) => [key.split("#")[1], phase])).toEqual([["1", "go"], ["3", "held"], ["2", undefined]]);
    expect(withLaunches(world, [launch(1, "launched")], [])).toBe(world);
  });

  it("says what stayed down, once the rest is done", () => {
    const all = [launch(1, "launched"), launch(2, "waiting"), launch(3, "held", "It clashes with a newer change.")];
    expect(sequenceWords(all)).toBe("1 of 3 merged. 1 waiting for GitHub. 1 refused.");
    expect(groundedWords([...all, launch(4, "queued")], [], { prs: [], canFix: true })).toBeNull();
    expect(groundedWords([launch(1, "launched")], [], { prs: [], canFix: true })).toBeNull();
    expect(groundedWords(all, [], { prs: [], canFix: true })).toMatchObject({ title: "2 changes didn't launch.", lines: ["“Finished change 2”: GitHub hasn't confirmed it. If it does, it launches by itself.", "“Finished change 3”: Merge refused. It clashes with a newer change. It's no longer on Arcadia's list of open changes."] });
  });

  it("names who has a change that didn't launch, and offers a next move only when nobody has it", () => {
    const now = (over: Partial<FlowPr>, canFix = true) => {
      const said = groundedWords([launch(3, "held", "It clashes with a newer change.")], [], { prs: [{ ...pr(3), stage: "needs-fix", owner: "ellis", move: "fix", ...over }], canFix })!;
      return [said.lines[0].replace("Merge refused. It clashes with a newer change. ", ""), said.again.length, said.fix.length];
    };
    expect(now({ stage: "ready", owner: "operator", move: "merge" })).toEqual(["You can try it again.", 1, 0]);
    expect(now({})).toEqual(["Nobody is on it yet. An agent can fix it.", 0, 1]);
    expect(now({}, false)).toEqual(["It needs a fix, and agents can't be started from this app right now.", 0, 0]);
    expect(now({ move: "wait", fixing: true })).toEqual(["An agent is fixing it. It comes back here when it's ready.", 0, 0]);
    expect(now({ stage: "reviewing", owner: "sage", move: "wait" })).toEqual(["Arcadia is checking it again. It comes back here when it's ready.", 0, 0]);
  });
});
