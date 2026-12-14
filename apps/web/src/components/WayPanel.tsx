/**
 * The Arcadia Way state of every project, read from the host's loop
 * (src/loop/way.ts wayReport): the same report `arcadia way` prints, counted
 * and worded the same way, so the CLI and the app never disagree.
 */
import { useRead } from "../client/data.tsx";
import { wayDrifted, type Status, type WayProject, type WayStatus } from "../contract/operator.ts";
import { Failed, Reading, Stale } from "./Reading.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";

// Stale is not amber: amber is only for a card that asks the operator something (docs/design/calm/README.md §3.1).
const GLYPH: Record<WayProject["status"], Status> = { current: "done", stale: "waiting", unknown: "unknown" };

/** The summary line, word for word as `arcadia way` heads its report. */
export function wayHeadline(way: WayStatus): string {
  const { totals } = way;
  return `${totals.projects} project${totals.projects === 1 ? "" : "s"} (${totals.current} current, ${totals.stale} stale, ${totals.unknown} unknown)`;
}

/** One project's detail line, as `arcadia way` words it under the project's name. */
export function wayDetail(project: WayProject): string {
  if (!project.repoPath) return "Repository path is not configured.";
  if (project.status === "unknown") return `Repository path unreachable: ${project.repoPath}`;
  if (project.arcadiaSource) return "Arcadia's own repository: every other project copies its Way from here.";
  if (project.status === "stale") return `Drifted: ${wayDrifted(project).join(", ")}`;
  return "Up to date.";
}

export function WayPanel() {
  const way = useRead("way", (s) => (s.way ? s.way() : Promise.reject(new Error("This host's loop can't check the Arcadia Way yet; update the Arcadia checkout."))));
  return (
    <section className="panel stack" aria-labelledby="way-head">
      <h2 className="t-heading" id="way-head">
        Arcadia Way
      </h2>
      {!way.data ? (
        way.state === "error" ? <Failed error={way.error} /> : <Reading what="the Arcadia Way" />
      ) : (
        <>
          <Stale read={way} />
          {way.data.problems.map((problem) => (
            <p key={problem} className="t-small settings-problem" role="status">
              Incomplete: {problem}
            </p>
          ))}
          <p className="t-small">{wayHeadline(way.data)}</p>
          <ul className="stack way-list" role="list">
            {way.data.projects.map((project) => (
              <li key={`${project.projectId}:${project.repoPath ?? ""}`} className="row way-item">
                <StatusGlyph status={GLYPH[project.status]} size="sm" label={project.status} />
                <span className="grow stack">
                  <span>
                    {project.projectName} <span className="t-small">· {project.arcadiaSource ? "current, the source" : project.status}</span>
                  </span>
                  <span className="t-small">{wayDetail(project)}</span>
                  {project.repoPath && project.status !== "unknown" && !project.arcadiaSource && (
                    <span className="t-small">Upgrade policy: {project.upgradePolicy ?? "none declared"}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {way.data.totals.stale > 0 && (
            <p className="t-small">
              To bring a stale project current, Arcadia opens one pull request in its repository (a git repository with a GitHub origin). See the files first with <code>arcadia way propagate --dry-run</code>, then open the pull requests with <code>arcadia way propagate --agent claude --tier standard</code>.
            </p>
          )}
        </>
      )}
    </section>
  );
}
