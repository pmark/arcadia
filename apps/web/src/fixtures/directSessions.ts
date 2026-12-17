/**
 * The fixture host's sessions opened directly in coding agents: one active
 * Codex session reporting its work, one quiet Claude Code session outside any
 * Project, and OpenCode not watched. Watching and linking change this copy
 * only, as the host's src/loop/directSessions.ts would.
 */
import type { AgentCoverage, DirectSessionView, DirectSessionsView, SessionAgent, SessionLink } from "../contract/operator.ts";
import { FIXTURE_NOW } from "./data.ts";

const ago = (minutes: number) => new Date(Date.parse(FIXTURE_NOW) - minutes * 60_000).toISOString();
const NAMES: Record<SessionAgent, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

export function fixtureDirectSessions() {
  const watch: Record<SessionAgent, AgentCoverage["watch"]> = { claude: "on", codex: "on", opencode: "unset" };
  let sessions: DirectSessionView[] = [
    {
      key: "codex:019b-direct", agent: "codex", name: "Codex", sessionId: "019b-direct", registeredBy: "found", folder: "/Users/you/Dev/ppn", branch: "copy/announcement",
      project: "ppn", taskId: null, planId: null, linkedBy: "session", purpose: "Refresh the announcement draft", role: "writer", phase: "drafting",
      result: null, startedAt: ago(42), lastEvidenceAt: ago(2), lastEvidence: "Reported: drafting", endedAt: null, state: "active"
    },
    {
      key: "claude:7f3e-direct", agent: "claude", name: "Claude Code", sessionId: "7f3e-direct", registeredBy: "found", folder: "/Users/you/scratch", branch: null,
      project: null, taskId: null, planId: null, linkedBy: null, purpose: null, role: null, phase: null,
      result: null, startedAt: ago(130), lastEvidenceAt: ago(48), lastEvidence: "Session file changed", endedAt: null, state: "uncertain"
    }
  ];
  const view = (): DirectSessionsView => {
    const coverage = (Object.keys(NAMES) as SessionAgent[]).map((agent): AgentCoverage => ({ agent, name: NAMES[agent], watch: watch[agent], supported: watch[agent] === "on" ? true : null, reason: null }));
    const gaps = [
      ...coverage.filter((c) => c.watch !== "on").map((c) => c.watch === "off" ? `${c.name} sessions aren't watched: you turned it off.` : `${c.name} sessions aren't watched yet: turn watching on to find them.`),
      ...sessions.filter((s) => !s.project).map(() => "1 session is outside any Project: link it to show where it belongs."),
      ...sessions.filter((s) => s.project && !s.taskId).map(() => "1 session isn't linked to work.")
    ];
    return { asOf: FIXTURE_NOW, sessions, coverage, gaps };
  };
  return {
    directSessions: () => Promise.resolve(view()),
    watchSessions: (agent: SessionAgent, on: boolean) => {
      watch[agent] = on ? "on" : "off";
      if (!on) sessions = sessions.filter((s) => s.agent !== agent);
      return Promise.resolve(view());
    },
    linkSession: (input: SessionLink) => {
      sessions = sessions.map((s) => s.key === input.key ? { ...s, project: input.project, taskId: input.taskId ?? null, linkedBy: "operator" } : s);
      return Promise.resolve(view());
    }
  };
}
