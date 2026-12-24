import type { ReactNode } from "react";
import type { ProjectSummary, Status } from "../contract/operator.ts";
import { Mark } from "./Mark.tsx";
import { Scope } from "./Scope.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

/** A Project's mark beside a row's title, for the eye only: the Project's name is said beside it. */
export function ProjectMark({ project }: { project: ProjectSummary }) {
  return (
    <Scope kind="project" brand={project.brand}>
      <Mark brand={project.brand} size="md" fallback={project.title} project={project.slug} decorative />
    </Scope>
  );
}

/**
 * One row of a list: a one-line summary (glyph, Project mark, title, Project,
 * one quiet fact, chevron) that opens in place. Rows sharing a group name
 * open one at a time. The closed row keeps its detail in the page, so
 * find-in-page still reaches it; a screen reader opens the row like anyone
 * else, so the summary alone says what the row is.
 */
export function ActivityItem({ group, status, statusWord, project, projectTitle, title, glance, state, children }: {
  group: string;
  status: Status;
  statusWord: string;
  project: ProjectSummary | null;
  projectTitle: string;
  title: string;
  glance?: string | null;
  state?: string;
  children: ReactNode;
}) {
  return (
    <article className="activity-item" data-state={state}>
      <details name={group}>
        <summary className="activity-item-line">
          <StatusGlyph status={status} size="md" label={statusWord} />
          <span className="step-line">
            {project && <ProjectMark project={project} />}
            <h3 className="step-title">{title}</h3>{" "}
            <span className="t-small step-latest">{projectTitle}</span>
          </span>
          {glance ? <span className="t-small muted activity-glance">{glance}</span> : <span aria-hidden="true" />}
          <span className="chevron" aria-hidden="true" />
        </summary>
        <div className="stack activity-detail t-small">{children}</div>
      </details>
    </article>
  );
}

