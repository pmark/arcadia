import { useEffect, useId, useRef, useState } from "react";
import type { BenefitAnswer, IntentionTrace } from "../../../../src/loop/visionTrace.ts";
import { useWrite } from "../client/data.tsx";
import { useRequestId } from "../client/visionRequest.ts";

const SAID: Record<BenefitAnswer, string> = {
  helped: "You said it helped.",
  "did-not-help": "You said it didn’t help. Rowan will look into why.",
  skipped: "No answer recorded."
};

/** Still to be asked: seen in use, and only the operator can say whether it helped. */
const asks = (i: IntentionTrace) => !!i.observation && i.next.kind === "proof" && i.next.owner === "operator";
/** The answer still describes where the intention stands; a deferral or a later record can overtake it. */
const stands = (i: IntentionTrace) => {
  const said = i.observation?.answer?.answer;
  return said === "helped" ? !!i.stages.recognized : !!said && i.next.kind === "proof" && i.next.answer === said;
};

/**
 * One optional question while the operator is already looking at a milestone.
 * It opens no card and sends no notification, and leaving it alone records
 * nothing. Shown only once something was seen in use; asked again only when
 * something new is. Every standing answer stays visible and can be changed.
 */
export function MilestoneQuestion({ milestone, intentions }: { milestone: string; intentions: IntentionTrace[] }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  const own = intentions.filter((i) => i.milestone === milestone);
  const unasked = own.filter(asks);
  const answers = new Map<string, IntentionTrace[]>();
  for (const i of own.filter((o) => !asks(o) && stands(o))) {
    const id = i.observation!.answer!.requestId;
    answers.set(id, [...(answers.get(id) ?? []), i]);
  }
  if (unasked.length === 0 && answers.size === 0) return null;
  // The pressed button is gone once an answer lands, so the keyboard's place moves to the heading.
  const done = () => { setSaved(true); heading.current?.focus(); };
  return <section aria-labelledby="milestone-question" className="vision-inset">
    <h4 id="milestone-question" ref={heading} tabIndex={-1}>Did this help you?</h4>
    {unasked.length > 0 && <Group key="ask" milestone={milestone} about={unasked} onStart={() => setSaved(false)} onSaved={done} />}
    {[...answers].map(([id, about]) => <Group key={id} milestone={milestone} about={about} said={about[0].observation!.answer!.answer} onStart={() => setSaved(false)} onSaved={done} />)}
    <p role="status">{saved ? "Saved." : ""}</p>
  </section>;
}

/** The observations asked about together, or answered together, with the choices or the answer. */
function Group({ milestone, about, said, onStart, onSaved }: { milestone: string; about: IntentionTrace[]; said?: BenefitAnswer; onStart: () => void; onSaved: () => void }) {
  const write = useWrite();
  const list = useId();
  const idFor = useRequestId();
  const [changing, setChanging] = useState(false);
  const choices = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (changing) choices.current?.focus(); }, [changing]);
  const choose = async (answer: BenefitAnswer) => {
    onStart();
    const input = { milestone, answer, observations: about.map((i) => i.observation!.requestId) };
    const receipt = await write.run((s) => s.answerMilestone!({ ...input, requestId: idFor({ ...input, after: about.map((i) => i.observation!.answer?.requestId) }) }));
    if (receipt) { setChanging(false); onSaved(); }
  };
  const keep = () => { setChanging(false); requestAnimationFrame(() => change.current?.focus()); };
  return <>
    <ul className="vision-list" id={list}>{about.map((i) => {
      const seen = i.observation!;
      return <li key={i.id}>{i.name} · seen in use {seen.at.slice(0, 10)} · {seen.ref}
        {seen.answer && seen.answer.about !== seen.ref && <p>Your last answer was on {seen.answer.at.slice(0, 10)}, about {seen.answer.about}{said ? "." : `: ${SAID[seen.answer.answer]}`}</p>}
      </li>;
    })}</ul>
    {said && !changing ? <>
      <p>{SAID[said]}</p>
      <button type="button" ref={change} aria-describedby={list} className="btn btn-quiet" onClick={() => { onStart(); setChanging(true); }}>Change answer</button>
    </> : <>
      {!said && <p>Optional. Nothing waits on your answer.</p>}
      <div className="vision-marks" role="group" aria-labelledby="milestone-question" ref={choices} tabIndex={-1}>
        <button type="button" className="btn" disabled={write.busy} onClick={() => void choose("helped")}>Yes, it helped</button>
        <button type="button" className="btn" disabled={write.busy} onClick={() => void choose("did-not-help")}>No, it didn’t</button>
        {said ? <button type="button" className="btn btn-quiet" disabled={write.busy} onClick={keep}>Keep my answer</button>
          : <button type="button" className="btn btn-quiet" disabled={write.busy} onClick={() => void choose("skipped")}>Skip</button>}
      </div>
    </>}
    {write.error && <p role="alert">{write.error.message}</p>}
  </>;
}
