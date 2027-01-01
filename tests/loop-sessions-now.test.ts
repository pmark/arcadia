import { expect, it } from "vitest";
import { sessionsNow } from "../src/loop/sessionsNow.ts";
import type { SessionRow } from "../src/loop/sessionsView.ts";

const row = (id: string, state: SessionRow["state"], startedAt: string, endedAt: string | null, title = id): SessionRow => ({ id, kind: "worker", project: "a", title, state, startedAt, endedAt });

it("counts all at work, newest first, and the last to stop once for each piece of work", () => {
  const view = { sessions: [
    row("w1", "working", "2026-12-31T10:00:00Z", null, "Page"),
    row("w2", "working", "2026-12-31T11:00:00Z", null),
    row("old-try", "failed", "2026-12-31T08:00:00Z", "2026-12-31T09:59:00Z", "Page"),
    row("r1", "changes", "2026-12-31T07:00:00Z", "2026-12-31T07:10:00Z", "Change"),
    row("r2", "done", "2026-12-31T06:00:00Z", "2026-12-31T08:10:00Z", "Change")
  ] };
  const now = sessionsNow(view);
  expect(now.working).toBe(2);
  expect(now.now.map(({ id, at }) => [id, at])).toEqual([["w2", "2026-12-31T11:00:00Z"], ["w1", "2026-12-31T10:00:00Z"]]);
  expect(now.recent.map(({ id, at }) => [id, at])).toEqual([["r2", "2026-12-31T08:10:00Z"]]);
});

it("keeps the answer small and the whole count true", () => {
  const many = (state: SessionRow["state"], n: number) => Array.from({ length: n }, (_, i) => row(`${state}${i}`, state, "2026-12-31T10:00:00Z", state === "working" ? null : "2026-12-31T11:00:00Z"));
  const now = sessionsNow({ sessions: [...many("working", 30), ...many("done", 30)] });
  expect([now.working, now.now.length, now.recent.length]).toEqual([30, 20, 5]);
});

it("puts a conversation being answered first, however long ago it began", () => {
  const now = sessionsNow({ sessions: [
    row("w1", "working", "2026-12-31T10:00:00Z", null),
    { ...row("c1", "working", "2026-12-20T10:00:00Z", null), kind: "conversation" }
  ] });
  expect(now.now.map(({ id }) => id)).toEqual(["c1", "w1"]);
});

it("shows each conversation and each session opened by hand, whatever they are called", () => {
  const own = (id: string, kind: SessionRow["kind"], endedAt: string | null) => ({ ...row(id, endedAt ? "done" : "working", "2026-12-31T07:00:00Z", endedAt, "Same words"), kind });
  const now = sessionsNow({ sessions: [own("d1", "direct", null), own("d2", "direct", "2026-12-31T09:00:00Z"), own("d3", "direct", "2026-12-31T08:00:00Z"), own("c1", "conversation", "2026-12-31T07:30:00Z")] });
  expect(now.recent.map(({ id }) => id)).toEqual(["d2", "d3", "c1"]);
});
