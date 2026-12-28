/**
 * What lies over the rover world (docs/design/zen/rover-world.md, "Three
 * things"): one decision, never with more than three things to press. The
 * operator says yes, says no or puts it off, or presses "Something else",
 * where everything they rarely need is kept.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectSummary } from "../contract/operator.ts";
import { answerSoon, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { useAloud } from "../client/aloud.ts";
import { catchUpProject } from "../client/catchUp.ts";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { notifyWrote, useBump, useOverHttp, useRead, useSource } from "../client/data.tsx";
import { homeReadGeneration, homeReadsLive } from "../client/network.ts";
import { href } from "../client/router.ts";
import { AskBox } from "../components/AskBox.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { careFor, waitKey, type Decision, type Does } from "./decision.ts";
import { draftKeyOf, Reply } from "./One.tsx";
import { zenResult } from "./zen.ts";

/** A page that slept through the wait never sends late: the question comes back instead. */
const SLEPT = "You were away, so nothing was sent.";

/** Sends one answer after the usual wait with Undo. A start the host refused comes back through `onRefused`. */
export function useSay(projects: ProjectSummary[], onRefused: (words: string) => void): (does: Exclude<Does, { kind: "open" }>) => void {
  const source = useSource();
  const overHttp = useOverHttp();
  const bump = useBump();
  return useCallback((does) => {
    const generation = homeReadGeneration();
    const fresh = () => {
      if (overHttp && (!homeReadsLive() || generation !== homeReadGeneration())) throw new Error(SLEPT);
    };
    if (does.kind === "retry") {
      answerSoon({ cardId: does.key, optionId: "retry", label: "A fresh agent takes it on.", consequence: "" }, async () => {
        fresh();
        if (!source.retryTask) throw new Error("Arcadia can't start it from here.");
        await source.retryTask(does.project, does.taskId);
        bump();
        notifyWrote();
      });
      return;
    }
    const { card, choice } = does;
    const project = projects.find(({ slug }) => slug === card.project) ?? null;
    answerSoon({ cardId: card.id, optionId: choice.optionId ?? "", label: zenResult(card, choice, project, projects), consequence: choice.consequence }, async () => {
      fresh();
      const answered = await source.answerCard(card.id, { optionId: choice.optionId, note: choice.optionId === null ? undefined : "Answered over the rover world", expectedRevision: card.selectionRevision });
      if (answered.answer?.refused?.length) onRefused(zenResult(answered, choice, project, projects));
      bump();
      notifyWrote();
    });
  }, [source, overHttp, bump, projects, onRefused]);
}

