/**
 * One append-only record of a topic of a Project's conversation passing from one agent
 * session to another, `<web state>/session-handoffs.jsonl`. The operator never
 * manages sessions, so nothing asks them; this is how they can still see it.
 * A record only: it starts nothing and grants nothing.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * "unavailable": the agent before it was out of usage, signed out or refused.
 * "failed": the session before it ended in an error. "context": it was running
 * out of room. "fresh": a new session began for another reason.
 */
export const CONVERSATION_HANDOFFS = ["unavailable", "failed", "context", "fresh"] as const;
export type ConversationHandoffWhy = typeof CONVERSATION_HANDOFFS[number];

export interface ConversationHandoff {
  at: string;
  project: string;
  /** The topic of the conversation the session held (a thread key, e.g. topic:general); absent on records from before each topic had its own session. */
  thread?: string;
  from: { agent: string; session: string };
  to: { agent: string; session: string };
  why: ConversationHandoffWhy;
  /** For "context": the input the old session's last turn carried. */
  tokens?: number;
}

const fileOf = (webDir: string) => path.join(webDir, "session-handoffs.jsonl");

export function appendConversationHandoff(webDir: string, entry: ConversationHandoff): void {
  mkdirSync(webDir, { recursive: true });
  appendFileSync(fileOf(webDir), `${JSON.stringify(entry)}\n`);
}

/** Oldest first; a line that can't be read is left out. */
export function readConversationHandoffs(webDir: string): ConversationHandoff[] {
  const file = fileOf(webDir);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      const e = JSON.parse(line) as ConversationHandoff;
      const ok = typeof e?.at === "string" && typeof e.project === "string" && typeof e.from?.session === "string" && typeof e.to?.session === "string" && CONVERSATION_HANDOFFS.includes(e.why);
      return ok ? [e] : [];
    } catch {
      return [];
    }
  });
}
