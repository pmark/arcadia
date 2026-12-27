// Your site's Preview in a real browser, served by the Operator app's own handler on 127.0.0.1: every page
// has an opaque origin and can't call the operator API; a piece saves only while its page is open and its
// shell says so; a piece with embedding off still plays. Nothing is published.
import { expect, test, type Frame, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { copyTemplate, createLab } from "../../apps/web/server/lab.ts";
import { operatorAppHandler } from "../../apps/web/server/host.ts";
import type { OperatorSource } from "../../apps/web/src/contract/operator.ts";

const REPO = path.resolve(import.meta.dirname, "../..");
const PIECE = `<!doctype html><meta charset="utf-8"><output id="count">…</output><button id="more" type="button">More</button><p id="note"></p>
<script src="../_lab/lab.js"></script>
<script>
  const show = async () => (document.getElementById("count").textContent = String((await lab.get("count")) ?? 0));
  document.getElementById("more").addEventListener("click", async () => {
    try { await lab.set("count", ((await lab.get("count")) ?? 0) + 1); document.getElementById("note").textContent = "saved"; }
    catch (error) { document.getElementById("note").textContent = "not saved: " + error.message; }
    await show();
  });
  show();
</script>`;

let server: Server;
let at = "";
let href = "";

test.beforeAll(async () => {
  const lab = path.join(mkdtempSync(path.join(tmpdir(), "lab-preview-")), "lab");
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(lab, file)), { recursive: true });
    writeFileSync(path.join(lab, file), body);
  };
  put("site/site.json", JSON.stringify({ version: 1, name: "Lab", pieces: [{ id: "saver", shown: true }, { id: "quiet", shown: true, embed: false }] }));
  for (const id of ["saver", "quiet"]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title: id }));
    put(`experiments/${id}/index.html`, PIECE);
  }
  copyTemplate(path.join(REPO, "templates/lab"), lab);
  const source = { portfolio: async () => ({ projects: [{ slug: "lab", title: "Lab" }] }), project: async () => ({ slug: "lab", title: "Lab", repoPath: lab, tasks: [] }) } as unknown as OperatorSource;
  const labApi = createLab({ source, stateDir: mkdtempSync(path.join(tmpdir(), "lab-preview-state-")), env: { ARCADIA_LAB_SITE: "1" } });
  server = createServer(operatorAppHandler({ source, lab: labApi, distDir: mkdtempSync(path.join(tmpdir(), "lab-preview-dist-")) }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  href = (await labApi.sitePreview()).href!;
});

test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function pieceFrame(page: Page, id: string): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().endsWith(`/pieces/${id}/`))).toBe(true);
  return page.frames().find((f) => f.url().endsWith(`/pieces/${id}/`))!;
}

test("the preview's pages have an opaque origin and the operator API refuses them", async ({ page }) => {
  await page.goto(`${at}${href}`);
  await expect(page.getByRole("link", { name: "saver" }).first()).toBeVisible();
  expect(await page.evaluate(() => self.origin)).toBe("null");
  expect(await page.evaluate(() => { try { return String(localStorage.length); } catch { return "blocked"; } })).toBe("blocked");
  const asked = await page.evaluate(async (api) => { try { return String((await fetch(api)).status); } catch { return "refused"; } }, `${at}/api/v1/lab`);
  expect(asked).toBe("refused");
});

test("a piece saves only while its page is open, and the shell says so; a piece with embedding off still plays", async ({ page }) => {
  await page.goto(`${at}${href}play/saver/`);
  await expect(page.getByRole("status")).toHaveText("Preview: what this piece saves lasts only while this page is open.");
  let frame = await pieceFrame(page, "saver");
  await expect(frame.locator("#count")).toHaveText("0");
  await frame.locator("#more").click();
  await expect(frame.locator("#note")).toHaveText("saved");
  await expect(frame.locator("#count")).toHaveText("1");
  await page.reload();
  frame = await pieceFrame(page, "saver");
  await expect(frame.locator("#count")).toHaveText("0");
  await page.goto(`${at}${href}quiet/`);
  await page.getByRole("link", { name: "Play quiet" }).click();
  const quiet = await pieceFrame(page, "quiet");
  await expect(quiet.locator("#count")).toHaveText("0");
  await quiet.locator("#more").click();
  await expect(quiet.locator("#count")).toHaveText("1");
  await page.screenshot({ path: "test-results/lab-site-preview/quiet-in-preview.png" });
});