export function Decide({ aloud, decision, project, sure, onSure, onSay, onOpen, onLater, onElse, onDone }: {
  /** Nothing covers it and nothing else is being said, so it may be spoken. */
  aloud: boolean;
  decision: Decision;
  project: ProjectSummary | null;
  /** An answer that has to be given twice, waiting for the second time. */
  sure: Does | null;
  onSure: (does: Does | null) => void;
  onSay: (does: Does) => void;
  onOpen: () => void;
  onLater: () => void;
  onElse: () => void;
  onDone: () => void;
}) {
  const id = waitKey(decision);
  const soon = usePendingAnswer(id);
  /** Sent, but still on the host's list until the next read. */
  const [sent, setSent] = useState<string | null>(null);
  const was = useRef(soon);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (was.current?.kind === "sending" && !soon) {
      setSent(was.current.pending.label);
      done.current();
    }
    was.current = soon;
  }, [soon]);
  useEffect(() => {
    if (!sent) return;
    // The host kept asking after all, so the question comes back.
    const timer = window.setTimeout(() => setSent(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [sent]);
  const failed = soon?.kind === "failed";
  const slept = soon?.kind === "failed" && soon.error.message === SLEPT;
  const care = sure ? careFor(decision, sure).care : decision.care;
  const result = failed ? "That didn't go through." : soon ? soon.pending.label : sent;
  const { yes, no } = decision;
  const label = sure?.kind === "answer" ? sure.choice.label : yes.label;
  const press = (does: Does) => (does.kind === "open" ? onOpen() : decision.confirm && does === yes.does ? onSure(does) : onSay(does));
  const noLabel = no ? no.label : "Not now";
  const said = failed && soon.kind === "failed" ? `${result} ${soon.error.message}` : result ?? (sure
    ? `${label}: are you sure? ${care}`
    : [project && `${project.title}.`, decision.sentence, decision.line, care, `The big button says: ${yes.label}. The other one says: ${noLabel}.`].filter(Boolean).join(" "));
  useAloud(aloud ? said : null, useOverHttp());
  const buttons = result !== null ? (
    <>
      {failed && !slept && <button type="button" className="btn btn-primary btn-large" onClick={() => void sendNow(id)}>Try again</button>}
      {(failed || soon?.kind === "waiting") && <button type="button" className="btn btn-large" onClick={() => undoAnswer(id)}>{slept ? "Ask me again" : failed ? "Cancel" : "Undo"}</button>}
    </>
  ) : sure ? (
    <>
      <button type="button" className="btn btn-primary btn-large" onClick={() => onSay(sure)}>{`Yes, ${label.charAt(0).toLowerCase()}${label.slice(1)}`}</button>
      <button type="button" className="btn btn-large" onClick={() => onSure(null)}>No, go back</button>
    </>
  ) : (
    <>
      <button type="button" className="btn btn-primary btn-large" onClick={() => press(yes.does)}>{yes.label}</button>
      <button type="button" className="btn btn-large" onClick={() => (no ? press(no.does) : onLater())}>{noLabel}</button>
      <button type="button" className="btn btn-quiet" aria-haspopup="dialog" onClick={onElse}>Something else</button>
    </>
  );
  return (
    <Scope kind="project" brand={project?.brand ?? null}>
      <section className="panel world-ask" aria-labelledby="world-ask">
        {project && (
          <p className="t-small row world-ask-where">
            <Mark brand={project.brand} size="md" fallback={project.title} project={project.slug} decorative />
            <span>{project.title}</span>
          </p>
        )}
        <h2 id="world-ask" className="t-title" tabIndex={-1}>
          <span role="status">{result ?? (sure ? `${label}: are you sure?` : decision.sentence)}</span>
        </h2>
        {failed && soon.kind === "failed" && <p className="t-small">{soon.error.message}</p>}
        {result === null && !sure && decision.line && <p>{decision.line}</p>}
        {result === null && care && <p className="world-care">{care}</p>}
        <div className="world-three">{buttons}</div>
      </section>
    </Scope>
  );
}

/** Everything the operator rarely needs, in one place and out of sight until asked for. */
export function SomethingElse({ decision, projects, at, onSay, onLater, onOpen, onClose, children }: {
  /** What is being asked right now, if anything. */
  decision: Decision | null;
  projects: ProjectSummary[];
  /** The project being looked at, for a message about no request. */
  at: string | null;
  onSay: (does: Does) => void;
  onLater: () => void;
  onOpen: () => void;
  onClose: () => void;
  /** The ways to other views. */
  children: React.ReactNode;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useSheetFocus(sheet, "else");
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const coordinator = useCoordinatorStatus(useOverHttp());
  const people = useRead("personas", (s) => s.personas());
  const name = people.data?.find((person) => person.id === (coordinator.persona ?? "rowan"))?.name ?? "Arcadia";
  const [sentTo, setSentTo] = useState<string | null>(null);
  const card = decision?.card ?? null;
  const about = card ? { slug: card.project, about: { kind: "card", id: card.id } as const, label: decision!.sentence } : null;
  const known = (slug: string | null | undefined) => projects.find((project) => project.slug === slug)?.slug ?? null;
  // The host works out which project a message is for. Only where it can't is one chosen for it, and named.
  const slug = about?.slug ?? known(decision?.at) ?? known(at) ?? (coordinator.route ? null : catchUpProject(null, projects));
  const titleOf = (to: string) => projects.find((project) => project.slug === to)?.title ?? to;
  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={onClose} />
      <div ref={sheet} className="sheet stack-group world-else" role="dialog" aria-modal="true" aria-labelledby="world-else" tabIndex={-1}>
        <div className="spread">
          <h2 id="world-else" className="t-title">Something else</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>Back</button>
        </div>
        {decision && (
          <section className="stack" aria-label="Other answers">
            <p>{decision.sentence}</p>
            {decision.others.map((choice) => (
              <button key={choice.optionId} type="button" className="btn btn-large" onClick={() => card && onSay({ kind: "answer", card, choice })}>{choice.label}</button>
            ))}
            {decision.no && <button type="button" className="btn btn-large" onClick={onLater}>Not now</button>}
            {decision.yes.does.kind !== "open" && <button type="button" className="btn" onClick={onOpen}>See all about it</button>}
            {decision.exact && (
              <details className="record">
                <summary className="t-small">Exact words</summary>
                <code className="plain-command t-small" tabIndex={0}>{decision.exact}</code>
              </details>
            )}
          </section>
        )}
        {projects.length > 0 && (
          <section className="stack" aria-label={`Message ${name}`}>
            <Reply projects={projects} slug={sentTo} onSlug={setSentTo} />
            <AskBox slug={slug} about={about?.about} aboutLabel={about?.label} name={name} projectTitle={slug ? titleOf(slug) : undefined} titleOf={titleOf} rows={2} placeholder="Say anything" draftKey={draftKeyOf(about)} onSent={setSentTo} />
          </section>
        )}
        <section className="world-ways" aria-label="Other views">
          {children}
          <a className="btn" href={href({ name: "board", step: null, home: "full" })}>The rest of Arcadia</a>
        </section>
      </div>
    </>
  );
}
