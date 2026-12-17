import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { SourceProvider } from "../client/data.tsx";
import { ROUTES, SESSION_AGENTS } from "../contract/routes.ts";
import { OperatorError, type OperatorSource } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { ActivityPage } from "../views/Activity.tsx";
import { SESSION_AGENTS as LOOP_AGENTS } from "../../../../src/loop/directSessions.ts";
import { earlierWords, sessionStateWords, sessionsSentence, splitRecent } from "../design/directSessions.ts";

async function draw(source: OperatorSource) {
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(<SourceProvider source={source} pollMs={60_000}><ActivityPage /></SourceProvider>);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { div, done: () => { act(() => root.unmount()); div.remove(); } };
}

const section = (div: HTMLElement) => div.querySelector<HTMLElement>('section[aria-labelledby="activity-sessions"]');

it("shows direct sessions beside workers, says what is uncertain or unknown, and names the gaps", async () => {
  const { div, done } = await draw(createFixtureSource());
  try {
    const text = section(div)?.textContent ?? "";
    expect(text).toContain("2 sessions open in coding agents, 1 uncertain.");
    expect(text).toContain("Refresh the announcement draft");
    expect(text).toContain("Codex · Role: writer · Opened directly · Branch copy/announcement");
    expect(text).toContain("Phase: drafting");
    expect(text).toContain("Last evidence: Reported: drafting");
    expect(text).toContain("Outside any Project");
    expect(text).toContain("Purpose unknown");
    expect(text).toContain("Role unknown");
    expect(text).toMatch(/Uncertain: no sign of it for/);
    expect(text).toContain("OpenCode sessions aren't watched yet: turn watching on to find them.");
    expect(text).toContain("1 session is outside any Project: link it to show where it belongs.");
    expect(text).toContain("Neither watching nor linking lets a session run anything.");
  } finally {
    done();
  }
});

it("watching is the operator's consent, per agent, and links tie a session to work", async () => {
  const source = createFixtureSource();
  const { div, done } = await draw(source);
  const button = (name: string) => [...div.querySelectorAll("button")].find((b) => b.textContent === name)!;
  try {
    await act(async () => { button("Watch OpenCode sessions").click(); });
    expect((await source.directSessions!()).coverage.find((c) => c.agent === "opencode")?.watch).toBe("on");
    expect(section(div)?.textContent).not.toContain("OpenCode sessions aren't watched");
    await act(async () => { button("Stop watching Claude Code").click(); });
    expect((await source.directSessions!()).sessions.map((s) => s.agent)).toEqual(["codex"]);
    expect(section(div)?.textContent).toContain("Claude Code sessions aren't watched: you turned it off.");

    const row = section(div)!.querySelector("article")!;
    const project = row.querySelector<HTMLSelectElement>("select")!;
    expect(project.value).toBe("ppn");
    await act(async () => { row.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect((await source.directSessions!()).sessions[0]).toMatchObject({ project: "ppn", taskId: null, linkedBy: "operator" });
  } finally {
    done();
  }
});

it("an older host without the registry shows nothing new", async () => {
  const source = createFixtureSource();
  delete source.directSessions;
  const { div, done } = await draw(source);
  try {
    expect(section(div)).toBeNull();
    expect(div.textContent).toContain("Activity");
  } finally {
    done();
  }
});

it("routes accept only known agents and a real choice, and say when the host can't", async () => {
  const source = createFixtureSource();
  const call = (name: "watchSessions" | "linkSession" | "directSessions", body: unknown, s: OperatorSource = source) => Promise.resolve().then(() => ROUTES[name].call(s, {}, new URLSearchParams(), body));
  await expect(call("watchSessions", { agent: "cursor", on: true })).rejects.toThrow(/agent must be one of claude, codex, opencode/);
  await expect(call("watchSessions", { agent: "codex", on: "yes" })).rejects.toThrow(/on must be true or false/);
  await expect(call("linkSession", { key: "codex:019b-direct" })).rejects.toThrow(/project is required/);
  const older = { ...source, directSessions: undefined };
  await expect(call("directSessions", null, older)).rejects.toBeInstanceOf(OperatorError);
  expect(SESSION_AGENTS).toEqual(LOOP_AGENTS);
});

it("words are deterministic", () => {
  const now = Date.parse("2026-12-17T18:00:00Z");
  expect(sessionsSentence([])).toBe("No session open in a coding agent.");
  expect(sessionsSentence([{ state: "ended" }])).toBe("No session open in a coding agent; 1 ended in the last 24 hours.");
  expect(sessionStateWords({ state: "ended", lastEvidenceAt: "2026-12-17T16:00:00Z", endedAt: "2026-12-17T16:00:00Z" }, now)).toBe("Ended 2 h ago");
  expect(sessionStateWords({ state: "active", lastEvidenceAt: "2026-12-17T17:57:00Z", endedAt: null }, now)).toBe("Active 3 min ago");
  const rows = [
    { key: "a", state: "active" as const, lastEvidenceAt: "2026-12-17T10:00:00Z" },
    { key: "b", state: "uncertain" as const, lastEvidenceAt: "2026-12-17T16:30:00Z" },
    { key: "c", state: "uncertain" as const, lastEvidenceAt: "2026-12-17T12:00:00Z" }
  ];
  const { recent, earlier } = splitRecent(rows, now);
  expect([recent.map((r) => r.key), earlier.map((r) => r.key)]).toEqual([["a", "b"], ["c"]]);
  expect(earlierWords(1)).toBe("1 more session went quiet or ended earlier in the last 24 hours");
});
