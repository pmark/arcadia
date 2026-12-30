import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import type { CustomerPage } from "../src/loop/customerPages.js";
import type { RenewalReader } from "../src/loop/productRenewal.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const home = "https://garden.example.com/";
const buy = "https://garden.example.com/buy";
const checkout = "https://pay.example.com/checkout?a=1&b=2";
const app = async () => null;
const pages: CustomerPage[] = [
  { label: "Contact", url: `${home}contact`, text: "Contact us", domain: "example.com" },
  { label: "Buy", url: buy, text: "Buy now", link: checkout, domain: "example.com" },
  { label: "Start", url: `${home}start`, link: `${home}welcome`, domain: "example.com" }
];

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-customer-pages-"));
  dirs.push(dir);
  const repoPath = join(dir, "garden");
  mkdirSync(repoPath);
  let now: Date;
  const at = (minutes: number) => { now = new Date(Date.UTC(2026, 11, 29, 12, minutes)); };
  at(0);
  const reopen = () => new LoopApi(join(dir, "state"), {}, () => now);
  const api = reopen();
  api.registerProject({ slug: "garden", title: "Garden", repoPath });
  api.updateSettings("garden", { customerPages: pages, releases: [{ kind: "site", url: home, version: "build=(\\d+)" }] });
  let version = 1;
  let broken = false;
  let internet = true;
  const site = vi.fn(async (url: string) => {
    const body = url === home ? `<title>Garden</title> build=${version}`
      : url === buy ? `<h1>Buy&nbsp;now</h1>${broken ? `<script>"<a href='${checkout}'>fake</a>"</script>` : `<a href="${checkout.replace("&", "&amp;")}">Checkout</a>`}<form action="/pay"></form>`
      : url === `${home}contact` ? "<h1>Contact <span>us</span></h1><form action='/contact'></form>"
      : url === `${home}start` ? "<a href='./welcome'>Start</a>"
      : internet ? "<title>Example Domain</title>" : "";
    return { status: 200, body };
  });
  return { api, at, reopen, site, change: (next: number) => { version = next; }, breakBuy: (value: boolean) => { broken = value; }, control: (value: boolean) => { internet = value; } };
}

it("persists public page assertions and only reads configured pages, never the expected destinations", async () => {
  const { api, reopen, site } = setup();
  expect(reopen().getProject("garden").settings.customerPages).toEqual(pages);
  expect(() => api.updateSettings("garden", { customerPages: [{ ...pages[0], url: "https://localhost/contact" }] })).toThrow(/public HTTPS/);
  expect(() => api.updateSettings("garden", { customerPages: [{ ...pages[0], text: undefined }] })).toThrow(/expected text or a link/);
  await reopen().checkProductHealth({ app, site });
  expect(site.mock.calls.map(([url]) => url).sort()).toEqual([home, ...pages.map(({ url }) => url)].sort());
  expect(reopen().releaseWeeks().customerPages[0].pages.map(({ last }) => last?.problem)).toEqual([null, null, null]);
  api.updateSettings("garden", { customerPages: [{ ...pages[0], text: "New contact text" }] });
  expect(reopen().releaseWeeks().customerPages[0].pages[0].last).toBeNull();
});

it("checks each new release immediately once and keeps its result separate from outage confirmation", async () => {
  const { api, reopen, at, site, change, breakBuy } = setup();
  await api.checkReleases({ app, site });
  change(2);
  breakBuy(true);
  at(5);
  await api.checkReleases({ app, site });
  expect(site.mock.calls.filter(([url]) => url === buy)).toHaveLength(0);
  at(10);
  await Promise.all([api.checkReleases({ app, site }), reopen().checkReleases({ app, site })]);
  await reopen().checkReleases({ app, site });
  expect(site.mock.calls.filter(([url]) => url === buy)).toHaveLength(1);
  expect(reopen().productHealth().checks).toEqual({});
  expect(reopen().releaseWeeks().weeks[0].products[0].releases[0].health).toEqual({ at: "2026-12-29T12:10:00.000Z", failures: [
    { label: `Buy (${buy})`, reason: `Expected link is missing: ${checkout}` }
  ] });
  change(3);
  breakBuy(false);
  at(15);
  await api.checkReleases({ app, site });
  at(20);
  await api.checkReleases({ app, site });
  expect(reopen().releaseWeeks().weeks[0].products[0].releases.map(({ version, health }) => [version, health?.failures.length])).toEqual([["3", 0], ["2", 1]]);
});

it("keeps a missed read quiet and uses the existing control, streak and recovery rules for customer pages", async () => {
  const { api, at, site, breakBuy, control } = setup();
  const read = () => api.checkProductHealth({ app, site });
  const outages = () => api.listCards().filter(({ kind }) => kind === "product-outage");
  breakBuy(true);
  await read();
  expect(outages()).toHaveLength(0);
  at(5);
  control(false);
  await read();
  control(true);
  for (const minute of [10, 15]) { at(minute); await read(); }
  expect(outages()).toHaveLength(0);
  at(20);
  await read();
  expect(outages()).toHaveLength(1);
  expect(outages()[0]).toMatchObject({ answer: null, links: [buy], outageSince: "2026-12-29T12:10:00.000Z" });
  breakBuy(false);
  at(25);
  await read();
  expect(outages()).toHaveLength(1);
  expect(outages()[0].answer?.by).toBe("arcadia");
});

it("raises one renewal request per approaching expiry across checks and restarts", async () => {
  const { api, reopen, at, site } = setup();
  const renewal = vi.fn<RenewalReader>(async (kind) => kind === "certificate" ? "2027-01-10" : "2027-01-22");
  await api.checkProductHealth({ app, site, renewal });
  at(5);
  await reopen().checkProductHealth({ app, site, renewal });
  expect(renewal.mock.calls).toEqual([["certificate", "garden.example.com"], ["domain", "example.com"]]);
  at(1440);
  await reopen().checkProductHealth({ app, site, renewal });
  expect(renewal).toHaveBeenCalledTimes(4);
  expect(reopen().listCards().map(({ kind, questionKey }) => [kind, questionKey]).sort()).toEqual([
    ["needs-you", "renewal:certificate:garden.example.com:2027-01-10T00:00:00.000Z"],
    ["needs-you", "renewal:domain:example.com:2027-01-22T00:00:00.000Z"]
  ]);
  renewal.mockResolvedValue("2027-07-01");
  at(2880);
  await reopen().checkProductHealth({ app, site, renewal });
  expect(reopen().listCards().map(({ answer }) => answer?.by)).toEqual(["arcadia", "arcadia"]);
});
