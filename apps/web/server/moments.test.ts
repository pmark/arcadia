/**
 * REQ-11 claims over HTTP (contract/moments.ts): the host, not the asking
 * screen, says whether it is the paired big screen and whether that screen is
 * connected. Presence only makes others wait; it is never a claim.
 */
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createFixtureSource } from "../src/fixtures/source.ts";
import type { MomentClaimContext, MomentClaimRequest } from "../src/contract/moments.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import { operatorAppHandler } from "./host.ts";
import type { SessionHub } from "./session.ts";

const pair = { id: "pair-1", stage: { device: "stage-1", name: "Mac" }, remote: { device: "phone-1", name: "iPhone" }, since: "2026-12-21T18:00:00Z" };

async function withHost(session: Partial<SessionHub> | undefined, source: OperatorSource, fn: (post: (body: unknown) => Promise<{ status: number; body: unknown }>) => Promise<void>) {
  const server = createServer(operatorAppHandler({ source, session: session as SessionHub | undefined, distDir: "/nonexistent-dist" }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const post = (body: unknown) => new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: "/api/v1/moments/claim", headers: { "content-type": "application/json" } }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
  try {
    await fn(post);
  } finally {
    server.close();
  }
}

function recording() {
  const seen: Array<{ input: MomentClaimRequest; context?: MomentClaimContext }> = [];
  const source = createFixtureSource();
  source.claimMoment = async (input, context) => {
    seen.push({ input, context });
    return { status: "recap-only", win: input.win, reason: "claimed" };
  };
  return { source, seen };
}

describe("moment claims over HTTP", () => {
  it("takes pairing and presence from the hub, ignoring anything the screen says about them", async () => {
    const { source, seen } = recording();
    let present = ["stage-1", "phone-1"];
    const hub: Partial<SessionHub> = { pairs: () => [pair], devices: () => present.map((id) => ({ id, role: "stage" as const, since: pair.since })) };
    await withHost(hub, source, async (post) => {
      const claim = { project: "arcadia", win: "w1", eligible: true, preferred: true, preferredPresent: false };
      expect((await post({ ...claim, device: "phone-1" })).status).toBe(200);
      expect((await post({ ...claim, device: "stage-1" })).status).toBe(200);
      present = ["phone-1"];
      expect((await post({ ...claim, device: "phone-1" })).status).toBe(200);
    });
    expect(seen.map((s) => s.context)).toEqual([
      { preferred: false, preferredPresent: true },
      { preferred: true, preferredPresent: false },
      { preferred: false, preferredPresent: false }
    ]);
    expect(seen[0].input).toEqual({ project: "arcadia", win: "w1", device: "phone-1", eligible: true });
  });

  it("answers recap-only where the host cannot claim, and refuses bad input", async () => {
    await withHost(undefined, createFixtureSource(), async (post) => {
      expect(await post({ project: "arcadia", win: "w1", device: "desk", eligible: true }))
        .toEqual({ status: 200, body: { status: "recap-only", win: "w1", reason: "unavailable" } });
      expect((await post({ project: "arcadia", win: "w1", device: "desk" })).status).toBe(400);
    });
  });
});
