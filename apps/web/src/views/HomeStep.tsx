import { useEffect, useRef, useState } from "react";
import type { NextSteps } from "../../../../src/loop/nextStep.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { useRead } from "../client/data.tsx";
import { placeIn, useNextVisit } from "../client/nextVisit.ts";
import { href } from "../client/router.ts";
import { useSitesWaiting } from "../client/siteWaiting.ts";
import { isAskCard, type ProjectSummary } from "../contract/operator.ts";
import { needsYouNow } from "../design/attention.ts";
import { canClear, clearTitle, oldAsks } from "../design/nextWords.ts";
import { Best, Finished, Left, withoutCovered, type Undo } from "./NextStep.tsx";
import { plainTitle } from "./one.ts";
import { Chevron } from "../components/Chevron.tsx";

/**
 * The operator's next best step at the top of the list Operator opens on
 * (docs/design/next-step/README.md), and one row each for the rest of that
 * screen: what can leave the list, a sitting that fits the time there is, and
 * the step they had open last. The same step, and the same place in the order,
 * as `#/zen/next`.
 */
export function HomeStep({ next: all, projects, live }: { next: NextSteps; projects: ProjectSummary[]; live: boolean }) {
  const board = useRead("board", (s) => s.board());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const resume = useRead("resume-step", (s) => s.resumeStep?.() ?? Promise.resolve(null));
  const { sites } = useSitesWaiting();
  const [visit, setVisit] = useNextVisit();
  const [left, setLeft] = useState<Undo | null>(null);
  const arrived = useRef(true);
  useEffect(() => {
    arrived.current = false;
  }, []);
  const next = withoutCovered(all, new Set(sites.flatMap(({ steps }) => steps)));
  const more = next.order.length > 1;
  const projectOf = (slug: string) => projects.find((project) => project.slug === slug) ?? null;
  const { going, list, index } = placeIn(next.order, visit);
  const step = list[index];
  const old = oldAsks((cards.data ?? []).filter((card) => isAskCard(card) && needsYouNow(card)), Date.now()).length;
  const last = resume.data && !(step?.target.kind === "step" && step.target.id === resume.data.code) ? resume.data : null;
  const lastProject = last?.project ? projectOf(last.project) : null;
  // Passing over the last one comes back round to the first.
  const pass = () => setVisit({ skipped: list.every(({ id }) => id === step.id || visit.skipped.includes(id)) ? visit.skipped.filter((id) => !list.some((other) => other.id === id)) : [...visit.skipped, step.id] });
  const clear = canClear(next, old);
  return (
    <div className="next-step world-next">
      {left && <Left did={left} live={live} onUndone={() => setLeft(null)} />}
      {visit.run && going.length === 0 ? <Finished under minutes={visit.run.minutes} more={next.order.length > 0} onMore={() => setVisit({ run: null, skipped: [] })} /> : step && <Best key={step.id} under hear={!arrived.current} step={step} lead={index === 0 ? "Your next best step" : "You could also do this"} only={list.length === 1} project={projectOf(step.project)} board={board.data ?? null} live={live} quiet={false} onPass={pass} onLeft={setLeft} />}
      {(step || clear || more || last) && (
        <nav className="panel tap-rows" aria-label="More ways to go on">
          <a className="tap-row" href={href({ name: "todo" })}><span className="grow">My to-do list</span><Chevron open={false} /></a>
          {clear && <a className="tap-row" href={href({ name: "next" })}><span className="grow">{clearTitle(next, old)}</span><Chevron open={false} /></a>}
          {more && <a className="tap-row" href={href({ name: "next" })}><span className="grow">Fit steps to the time I have</span><Chevron open={false} /></a>}
          {last && (
            <Scope kind="project" brand={lastProject?.brand ?? null}>
              <a className="tap-row" href={href({ name: "board", step: null, focus: { kind: "step", id: last.code } })}>
                {lastProject && <Mark brand={lastProject.brand} size="lg" fallback={lastProject.title} project={lastProject.slug} decorative />}
                <span className="grow"><span className="t-small world-note">{`You had this open${lastProject ? ` in ${lastProject.title}` : ""}`}</span><span>{plainTitle(last.title)}</span></span>
                <Chevron open={false} />
              </a>
            </Scope>
          )}
        </nav>
      )}
    </div>
  );
}
