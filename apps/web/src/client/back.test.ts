/**
 * Back (client/back.ts, components/BackButton.tsx): one test per acceptance
 * criterion of "Add a Back button that returns to the previous view".
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { arrive, backTarget, placeName, showsBack, unsavedText } from "./back.ts";
import { href, parse } from "./router.ts";
import { BackButton, backLabel } from "../components/BackButton.tsx";
import type { Portfolio } from "../contract/operator.ts";
import { appCss } from "../../scripts/css-sources.mjs";

const walk = (...hashes: string[]) => hashes.reduce<string[]>((t, h) => arrive(t, h), []);
const portfolio = { projects: [{ slug: "ppn", title: "Private Practice Now" }] } as unknown as Portfolio;
const room = "#/p/ppn";

it("never goes back to Talk, which would only open the conversation again", () => {
  expect(walk("#/everything", room, "#/zen/talk", "#/")).toEqual(["#/everything", room, "#/"]);
  expect(walk("#/projects", "#/zen/talk", "#/projects")).toEqual(["#/projects"]);
  expect(walk("#/zen/talk", "#/")).toEqual(["#/"]);
});

describe("Back shows on every place but the Portfolio (criterion 1)", () => {
  const places = ["#/", "#/board/PPN-1", "#/focus/PPN-1", "#/new", "#/remote", "#/learned", room, "#/p/ppn/docs", "#/p/ppn/crew", "#/p/ppn/history", "#/p/ppn/task/t1", "#/p/ppn/task/t1/session", "#/p/ppn/plan/p1", "#/p/ppn/proposal/x", "#/p/ppn/doc/README.md"];
  for (const h of places) it(h, () => expect(showsBack(parse(h))).toBe(true));
  it("not on the Portfolio", () => {
    expect(showsBack(parse("#/projects"))).toBe(false);
    expect(renderToStaticMarkup(createElement(BackButton, { place: parse("#/projects"), portfolio, trail: [] }))).toBe("");
  });
  it("routed sheets (task, plan, proposal, doc, session, board step) carry it at their top-left, since on a phone they cover the header", () => {
    for (const f of ["../views/Sheets.tsx", "../views/StepSheet.tsx"]) {
      const text = readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
      const head = text.slice(text.indexOf('role="dialog"'));
      expect(head.indexOf("<SheetBack />")).toBeGreaterThan(0);
      expect(head.indexOf("<SheetBack />")).toBeLessThan(head.indexOf('aria-label="Close"'));
    }
  });
  it("is the first thing in the header's places, so it is in the same place everywhere", () => {
    const app = readFileSync(fileURLToPath(new URL("../App.tsx", import.meta.url)), "utf8");
    const nav = app.slice(app.indexOf('<nav className="places"'));
    expect(nav.indexOf("<BackButton")).toBeGreaterThan(0);
    expect(nav.indexOf("<BackButton")).toBeLessThan(nav.indexOf("place-home"));
  });
});

describe("Back returns to the place the operator came from (criteria 2 and 5)", () => {
  it("from a task sheet, back to the project room", () => {
    expect(backTarget(walk(room, "#/p/ppn/task/t1"))).toEqual(parse(room));
  });
  it("from plan, proposal and doc sheets, back to where each opened", () => {
    expect(backTarget(walk(room, "#/p/ppn/plan/p1"))).toEqual(parse(room));
    expect(backTarget(walk(room, "#/p/ppn/proposal/x"))).toEqual(parse(room));
    expect(backTarget(walk("#/p/ppn/docs", "#/p/ppn/doc/README.md"))).toEqual(parse("#/p/ppn/docs"));
  });
  it("from a task session, back to its task sheet", () => {
    expect(backTarget(walk(room, "#/p/ppn/task/t1", "#/p/ppn/task/t1/session"))).toEqual(parse("#/p/ppn/task/t1"));
  });
  it("from a project room, back to the place before it (Focus here)", () => {
    expect(backTarget(walk("#/", room))).toEqual(parse("#/"));
    expect(backTarget(walk("#/projects", room))).toEqual({ name: "portfolio" });
  });
  it("with no earlier place, to the Portfolio", () => {
    expect(backTarget([])).toEqual({ name: "portfolio" });
    expect(backTarget(walk(room))).toEqual({ name: "portfolio" });
    expect(backTarget(walk("#/p/ppn/task/t1"))).toEqual({ name: "portfolio" });
  });
  it("pressing Back steps the trail back, so Back again keeps going back", () => {
    let t = walk("#/", room, "#/p/ppn/task/t1");
    t = arrive(t, href(backTarget(t)));
    expect(t).toEqual(["#/", room]);
    t = arrive(t, href(backTarget(t)));
    expect(t).toEqual(["#/"]);
    expect(backTarget(t)).toEqual({ name: "portfolio" });
  });
  it("closing a sheet is a step back too, so Back then skips the closed sheet", () => {
    expect(backTarget(walk("#/", room, "#/p/ppn/task/t1", room))).toEqual(parse("#/"));
  });
  it("one place in two spellings is one step", () => {
    expect(walk(room, "#/p/ppn/map")).toEqual([room]);
  });
});

describe("Back is a named, 44-point button (criterion 3)", () => {
  it("names where it goes", () => {
    expect(backLabel(walk(room, "#/p/ppn/task/t1"), portfolio).label).toBe("Back to Private Practice Now");
    expect(backLabel([], portfolio).label).toBe("Back to Portfolio");
    expect(placeName(parse("#/p/ppn/task/t1/session"), () => "PPN")).toBe("PPN task session");
  });
  it("renders a real button with that name", () => {
    const html = renderToStaticMarkup(createElement(BackButton, { place: parse("#/p/ppn/task/t1"), portfolio, trail: walk(room, "#/p/ppn/task/t1") }));
    expect(html).toMatch(/^<button type="button"/);
    expect(html).toContain('aria-label="Back to Private Practice Now"');
    expect(html).toContain(">Back<");
  });
  it("its target is at least 44 points", () => {
    const css = appCss();
    const rule = css.slice(css.indexOf(".back-button {"), css.indexOf("}", css.indexOf(".back-button {")));
    expect(rule).toContain("min-width: var(--size-target-min)");
    expect(rule).toContain("min-height: var(--size-target-min)");
    const tokens = readFileSync(fileURLToPath(new URL("../styles/tokens.css", import.meta.url)), "utf8");
    expect(tokens).toMatch(/--size-target-min: 44px/);
  });
});

describe("Back never silently loses typed text (criterion 4)", () => {
  type F = { tagName: string; type?: string; value: string; keeps?: boolean };
  const root = (...fields: F[]) => ({ querySelectorAll: () => fields.map((f) => ({ ...f, closest: () => (f.keeps ? {} : null) })) }) as unknown as ParentNode;
  it("empty fields, searches and fields with their own draft don't hold Back up", () => {
    expect(unsavedText(null)).toBe(false);
    expect(unsavedText(root({ tagName: "TEXTAREA", value: "  " }, { tagName: "INPUT", type: "search", value: "find me" }, { tagName: "INPUT", type: "checkbox", value: "on" }))).toBe(false);
    expect(unsavedText(root({ tagName: "TEXTAREA", value: "kept", keeps: true }))).toBe(false);
  });
  it("typed text in a plain field asks first", () => {
    expect(unsavedText(root({ tagName: "TEXTAREA", value: "half a sentence" }))).toBe(true);
    expect(unsavedText(root({ tagName: "INPUT", type: "text", value: "a quick task" }))).toBe(true);
  });
  it("Back is its own button: the sheet's Escape and close, the companion and the keyboard are untouched", () => {
    const sheets = readFileSync(fileURLToPath(new URL("../views/Sheets.tsx", import.meta.url)), "utf8");
    expect(sheets).not.toMatch(/back\.ts|goBack/);
    expect(sheets).toContain("const close = () => go(");
    expect(sheets).toContain('e.key === "Escape" && closeRef.current()');
    const companion = readFileSync(fileURLToPath(new URL("../components/Companion.tsx", import.meta.url)), "utf8");
    expect(companion).not.toMatch(/BackButton|goBack/);
  });
});
