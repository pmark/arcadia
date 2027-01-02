/** Demo data for the Sessions screen: a day of workers, reviews, a conversation and what passed between them. */
import type { SessionRow, SessionsHours, SessionsView } from "../contract/operator.ts";

// By the real clock, as the screen tells time by it.
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

export function fixtureSessions(hours: SessionsHours): SessionsView {
  const work = { key: "plan:ppn/booking", title: "New booking page" };
  const reviewed = { key: "pr:demo/ppn#41", title: "Let clients pick a time" };
  const sessions: SessionRow[] = [
    { id: "worker:a3", kind: "worker", project: "ppn", title: "Build the booking page", persona: "ellis", agent: "Codex", startedAt: ago(0.7), endedAt: null, state: "working", taskId: "t1", work, size: { state: "measured", tokens: 98_000, window: 272_000, line: 136_000 }, tokens: { input: 210_000, cached: 3_100_000, output: 18_000 }, from: "worker:a2" },
    { id: "worker:a2", kind: "worker", project: "ppn", title: "Build the booking page", persona: "ellis", agent: "Claude Code", startedAt: ago(3), endedAt: ago(1), state: "failed", taskId: "t1", work, summary: "Ran out of usage with the form half done.", tokens: { input: 480_000, cached: 9_200_000, output: 61_000 } },
    { id: "review:r2", kind: "review", project: "ppn", title: reviewed.title, persona: "sage", agent: "Claude Code", startedAt: ago(4.2), endedAt: ago(4), state: "done", verdict: "pass", pr: "demo/ppn#41", work: reviewed, tokens: { input: 160_000, cached: 700_000, output: 9_000 } },
    { id: "review:r1", kind: "review", project: "ppn", title: reviewed.title, persona: "sage", agent: "Claude Code", startedAt: ago(6.3), endedAt: ago(6), state: "changes", verdict: "blocking", pr: "demo/ppn#41", work: reviewed, summary: "2 findings", tokens: { input: 190_000, cached: 640_000, output: 12_000 } },
    { id: "conversation:c1", kind: "conversation", project: "arcadia", title: "Conversation in Arcadia", agent: "Claude Code", startedAt: ago(60), endedAt: ago(2), state: "open", tokens: { input: 90_000, cached: 2_000_000, output: 21_000 } },
    { id: "worker:b1", kind: "worker", project: "numbertrek", title: "Send the update to the App Store", persona: "ellis", startedAt: ago(9), endedAt: ago(8.5), state: "failed", taskId: "t9", summary: "The upload was refused: the build number was already used." },
    ...(hours === 168 ? [{ id: "worker:z1", kind: "worker", project: "arcadia", title: "Tidy old branches", persona: "ellis", agent: "Codex", startedAt: ago(80), endedAt: ago(79), state: "done", taskId: "t20", tokens: { input: 40_000, cached: 300_000, output: 4_000 } } satisfies SessionRow] : [])
  ];
  return {
    asOf: ago(0), hours,
    projects: [{ slug: "arcadia", title: "Arcadia" }, { slug: "ppn", title: "Private Practice Now" }, { slug: "numbertrek", title: "Number Trek" }],
    tracked: ["ppn"], sessions,
    stuck: [{ key: "worker:b1", project: "numbertrek", title: "Send the update to the App Store", since: ago(8.5), why: "The upload was refused: the build number was already used.", taskId: "t9" }],
    handoffs: [
      { key: "worker:a3", at: ago(0.7), project: "ppn", title: "Build the booking page", why: "usage", from: "worker:a2", to: "worker:a3", agents: ["Claude Code", "Codex"], fresh: true, taskId: "t1", outcome: "worked", retried: false, saveStep: false, tokens: { restart: 31_000 } },
      { key: "context:a0", at: ago(3), project: "ppn", title: "Build the booking page", why: "context", from: "worker:a0", to: "worker:a1", agents: ["Claude Code", "Claude Code"], fresh: true, taskId: "t1", outcome: "worked", retried: true, saveStep: true, tokens: { save: 14_000, restart: 52_000 } },
      { key: "conversation:c1", at: ago(12), project: "arcadia", title: "Conversation in Arcadia", why: "context", from: "conversation:c0", to: "conversation:c1", agents: ["Claude Code", "Claude Code"], fresh: true, outcome: "worked", retried: false, saveStep: false, tokens: { restart: 40_000 } }
    ],
    releases: [{ project: "ppn", product: "Private Practice Now", at: ago(5), link: "https://ppn.example.com/" }],
    finishedPrs: [{ pr: "demo/ppn#41", project: "ppn", title: reviewed.title, at: ago(4) }],
    finishedTasks: [{ project: "ppn", taskId: "t2", title: "Let clients pick a time", at: ago(4) }],
    permits: [], counting: 0, gaps: ["OpenCode sessions aren't watched yet: turn watching on to find them."]
  };
}
