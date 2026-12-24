import { useState } from "react";
import type { BenefitAnswer, IntentionTrace } from "../../../../src/loop/visionTrace.ts";
import { useWrite } from "../client/data.tsx";
import { useRequestId } from "../client/visionRequest.ts";

const SAID: Record<BenefitAnswer, string> = {
  helped: "You said it helped.",
  "did-not-help": "You said it didn’t help. Rowan will look into why.",
  skipped: "No answer recorded."
};

/** Still to be asked: seen in use, and only the operator can say whether it helped. */
const asks = (i: IntentionTrace) => i.next.kind === "proof" && i.next.owner === "operator" && !!i.observation && !i.observation.answer;

/**
 * One optional question while the operator is already looking at a milestone.
 * It opens no card and sends no notification, and leaving it alone records
 * nothing. Shown only once something was seen in use; asked again only when
 * something new is.
 */
export function MilestoneQuestion({ milestone, intentions }: { milestone: string; intentions: IntentionTrace[] }) {
  const write = useWrite();
  const idFor = useRequestId();
  const [changing, setChanging] = useState(false);
  const own = intentions.filter((i) => i.milestone === milestone);
  const unasked = own.filter(asks);
  // The newest answer, and everything it covered, so a mistaken tap can be changed.
  const answered = own.filter((i) => i.observation?.answer);
  const latest = answered.map((i) => i.observation!.answer!).sort((a, b) => b.at.localeCompare(a.at))[0];
  const about = unasked.length ? unasked : answered.filter((i) => i.observation!.answer!.at === latest?.at);
  if (about.length === 0) return null;
  const choose = async (answer: BenefitAnswer) => {
    const input = { milestone, answer, observations: about.map((i) => i.observation!.requestId) };
    const receipt = await write.run((s) => s.answerMilestone!({ ...input, requestId: idFor({ ...input, after: latest?.at }) }));
    if (receipt) setChanging(false);
  };
  const asking = unasked.length > 0 || changing;
  return <section aria-labelledby="milestone-question" className="vision-inset">
    <h4 id="milestone-question">Did this help you?</h4>
    <ul className="vision-list">{about.map((i) => <li key={i.id}>{i.name} · seen in use {i.observation!.at.slice(0, 10)} · {i.observation!.ref}</li>)}</ul>
    {asking ? <>
      <p>Optional. Nothing waits on your answer.</p>
      <div className="vision-marks">
        <button type="button" className="btn" disabled={write.busy} onClick={() => void choose("helped")}>Yes, it helped</button>
        <button type="button" className="btn" disabled={write.busy} onClick={() => void choose("did-not-help")}>No, it didn’t</button>
        <button type="button" className="btn btn-quiet" disabled={write.busy} onClick={() => void choose("skipped")}>Skip</button>
      </div>
    </> : null}
    <p role="status">{!asking && latest ? SAID[latest.answer] : ""}</p>
    {!asking && <button type="button" className="btn btn-quiet" onClick={() => setChanging(true)}>Change answer</button>}
    {write.error && <p role="alert">{write.error.message}</p>}
  </section>;
}
