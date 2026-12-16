/**
 * Outputs on messages (docs/design/library): workers and Rowan attach them,
 * they are kept in the workspace asset store's Library ledger, and the room
 * draws them under the message.
 */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ConversationMessage, LoopTask, Persona } from "../src/contract/operator.ts";
import { readCoordinatorEvents, type CoordinatorEvent } from "../src/contract/coordinator.ts";
import { assetRefsIn, outputsFromLinks, type Output } from "../src/contract/outputs.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { OutputsPart } from "../src/components/Outputs.tsx";
import { createCoordinatorChat, type CoordinatorRuntime } from "./coordinator.ts";
import { createOutputLedger } from "./library.ts";
import { endingReport } from "./taskReports.ts";
import { operatorAppHandler } from "./host.ts";

const people = [
  { id: "ellis", name: "Ellis" },
  { id: "rowan", name: "Rowan" }
] as Persona[];
const PR = "https://github.com/acme/ppn/pull/12";
const AT = "2026-12-13T16:12:00-08:00";

describe("outputs from what a worker names", () => {
  it("classes a PR, this Project's assets by extension and folder, and other web links; skips issues, CI and other Projects", () => {
    const outputs = outputsFromLinks(
      [
        `${PR}/files`,
        PR,
        "asset:ppn/qa/velocity-on-a-phone.png",
        "asset:ppn/qa/walk.mp4",
        "asset:ppn/design/library/README.md",
        "asset:ppn/reports/qa-walk.md",
        "asset:other/qa/x.png",
        "asset:ppn/../etc/passwd.png",
        "https://github.com/acme/ppn/issues/3",
        "https://github.com/acme/ppn/actions/runs/9",
        "https://claude.ai/public/artifact/abc",
        "file:///etc/passwd",
        "not a link"
      ],
      { project: "ppn", by: "ellis", at: AT, task: "t1" }
    );
    expect(outputs.map((o) => [o.kind, o.title, o.url ?? o.asset])).toEqual([
      ["pr", "PR 12", PR],
      ["picture", "velocity on a phone", "qa/velocity-on-a-phone.png"],
      ["recording", "walk", "qa/walk.mp4"],
      ["design", "README", "design/library/README.md"],
      ["report", "qa walk", "reports/qa-walk.md"],
      ["file", "abc", "https://claude.ai/public/artifact/abc"]
    ]);
    expect(outputs.every((o) => o.by === "ellis" && o.at === AT && o.task === "t1" && /^out_[0-9a-f]{16}$/.test(o.id))).toBe(true);
    // Stable: the same link from the same task is the same output.
    expect(outputsFromLinks([PR], { project: "ppn", by: "ellis", at: "later", task: "t1" })[0].id).toBe(outputs[0].id);
  });

  it("keeps a link with malformed percent-encoding instead of throwing", () => {
    const outputs = outputsFromLinks(["https://example.com/files/%E0%A4%A", "https://example.com/files/r%C3%A9sum%C3%A9.pdf"], { project: "ppn", by: "ellis", at: AT, task: "t1" });
    expect(outputs.map((o) => [o.kind, o.url])).toEqual([
      ["file", "https://example.com/files/%E0%A4%A"],
      ["file", "https://example.com/files/r%C3%A9sum%C3%A9.pdf"]
    ]);
    expect(outputs[1].title).toContain("résumé");
  });

  it("finds asset refs in words, trailing punctuation aside", () => {
    expect(assetRefsIn("Here it is: asset:ppn/qa/shot.png. And asset:ppn/qa/shot.png again, and asset:lab/x.png.", "ppn")).toEqual(["qa/shot.png"]);
  });
});

describe("the Library ledger in the workspace asset store", () => {
  it("appends each output once, with its message and thread, and skips unsafe lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "assets-"));
    const ledger = createOutputLedger(dir);
    const outputs = outputsFromLinks([PR, "asset:ppn/qa/a.png"], { project: "ppn", by: "ellis", at: AT, task: "t1" });
    expect(ledger.record("ppn", "m1", outputs, "task:t1")).toHaveLength(2);
    expect(ledger.record("ppn", "m2", outputs)).toHaveLength(0);
    const file = join(dir, "ppn", "library.jsonl");
    writeFileSync(file, `${readFileSync(file, "utf8")}{"id":"bad","message":"m","title":"x","asset":"../x.png"}\n{torn`, "utf8");
    expect(ledger.read("ppn").map((l) => [l.kind, l.message, l.thread])).toEqual([
      ["pr", "m1", "task:t1"],
      ["picture", "m1", "task:t1"]
    ]);
    expect(() => ledger.record("../x", "m", outputs)).toThrow(/slug/);
  });
});

function endedTask(links: string[]): LoopTask {
  return {
    id: "t1",
    planId: "talk",
    title: "Velocity view",
    acceptance: ["It shows"],
    persona: "ellis",
    status: "needs-you",
    dependsOn: [],
    order: 1,
    attempts: [{ id: "a1", persona: "ellis", startedAt: "2026-12-13T23:00:00Z", endedAt: "2026-12-14T00:12:00Z", outcome: "done", summary: "Done.", links }],
    openCardId: null
  };
}

