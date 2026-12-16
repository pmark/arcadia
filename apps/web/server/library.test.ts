/**
 * The Library view (docs/design/library): each room lists every output,
 * newest first, from the workspace asset store's ledger; tapping one previews it.
 */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Persona } from "../src/contract/operator.ts";
import { newestFirst, outputsFromLinks, type LibraryItem, type LibraryView } from "../src/contract/outputs.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { href, parse } from "../src/client/router.ts";
import { fixtureLibrary } from "../src/client/library.ts";
import { viewsFor } from "../src/views/Project.tsx";
import { LibraryBody, LibraryRow, byDay } from "../src/views/Library.tsx";
import { createOutputLedger } from "./library.ts";
import { operatorAppHandler } from "./host.ts";

const people = [
  { id: "ellis", name: "Ellis", title: "Engineer" },
  { id: "iris", name: "Iris", title: "Designer" }
] as Persona[];
const NOW = new Date("2026-12-14T12:00:00");
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString();

async function get(opts: Parameters<typeof operatorAppHandler>[0], path: string) {
  const server = createServer(operatorAppHandler(opts));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1${path}`);
    return { status: res.status, body: (await res.json()) as unknown };
  } finally {
    server.close();
  }
}

describe("each room lists all outputs newest first from the asset store", () => {
  // A plain directory, not a checkout: the Library has no git to read.
  const dir = mkdtempSync(join(tmpdir(), "library-"));
  const ledger = createOutputLedger(dir);
  const [older] = outputsFromLinks(["https://github.com/acme/ppn/pull/12"], { project: "ppn", by: "ellis", at: at(30), task: "t1" });
  const [newest] = outputsFromLinks(["asset:ppn/qa/board.png"], { project: "ppn", by: "iris", at: at(1), task: "t2" });
  const [middle] = outputsFromLinks(["asset:ppn/reports/walk.md"], { project: "ppn", by: "ellis", at: at(5), task: "t3" });
  // Recorded out of time order: the list still reads newest first.
  ledger.record("ppn", "m1", [older]);
  ledger.record("ppn", "m3", [newest], "task:t2");
  ledger.record("ppn", "m2", [middle]);
  ledger.record("other", "x1", outputsFromLinks(["asset:other/a.png"], { project: "other", by: "ellis", at: at(0) }));
  const source = createFixtureSource();

  it("serves every output of the Project, newest first, with the message it came in", async () => {
    expect(existsSync(join(dir, ".git"))).toBe(false);
    const { status, body } = await get({ source, distDir: "/nonexistent-dist", library: ledger }, "/projects/ppn/library");
    expect(status).toBe(200);
    const view = body as LibraryView;
    expect(view.items.map((i) => [i.id, i.message])).toEqual([
      [newest.id, "m3"],
      [middle.id, "m2"],
      [older.id, "m1"]
    ]);
    expect(view.items[0]).toMatchObject({ kind: "picture", by: "iris", asset: "qa/board.png", thread: "task:t2" });
  });

  it("never shows another Project's outputs, and an empty store is an empty Library", async () => {
    const { body } = await get({ source, distDir: "/nonexistent-dist", library: ledger }, "/projects/numbertrek/library");
    expect((body as LibraryView).items).toEqual([]);
  });

  it("answers that it is off without a workspace asset store, and refuses a name that isn't a slug", async () => {
    expect((await get({ source, distDir: "/nonexistent-dist" }, "/projects/ppn/library")).status).toBe(503);
    expect((await get({ source, distDir: "/nonexistent-dist", library: ledger }, "/projects/..%2Fetc/library")).status).toBe(404);
  });

  it("orders newest first even when times tie or one is unreadable", () => {
    const rows = [
      { id: "a", at: at(2) },
      { id: "b", at: "not a time" },
      { id: "c", at: at(2) },
      { id: "d", at: at(1) }
    ];
    expect(newestFirst(rows).map((r) => r.id)).toEqual(["d", "c", "a", "b"]);
  });

  it("picks up a line appended after the last read (the ledger is the source)", async () => {
    writeFileSync(join(dir, "ppn", "library.jsonl"), "", { flag: "a" });
    const [later] = outputsFromLinks(["asset:ppn/qa/later.png"], { project: "ppn", by: "ellis", at: at(0), task: "t9" });
    ledger.record("ppn", "m9", [later]);
    const { body } = await get({ source, distDir: "/nonexistent-dist", library: ledger }, "/projects/ppn/library");
    expect((body as LibraryView).items[0].id).toBe(later.id);
  });
});

describe("the Library in the room's Views menu", () => {
  it("is a view of every room, with its own address", () => {
    expect(viewsFor(false)).toContain("library");
    expect(viewsFor(true)).toContain("library");
    expect(parse("#/p/ppn/library")).toEqual({ name: "project", slug: "ppn", tab: "library", sheet: null });
    expect(href({ name: "project", slug: "ppn", tab: "library", sheet: null })).toBe("#/p/ppn/library");
  });

  it("the fixtures' Library holds the fixture conversation's outputs, newest first", async () => {
    const view = (await fixtureLibrary().view("ppn"))!;
    expect(view.items.length).toBeGreaterThan(0);
    expect(view.items.every((i) => typeof i.message === "string")).toBe(true);
  });
});

const items: LibraryItem[] = [
  { ...outputsFromLinks(["asset:ppn/qa/board.png"], { project: "ppn", by: "iris", at: at(1), task: "t2" })[0], message: "m3" },
  { ...outputsFromLinks(["https://github.com/acme/ppn/pull/12"], { project: "ppn", by: "ellis", at: at(30), task: "t1" })[0], message: "m1" },
  { ...outputsFromLinks(["asset:ppn/qa/walk.mp4"], { project: "ppn", by: "ellis", at: at(31), task: "t1" })[0], message: "m1" }
];

/** Every element of a type in a tree, calling function components that have no hooks (LibraryBody). */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, type));
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.type === type) return [el];
  return find(el.props.children as ReactNode, type);
}

describe("the Library lists glyph, name, who and when", () => {
  const html = renderToStaticMarkup(createElement(LibraryBody, { slug: "ppn", people, items, open: null, onOpen: () => {}, now: NOW }));

  it("groups by day, newest first, each row a button with its full name", () => {
    expect(byDay(items, NOW).map((g) => g.day)).toEqual(["Today", "Yesterday"]);
    expect(html.indexOf(">Today<")).toBeLessThan(html.indexOf(">Yesterday<"));
    expect(html.match(/<button type="button" class="library-row"/g)).toHaveLength(3);
    expect(html).toMatch(/aria-label="board, picture by Iris, today [^"]+\. Opens a preview\."/);
    expect(html).toMatch(/aria-label="PR 12, pull request by Ellis, yesterday [^"]+\. Opens a preview\."/);
    expect(html).toContain('data-kind="picture"');
    expect(html).toContain('data-kind="pr"');
    expect(html).toContain("Iris · Picture");
    expect(html).not.toContain('role="dialog"');
  });

  it("says plainly when nothing has been made", () => {
    expect(renderToStaticMarkup(createElement(LibraryBody, { slug: "ppn", people, items: [], open: null, onOpen: () => {}, now: NOW }))).toContain("Nothing made yet.");
  });
});

describe("tapping an output previews it", () => {
  it("a row's tap opens that output", () => {
    const opened: (number | null)[] = [];
    const tree = LibraryBody({ slug: "ppn", people, items, open: null, onOpen: (i) => opened.push(i), now: NOW });
    const rows = find(tree, LibraryRow);
    expect(rows).toHaveLength(3);
    (rows[1].props.onOpen as () => void)();
    expect(opened).toEqual([1]);
    // The row's button calls it on click.
    const button = (LibraryRow as (p: unknown) => ReactElement<{ onClick: () => void }>)({ item: items[2], people, now: NOW, onOpen: () => opened.push(2) });
    button.props.onClick();
    expect(opened).toEqual([1, 2]);
  });

  it("a picture previews from the asset store, with its place in the list and Full size", () => {
    const html = renderToStaticMarkup(createElement(LibraryBody, { slug: "ppn", people, items, open: 0, onOpen: () => {}, now: NOW }));
    expect(html).toContain('role="dialog" aria-modal="true" aria-label="board, picture"');
    expect(html).toContain('<img src="/api/v1/assets/ppn/qa/board.png" alt="board"/>');
    expect(html).toContain('aria-live="polite">1 of 3</span>');
    expect(html).toContain('>Full size<span class="sr-only"> (opens in a new tab)</span></a>');
    expect(html).toContain("Iris, Designer");
  });

  it("a PR previews with Open on GitHub; a recording plays in the native player", () => {
    const pr = renderToStaticMarkup(createElement(LibraryBody, { slug: "ppn", people, items, open: 1, onOpen: () => {}, now: NOW }));
    expect(pr).toContain('aria-label="PR 12, pull request"');
    expect(pr).toContain('href="https://github.com/acme/ppn/pull/12" target="_blank" rel="noopener noreferrer">Open on GitHub<span class="sr-only"> (opens in a new tab)</span></a>');
    const rec = renderToStaticMarkup(createElement(LibraryBody, { slug: "ppn", people, items, open: 2, onOpen: () => {}, now: NOW }));
    expect(rec).toMatch(/<video class="output-preview" src="\/api\/v1\/assets\/ppn\/qa\/walk.mp4" controls="" preload="metadata"/);
  });
});
