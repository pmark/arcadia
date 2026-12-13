import type { LoopTask, OperatorSource } from "../contract/operator.ts";
import { listThreads, noMarks, type ThreadSummary } from "../contract/threads.ts";

/** The read key for a Project's threads: the room, the thread view and History share one read. */
export const threadsKey = (slug: string) => `threads:${slug}`;

/** Every thread of the Project, cleared ones too; a host without threads gets them worked out here, with no marks. */
export async function readThreads(s: OperatorSource, slug: string, project: { tasks: LoopTask[] }): Promise<ThreadSummary[]> {
  if (!s.threads) {
    const [messages, cards] = await Promise.all([s.conversation(slug), s.cards({ project: slug })]);
    return listThreads({ messages, tasks: project.tasks, cards, marks: noMarks() }, { all: true, limit: 100 }).threads;
  }
  const out: ThreadSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const p = await s.threads(slug, { all: true, limit: 100, cursor });
    out.push(...p.threads);
    if (!p.next) break;
    cursor = p.next;
  }
  return out;
}
