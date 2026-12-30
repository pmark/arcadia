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
import { notifyWrote, useBump, useOverHttp, useSource } from "../client/data.tsx";
import { homeReadGeneration, homeReadsLive } from "../client/network.ts";
import { href } from "../client/router.ts";
import { AskBox } from "../components/AskBox.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { careFor, waitKey, type Decision, type Does } from "./decision.ts";
import { draftKeyOf, Reply } from "./One.tsx";
import { zenResult, zenWords } from "./zen.ts";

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
  const error = soon?.kind === "failed" ? soon.error.message : null;
  const plainError = zenWords(error);
  const said = failed ? [result, plainError].filter(Boolean).join(" ") : result ?? (sure
    ? `${label}: are you sure? ${care}`
    : [project && `${project.title}.`, decision.sentence, decision.line, decision.why, care, `The big button says: ${yes.label}. The other one says: ${noLabel}.`].filter(Boolean).join(" "));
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
        {plainError && <p className="t-small">{plainError}</p>}
        {result === null && !sure && decision.line && <p>{decision.line}</p>}
        {result === null && !sure && decision.why && <p className="t-small">{decision.why}</p>}
        {result === null && care && <p className="world-care">{care}</p>}
        {(error && !plainError) || decision.exact ? (
          <details className="record">
            <summary className="t-small">Details</summary>
            <div className="plain-command t-small">{error && !plainError ? error : decision.exact}</div>
          </details>
        ) : null}
        <div className="world-three">{buttons}</div>
      </section>
    </Scope>
  );
}

/** Everything the operator rarely needs, in one place and out of sight until asked for. */
export function SomethingElse({ decision, projects, writing, onWrite, onSay, onLater, onOpen, onClose, children }: {
  /** What is being asked right now, if anything. */
  decision: Decision | null;
  projects: ProjectSummary[];
  writing: boolean;
  onWrite: () => void;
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
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const card = decision?.card ?? null;
  const titleOf = (to: string) => projects.find((project) => project.slug === to)?.title ?? to;
  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={onClose} />
      <div ref={sheet} className="sheet stack-group world-else" role="dialog" aria-modal="true" aria-labelledby="world-else" tabIndex={-1}>
        <div className="spread">
          <h2 id="world-else" className="t-title">{writing ? "Say anything" : "Something else"}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>Back</button>
        </div>
        {!writing && decision && (
          <section className="stack" aria-label="Other answers">
            <p>{decision.sentence}</p>
            {decision.others.map((choice) => (
              <button key={choice.optionId} type="button" className="btn btn-large" onClick={() => card && onSay({ kind: "answer", card, choice })}>{choice.label}</button>
            ))}
            {decision.no && <button type="button" className="btn btn-large" onClick={onLater}>Not now</button>}
            {decision.yes.does.kind !== "open" && <button type="button" className="btn" onClick={onOpen}>See all about it</button>}
          </section>
        )}
        {writing ? (
          <section className="stack" aria-label="Message Arcadia">
            <Reply projects={projects} slug={sentTo} onSlug={setSentTo} />
            <AskBox slug={null} name="Arcadia" label="Message Arcadia" field={field} titleOf={titleOf} rows={2} placeholder="Say anything" draftKey={draftKeyOf(null)} onSent={setSentTo} projectChoices={projects} />
          </section>
        ) : projects.length > 0 && <button type="button" className="btn" onClick={onWrite}>Say anything</button>}
        {!writing && <section className="world-ways" aria-label="Other views">
          {children}
          <a className="btn" href={href({ name: "board", step: null, home: "full" })}>The rest of Arcadia</a>
        </section>}
      </div>
    </>
  );
}
