import type { ConversationMessage, LoopTask, PersonaId, ReplyAssignment } from "../contract/operator.ts";
import { personaName } from "../contract/personaNames.ts";
import { agentSpecialty } from "./agentMentions.ts";
import { STATUS_WORD, taskStatus } from "./status.ts";
import { withoutCode } from "./titles.ts";

export const ASSIGNMENT_UNAVAILABLE = "Assignment details are unavailable.";

export function recordedAssignment(task: LoopTask, tasks: ReadonlyMap<string, LoopTask>): ReplyAssignment {
  const attempt = task.attempts.at(-1);
  let status = taskStatus(task.status);
  if (task.withdrawn) status = "idle";
  else if (task.status === "failed" || (task.status === "needs-you" && attempt?.outcome === "failed")) status = "blocked";
  else if (task.openCardId || task.status === "needs-you" || (task.status === "done" && task.pendingMerges?.length)) status = "waiting";
  else if (task.status === "ready" && task.dependsOn.some((id) => {
    const dependency = tasks.get(id);
    // The launcher's dependency check clears skipped work and work that has settled.
    return dependency && dependency.status !== "skipped" && (dependency.status !== "done" || !!dependency.pendingMerges?.length);
  })) status = "blocked";
  else if (task.status === "running" && (attempt?.endedAt || !(attempt?.workerId || attempt?.sessionId))) status = "unknown";
  return { id: task.id, title: task.title, persona: task.status === "ready" ? task.persona : attempt?.persona ?? task.persona, status };
}

export function assignmentLabel(assignment: ReplyAssignment, nameOf: (id: PersonaId) => string = personaName): string {
  return `${nameOf(assignment.persona)}, ${agentSpecialty(assignment.persona)} · ${withoutCode(assignment.title)}`;
}

/** Assignment facts are read in reply order, even when the prose is long. */
export function assignmentSpeech(message: Pick<ConversationMessage, "parts">, nameOf?: (id: PersonaId) => string): string {
  const lines = message.parts.flatMap((part) => {
    if (part.kind !== "started" || !part.assignments) return [];
    const facts = new Map(part.assignments.map((fact) => [fact.id, fact]));
    return part.tasks.map((id) => {
      const assignment = facts.get(id);
      return assignment ? `${assignmentLabel(assignment, nameOf)}. ${STATUS_WORD[assignment.status]}.` : ASSIGNMENT_UNAVAILABLE;
    });
  });
  return lines.join(" ");
}
