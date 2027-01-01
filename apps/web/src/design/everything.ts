/** What the Everything list says (views/Everything.tsx). Pure: facts in, rows and words out. */
import type { ProjectSummary, ReleasesView } from "../contract/operator.ts";
import { personaName } from "../contract/personaNames.ts";
import { elapsedWords, glanceSpan } from "./activity.ts";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `rest` is what is said when the count is zero: never calm about what couldn't be read. */
export function everythingWords(needs: number, moving: number, rest: string): string {
  return `${needs ? `${count(needs, "thing needs", "things need")} you.` : rest} ${moving ? `${count(moving, "task is", "tasks are")} moving.` : "Nothing is moving right now."}`;
}

/** "just now", "3 h ago". */
export function agoWords(at: string, now: number): string {
  const span = glanceSpan(at, now);
  return !span || span === "now" ? "just now" : `${span} ago`;
}

export interface Moving { id: string; project: string; title: string; says: (now: number) => string }

/** Every task an agent is on now, the longest running first. */
export function moving(projects: readonly ProjectSummary[]): Moving[] {
  return projects
    .flatMap((project) => (project.activeTasks ?? []).filter(({ state }) => state === "working").map((task) => ({ project: project.slug, task })))
    .sort((a, b) => (a.task.startedAt ?? "").localeCompare(b.task.startedAt ?? ""))
    .map(({ project, task }) => ({ id: task.id, project, title: task.title, says: (now) => `${personaName(task.persona)}. ${elapsedWords(task, now)}` }));
}

export interface Lately { id: string; project: string; title: string; at: string; /** It is a release customers can use; else a task that ended well. */ reached: boolean; /** The product it is a release of. */ product?: string; taskId?: string }

const WEEK_MS = 7 * 86_400_000;

/** Releases that reached customers in the last seven days and tasks finished in the last day, newest first. */
export function lately(projects: readonly ProjectSummary[], releases: ReleasesView | null, now: number): Lately[] {
  const shipped = (releases?.weeks ?? []).flatMap(({ products }) => products).flatMap((product) => product.releases.map((release): Lately => ({
    id: `release:${product.slug}:${release.channel}:${release.version}`, project: product.slug, product: product.title, title: /^[0-9a-f]{6,}$/i.test(release.version) ? `${product.title}, new version` : `${product.title} ${release.version}`, at: release.firstUsableAt, reached: true
  }))).filter(({ at }) => Date.parse(at) > now - WEEK_MS);
  const tasks = projects.flatMap((project) => (project.recentTasks ?? []).filter(({ outcome }) => outcome === "done").map((task): Lately => ({
    id: `task:${project.slug}:${task.id}`, project: project.slug, title: task.title, at: task.endedAt, reached: false, taskId: task.id
  })));
  return [...shipped, ...tasks].sort((a, b) => b.at.localeCompare(a.at));
}
