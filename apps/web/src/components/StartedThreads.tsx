import type { LoopTask, MessagePart, Persona } from "../contract/operator.ts";
import { threadHref } from "../contract/names.ts";
import { personaName } from "../contract/personaNames.ts";
import { ASSIGNMENT_UNAVAILABLE, assignmentLabel, recordedAssignment } from "../design/replyAssignments.ts";
import { Insignia } from "./Insignia.tsx";
import { StatusPair } from "./StatusGlyph.tsx";

/**
 * The threads one turn handed work out to (a message's `started` part),
 * hung under the coordinator's reply as Claude Projects draws them: a thin
 * curve down from the reply into each thread's name, and its state at the
 * end of the line. Each row opens its thread and is at least 44 units tall.
 * No heading: the curves say these came from the reply above.
 */
export function StartedThreads({ slug, part, tasks, people }: { slug: string; part: Extract<MessagePart, { kind: "started" }>; tasks: LoopTask[]; people: Persona[] }) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return (
    <ul className="started-threads" role="list" aria-label="Threads it started">
      {part.tasks.map((id) => {
        const task = byId.get(id);
        const assignment = part.assignments ? part.assignments.find((fact) => fact.id === id) : task && recordedAssignment(task, byId);
        if (!assignment) return <li key={id} className="started-thread">{ASSIGNMENT_UNAVAILABLE}</li>;
        return (
          <li key={id}>
            <a className="started-thread" href={threadHref(slug, { kind: "task", id })}>
              <svg className="glyph sz-md started-thread-curve" viewBox="0 0 16 16" aria-hidden="true">
                {/* Down from the line above, then a quarter turn into the name. */}
                <path d="M3 0 V5 A6 6 0 0 0 9 11 H16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <Insignia persona={assignment.persona} size="sm" decorative />
              <span className="started-thread-name">{assignmentLabel(assignment, (who) => people.find((p) => p.id === who)?.name ?? personaName(who))}</span>
              <StatusPair status={assignment.status} size="sm" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
