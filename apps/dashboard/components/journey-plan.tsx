import { JourneyProgressPanel } from "./journey-progress";
import Link from "next/link";
import type { JourneyPhase, PlanJourney } from "../lib/journey-types";
import type { PathBrief } from "../lib/path-types";

const PHASE_DOT: Record<JourneyPhase, string> = {
  arrived: "bg-moss", driving: "bg-steel", launching: "bg-steel", repairing: "bg-gold",
  "in-review": "bg-ink", blocked: "bg-clay", waiting: "bg-muted", parked: "bg-muted"
};

const RESPONSIBILITY: Record<string, string> = {
  agent: "Agent", autonomous: "Autonomous", requires_review: "Operator review", blocked: "Blocked"
};

function responsibleParty(value: string | undefined): string {
  return value ? RESPONSIBILITY[value] ?? "Responsibility unknown" : "Responsibility unknown";
}

/** Plan order, with native expandable stops and links to the full Action journey. */
export function PlanJourneyList({ journey, path = null, formatTime }: { journey: PlanJourney; path?: PathBrief | null; formatTime: (iso: string) => string }) {
  const { context } = journey;
  const done = journey.actions.filter((action) => action.journey.destination.reached).length;
  const currentIndex = journey.actions.findIndex((action) => action.current);
  const next = currentIndex < 0 ? null : journey.actions.slice(currentIndex + 1).find((action) => !action.journey.destination.reached);
  return (
    <>
      {path?.target.declared ? (
        <p className="mb-3 rounded-md border border-line bg-panel px-3 py-2 text-sm">
          <span className="mr-2 text-xs uppercase tracking-wide text-muted">North Star</span>
          <span className="break-words font-semibold">{path.target.text}</span>
          <span className="ml-1.5 text-xs text-muted">
            {path.totals.gatesDone}/{path.totals.gates} gates · <Link className="text-steel underline" href="/path">path</Link>
          </span>
        </p>
      ) : null}
      {context.project ? (
        <p className="mb-3 line-clamp-2 break-words text-[13px] text-muted">{journey.plan.milestone ?? context.project.milestone ?? context.project.goal}</p>
      ) : null}
      {journey.warnings.length > 0 ? (
        <section aria-label="Journey warnings" className="mb-3 rounded-md border border-gold/30 bg-gold/10 p-3 text-xs text-ink">
          <h2 className="font-semibold">Evidence warnings</h2>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {journey.warnings.map((warning, index) => <li className="break-words" key={`${index}:${warning}`}>{warning}</li>)}
          </ul>
        </section>
      ) : null}
      {journey.progress ? <JourneyProgressPanel progress={journey.progress} project={journey.project} /> : null}
      <section aria-labelledby="journey-stops" className="rounded-lg border border-line bg-panel p-4">
        <h2 id="journey-stops" className="text-base font-semibold">Plan stops</h2>
        <p className="mt-1 text-sm tabular-nums text-muted">{done} of {journey.actions.length} Actions done</p>
        {next ? (
          <p className="mt-1 break-words text-sm">
            <span className="text-muted">Next in Plan </span><strong>{next.title}</strong> · {responsibleParty(next.responsibility)}
          </p>
        ) : currentIndex < 0 && done < journey.actions.length ? (
          <p className="mt-1 text-sm text-muted">No current Action selected.</p>
        ) : null}
        {journey.actions.length === 0 && <p className="mt-2 text-sm text-muted">This Plan has no recorded Actions.</p>}
        <ol className="mt-3 space-y-1" aria-label="Actions in this Plan">
          {journey.actions.map((action, index) => {
            const { activity } = action.journey;
            const complete = action.journey.destination.reached;
            const blocked = action.status === "blocked" || action.responsibility === "blocked" || activity.phase === "blocked";
            const phase = complete ? "arrived" : blocked ? "blocked" : activity.phase;
            return (
              <li key={action.id} className="relative" aria-current={action.current ? "step" : undefined}>
                {index < journey.actions.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[17px] top-8 border-l border-line" />}
                <details open={action.current || undefined} className="relative">
                  <summary className={`flex min-h-11 cursor-pointer list-none items-start gap-2 rounded-md px-1.5 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-steel [&::-webkit-details-marker]:hidden ${action.current ? "bg-steel/10" : ""}`}>
                    <span aria-hidden="true" data-phase={phase}
                      className={`z-10 grid size-6 shrink-0 place-items-center rounded-full border border-line bg-panel text-xs font-semibold ${complete ? "text-moss" : blocked ? "text-clay" : "text-ink"}`}>
                      {complete ? "✓" : blocked ? "!" : index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-semibold">{action.title}</span>
                      <span className="block break-words text-xs text-muted">
                        {action.current ? "Current · " : ""}{complete ? "Done" : blocked ? "Blocked" : activity.headline}
                        {" · "}{responsibleParty(action.responsibility)}
                      </span>
                    </span>
                    <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${PHASE_DOT[phase]}`} />
                  </summary>
                  <div className="ml-9 space-y-1 border-l border-line py-2 pl-3 text-sm">
                    {blocked && <p className="break-words">{action.detail || (activity.phase === "blocked" ? activity.headline : "Blocker details unavailable.")}</p>}
                    {activity.since && <p className="text-xs text-muted">{activity.headline} · since <time dateTime={activity.since}>{formatTime(activity.since)}</time></p>}
                    {activity.yourMove && <p className="break-words text-clay"><span className="font-semibold">Your move: </span>{activity.yourMove}</p>}
                    <Link href={`/journey/${encodeURIComponent(journey.project)}/${encodeURIComponent(action.id)}#now`} className="inline-flex min-h-11 items-center text-steel underline">
                      Open Action journey<span className="sr-only"> for {action.title}</span>
                    </Link>
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}