describe("workers and Rowan attach outputs to messages", () => {
  it("a worker's ending report carries its outputs, made by the worker", () => {
    const t = endedTask([PR, "asset:ppn/qa/velocity.png"]);
    const report = endingReport(t, t.attempts[0], [], people, "ppn");
    const part = report.parts?.find((p) => p.kind === "outputs");
    expect(part).toMatchObject({ kind: "outputs", items: [{ kind: "pr", by: "ellis", task: "t1", at: "2026-12-14T00:12:00Z" }, { kind: "picture", asset: "qa/velocity.png", by: "ellis" }] });
    // A worker that delivered nothing adds no part.
    expect(endingReport(endedTask([]), endedTask([]).attempts[0], [], people, "ppn").parts?.some((p) => p.kind === "outputs")).toBe(false);
  });

  it("Rowan's report message carries the worker's outputs and the pictures Rowan cites, and both go into the ledger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "assets-"));
    const log: ConversationMessage[] = [];
    const runtime: CoordinatorRuntime = {
      async *turn() {
        yield { kind: "done", text: "Ellis finished; the screenshot is asset:ppn/qa/velocity.png and my check is asset:ppn/qa/rowan-check.png." };
      }
    };
    const chat = createCoordinatorChat({ source: createFixtureSource(), log: { append: (m) => void log.push(m) }, runtime, outputs: createOutputLedger(dir) });
    const t = endedTask([PR, "asset:ppn/qa/velocity.png"]);
    expect(await chat.report("ppn", endingReport(t, t.attempts[0], [], people, "ppn"))).toBe("reported");
    const message = log.at(-1)!;
    const parts = message.parts.filter((p) => p.kind === "outputs");
    expect(parts).toHaveLength(1);
    const items = (parts[0] as { items: Output[] }).items;
    expect(items.map((o) => [o.kind, o.by, o.url ?? o.asset])).toEqual([
      ["pr", "ellis", PR],
      ["picture", "ellis", "qa/velocity.png"],
      ["picture", "rowan", "qa/rowan-check.png"]
    ]);
    const lines = createOutputLedger(dir).read("ppn");
    expect(lines.map((l) => [l.id, l.message, l.thread])).toEqual(items.map((o) => [o.id, message.id, "task:t1"]));
  });

  it("Rowan's own chat reply carries the assets it cites as its outputs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "assets-"));
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (f) => (append = f) });
    const runtime: CoordinatorRuntime = {
      async *turn() {
        yield { kind: "done", text: "Here is the board now: asset:ppn/chat/board.png" };
      }
    };
    const coordinator = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime, outputs: createOutputLedger(dir) });
    const server = createServer(operatorAppHandler({ source, coordinator, distDir: "/nonexistent-dist" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/projects/ppn/conversation/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Show me the board" }) });
      const events: CoordinatorEvent[] = [];
      for await (const ev of readCoordinatorEvents(res.body!)) events.push(ev);
      const reply = events.find((ev) => ev.kind === "reply");
      expect(reply && reply.kind === "reply" && reply.message.parts.find((p) => p.kind === "outputs")).toMatchObject({ items: [{ kind: "picture", by: "rowan", asset: "chat/board.png", title: "board" }] });
      expect(createOutputLedger(dir).read("ppn")).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});

describe("outputs show under the message", () => {
  const items = outputsFromLinks([PR, "asset:ppn/qa/velocity-on-a-phone.png", "asset:ppn/reports/qa-walk.md", "asset:ppn/design/look.md", "https://claude.ai/public/artifact/abc"], { project: "ppn", by: "ellis", at: new Date().toISOString(), task: "t1" });
  const html = renderToStaticMarkup(createElement(OutputsPart, { items, project: "ppn", people }));

  it("draws a titled list of at most three rows, then how many more are in the Library", () => {
    expect(html).toMatch(/^<section class="outputs" aria-label="Outputs, 5">/);
    expect(html).toContain("Outputs · 5");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain("2 more in the Library");
  });

  it("names each row in full and opens it: a PR on GitHub, a picture from the asset store with its own thumbnail", () => {
    expect(html).toMatch(new RegExp(`<a class="output-row" href="${PR}" target="_blank" rel="noopener noreferrer" aria-label="PR 12, pull request by Ellis, today [^"]+\\. Opens in a new tab\\.">`));
    expect(html).toContain('href="/api/v1/assets/ppn/qa/velocity-on-a-phone.png"');
    expect(html).toContain('<img src="/api/v1/assets/ppn/qa/velocity-on-a-phone.png" alt="" loading="lazy"/>');
    // A report's Markdown is served as text by the asset route, so its row opens it.
    expect(html).toMatch(/<a class="output-row" href="\/api\/v1\/assets\/ppn\/reports\/qa-walk.md" target="_blank" rel="noopener noreferrer" aria-label="qa walk, report by Ellis, today [^"]+\. Opens in a new tab\.">/);
    expect(html).toContain('data-kind="report"');
  });

  it("draws nothing for an empty list", () => {
    expect(renderToStaticMarkup(createElement(OutputsPart, { items: [], project: "ppn", people }))).toBe("");
  });
});
