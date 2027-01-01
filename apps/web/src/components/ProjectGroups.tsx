import type { ReactNode } from "react";
import type { ProjectSummary } from "../contract/operator.ts";
import { Mark } from "./Mark.tsx";
import { Scope } from "./Scope.tsx";

type Named = Pick<ProjectSummary, "slug" | "title" | "brand">;

/** A project's logo beside its name: whose work this is, before any of its words. */
export function ProjectName({ project, size = "md" }: { project: Named | null; size?: "md" | "lg" }) {
  return (
    <p className="t-heading row project-name" data-size={size}>
      <Mark brand={project?.brand ?? null} size={size} fallback={project?.title ?? "Project"} project={project?.slug} decorative />
      <span>{project?.title ?? "A project"}</span>
    </p>
  );
}

/** A list of things from several projects, each project once with its logo and name above its own. Projects and their rows keep the order they came in. */
export function ProjectGroups<T extends { project: string }>({ items, projectOf, keyOf, children }: { items: readonly T[]; projectOf: (slug: string) => Named | null; keyOf: (item: T) => string; children: (item: T) => ReactNode }) {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.project, [...(groups.get(item.project) ?? []), item]);
  return (
    <ul className="project-groups">
      {[...groups].map(([slug, rows]) => (
        <Scope key={slug} as="li" kind="project" brand={projectOf(slug)?.brand ?? null} className="project-group">
          <ProjectName project={projectOf(slug)} />
          <ul className="next-list">{rows.map((item) => <li key={keyOf(item)}>{children(item)}</li>)}</ul>
        </Scope>
      ))}
    </ul>
  );
}
