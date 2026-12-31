import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { SourceProvider } from "../client/data.tsx";
import { href, parse, type SessionsTab } from "../client/router.ts";
import type { OperatorSource } from "../contract/operator.ts";
import { ROUTES } from "../contract/routes.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { SessionsPage } from "../views/Sessions.tsx";

async function draw(tab: SessionsTab, source: OperatorSource = createFixtureSource()) {
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  await act(async () => { root.render(<SourceProvider source={source}><SessionsPage tab={tab} /></SourceProvider>); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { div, done: () => { act(() => root.unmount()); div.remove(); } };
}
const choose = (div: HTMLElement, label: string, value: string) => act(async () => {
  const select = [...div.querySelectorAll("label")].find((l) => l.querySelector(".t-label")?.textContent === label)!.querySelector("select")!;
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
});

it("answers the operator's questions, and shows handoffs without asking for anything", async () => {
  const { div, done } = await draw("overview");
  try {
    expect(div.querySelectorAll("h1")).toHaveLength(1);
    expect(div.textContent).toMatch(/1 agent is working, .* and 1 is stuck\./);
    expect([...div.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Needs you", "Stuck, with no agent on it", "What got done", "Where the effort went", "Handoffs"]);
    const handoffs = div.querySelector('section[aria-labelledby="sessions-handoffs"]')!;
    expect(handoffs.textContent).toContain("Codex took over from Claude Code. The one before ran out of usage.");
    expect(handoffs.querySelectorAll("button")).toHaveLength(0);
    await choose(div, "Project", "arcadia");
    expect(div.querySelector('section[aria-labelledby="sessions-stuck"]')).toBeNull();
  } finally { done(); }
});

it("lists every session with its tokens, says unknown for one with none, and opens in place", async () => {
  const { div, done } = await draw("list");
  try {
    const rows = [...div.querySelectorAll<HTMLButtonElement>(".sessions-open")];
    expect(rows).toHaveLength(6);
    const upload = rows.find((r) => r.textContent.includes("App Store"))!;
    expect(upload.closest("tr")!.textContent).not.toMatch(/\b0\b/);
    await act(async () => { upload.click(); });
    expect(upload.getAttribute("aria-expanded")).toBe("true");
    expect(div.querySelector(".sessions-detail")!.textContent).toContain("No token count was found for it.");
    const input = [...div.querySelectorAll("th")].find((th) => th.textContent === "New input")!;
    await act(async () => { input.querySelector("button")!.click(); });
    expect(input.getAttribute("aria-sort")).toBe("descending");
    expect(div.querySelector(".sessions-open")!.textContent).toContain("Build the booking page");
    await choose(div, "Kind", "review");
    expect(div.querySelectorAll(".sessions-open")).toHaveLength(2);
  } finally { done(); }
});

it("draws the map, and says in words what a chosen dot is", async () => {
  const { div, done } = await draw("map");
  try {
    expect(div.querySelector("svg.sessions-map")!.getAttribute("aria-label")).toBe("6 sessions tied by the work they share");
    await act(async () => { div.querySelector('[data-node="worker:a2"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(div.querySelector(".sessions-picked")!.textContent).toContain("Ran out of usage with the form half done.");
  } finally { done(); }
});

it("has addresses of its own, and says so on a host without it", async () => {
  for (const hash of ["#/sessions", "#/sessions/list", "#/sessions/map"]) expect(href(parse(hash))).toBe(hash);
  expect(parse("#/sessions/other")).toMatchObject({ name: "board" });
  const source = createFixtureSource();
  expect(() => ROUTES.allSessions.call(source, {}, new URLSearchParams("hours=3"))).toThrow("hours must be 24 or 168");
  delete source.allSessions;
  expect(() => ROUTES.allSessions.call(source, {}, new URLSearchParams())).toThrow("Update Arcadia");
  const { div, done } = await draw("overview", source);
  try { expect(div.textContent).toContain("This host doesn't read every session yet."); } finally { done(); }
});
