import { describe, expect, it } from "vitest";
import { fetchPublic, publicAddress, type Getter } from "./publicFetch.ts";

/** A stand-in for the network: answers by address; records what it was asked to connect to. */
function web(pages: Record<string, { status?: number; location?: string; type?: string; body?: string; slow?: boolean }>) {
  const asked: string[] = [];
  const get: Getter = async (url, ip, signal) => {
    asked.push(`${url.href} @ ${ip}`);
    const p = pages[url.href] ?? { status: 404 };
    if (p.slow) await new Promise((_r, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    return { status: p.status ?? 200, location: p.location ?? null, type: p.type ?? "text/html", body: (async function* () { yield Buffer.from(p.body ?? ""); })(), close: () => undefined };
  };
  return { get, asked };
}
const names: Record<string, string[]> = { "example.com": ["93.184.216.34"], "shop.example": ["2606:4700::6810:84e5"], "sneaky.example": ["10.0.0.7"], "meta.example": ["169.254.169.254"], "loop6.example": ["::1"], "half.example": ["93.184.216.34", "192.168.1.20"] };
const resolve = async (host: string) => names[host] ?? [];

describe("reading another site's page", () => {
  it("tells public addresses from this computer's, private and link-local ones", () => {
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700::6810:84e5"]) expect(publicAddress(ip)).toBe(true);
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fe80::1%en0", "fc00::1", "fd12::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) expect(publicAddress(ip), ip).toBe(false);
  });

  it.each([
    ["https://127.0.0.1/", /this computer or a private network/],
    ["https://2130706433/", /127\.0\.0\.1 is this computer/],
    ["https://0x7f.1/", /127\.0\.0\.1 is this computer/],
    ["https://10.0.0.1/", /private network/],
    ["https://192.168.0.10/", /private network/],
    ["https://169.254.169.254/latest/meta-data/", /private network/],
    ["https://[::1]/", /::1 is this computer/],
    ["https://[fe80::1]/", /private network/],
    ["https://[::ffff:7f00:1]/", /private network/],
    ["https://localhost/", /isn't a public name/],
    ["https://printer.local/", /isn't a public name/],
    ["https://intranet/", /isn't a public name/],
    ["https://sneaky.example/", /points at 10\.0\.0\.7/],
    ["https://meta.example/", /points at 169\.254\.169\.254/],
    ["https://loop6.example/", /points at ::1/],
    ["https://half.example/", /points at 192\.168\.1\.20/]
  ])("refuses %s, by number or by name, before any connection", async (address, why) => {
    const { get, asked } = web({});
    await expect(fetchPublic(address, { resolve, get })).rejects.toThrow(why);
    expect(asked).toEqual([]);
  });

  it("reads only https on its usual port, without a name and password", async () => {
    const { get } = web({});
    await expect(fetchPublic("http://example.com/", { resolve, get })).rejects.toThrow(/isn't https/);
    await expect(fetchPublic("https://example.com:8443/", { resolve, get })).rejects.toThrow(/usual https port/);
    await expect(fetchPublic("https://me:pw@example.com/", { resolve, get })).rejects.toThrow(/name and password/);
  });

  it("checks every redirect again, and connects only to the address it checked", async () => {
    const pages = { "https://example.com/a": { status: 302, location: "/b" }, "https://example.com/b": { status: 301, location: "https://shop.example/c" }, "https://shop.example/c": { body: "<title>Shop</title>" } };
    const ok = web(pages);
    const got = await fetchPublic("https://example.com/a", { resolve, get: ok.get });
    expect(got.url).toBe("https://shop.example/c");
    expect(ok.asked).toEqual(["https://example.com/a @ 93.184.216.34", "https://example.com/b @ 93.184.216.34", "https://shop.example/c @ 2606:4700::6810:84e5"]);
    for (const [to, why] of [["https://127.0.0.1/admin", /this computer/], ["https://sneaky.example/", /points at 10\.0\.0\.7/], ["http://example.com/", /isn't https/], ["https://[fe80::1]/", /private network/]] as const) {
      const bad = web({ "https://example.com/go": { status: 302, location: to } });
      await expect(fetchPublic("https://example.com/go", { resolve, get: bad.get })).rejects.toThrow(why);
      expect(bad.asked).toEqual(["https://example.com/go @ 93.184.216.34"]);
    }
    const loop = web({ "https://example.com/r": { status: 302, location: "/r" } });
    await expect(fetchPublic("https://example.com/r", { resolve, get: loop.get })).rejects.toThrow(/too many redirects/);
  });

  it("stops at the size limit and the time limit", async () => {
    const { get } = web({ "https://example.com/big": { body: "x".repeat(5000) }, "https://example.com/slow": { slow: true } });
    await expect(fetchPublic("https://example.com/big", { resolve, get, maxBytes: 1000 })).rejects.toThrow(/larger than 1 kB/);
    await expect(fetchPublic("https://example.com/slow", { resolve, get, timeoutMs: 50 })).rejects.toThrow(/longer than 0 seconds|took longer/);
  });
});
