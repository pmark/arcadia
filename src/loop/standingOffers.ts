import { createHash } from "node:crypto";
import { raiseCard } from "./cards.js";
import { addStanding, readStanding, type StandingShape } from "./standing.js";
import type { CardsFile } from "./store.js";
import type { DecisionCard } from "./types.js";

const OFFER_PREFIX = "standing-offer:";

function offerKey(shape: StandingShape): string {
  return OFFER_PREFIX + createHash("sha256").update(JSON.stringify([shape.tool, shape.shape])).digest("hex");
}

/** Called under the cards lock after the operator's choice has been validated. */
export function recordStandingAnswer(file: CardsFile, card: DecisionCard, stateDir: string, triage: boolean, at: Date): void {
  const shape = card.standingCandidate;
  const answer = card.answer;
  if (!shape || answer?.by !== "operator") return;
  if (card.questionKey === offerKey(shape)) {
    if (answer.optionId === "accept-allow" || answer.optionId === "accept-deny") {
      const behavior = answer.optionId === "accept-deny" ? "deny" : "allow";
      addStanding(stateDir, {
        ...shape, behavior, label: `${behavior === "deny" ? "Deny" : "Allow"} · ${shape.label}`,
        from: { project: card.project, cardId: card.id }
      }, at);
    }
    return;
  }
  if (!card.questionKey.startsWith("permit:")) return;
  card.standingAnswerOrder = 1 + file.cards.reduce((latest, item) => Math.max(latest, item.standingAnswerOrder ?? 0), 0);
  if (!triage || answer.note) return;
  if (answer.optionId !== "allow" && answer.optionId !== "always" && answer.optionId !== "deny") return;
  const key = offerKey(shape);
  if (file.cards.some((item) => item.questionKey === key)) return;
  const recent = file.cards
    .filter((item) => item !== card && item.questionKey.startsWith("permit:") && item.answer?.by === "operator"
      && item.standingCandidate && offerKey(item.standingCandidate) === key)
    .sort((a, b) => (b.standingAnswerOrder ?? 0) - (a.standingAnswerOrder ?? 0))
    .slice(0, 2);
  if (recent.length !== 2 || recent.some((item) => item.answer?.note || item.answer?.optionId !== answer.optionId)) return;
  if (readStanding(stateDir).some((rule) => offerKey(rule) === key)) return;

  const deny = answer.optionId === "deny";
  const scope = shape.ownRepo ? "on each project's own repository" : shape.tool === "Bash"
    ? "inside each worker's own copy" : shape.tool === "WebSearch" ? "for web searches" : "in each worker's test browser";
  raiseCard(file, {
    project: card.project,
    taskId: null,
    kind: "needs-you",
    questionKey: key,
    title: "Stop asking about requests like this?",
    body: `You gave the same answer three times in a row. Arcadia can ${deny ? "deny" : "allow"} this kind of request without asking: ${shape.label}.\n\nThe rule applies across projects, ${scope}.\n\nExample from the last request:\n\n${card.body}`,
    options: [
      { id: deny ? "accept-deny" : "accept-allow", label: deny ? "Always deny requests like this" : "Always allow requests like this", consequence: "Save this rule. You can remove it in Settings." },
      { id: "decline", label: "Keep asking", consequence: "Keep reviewing these requests one at a time. Arcadia will drop this offer." }
    ],
    standingCandidate: shape
  }, at);
}
