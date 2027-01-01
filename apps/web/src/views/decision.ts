/**
 * One request put as a decision nobody has to think about
 * (docs/design/zen/rover-world.md, "Three things"): one sentence, at most two
 * answers, and everything else behind "Something else". It changes no option
 * and no answer: every choice is the card's own, in the card's own words.
 */
import type { DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { askedPlainly, frontProject, frontTitle, inPlainWords, SITE_WORDS, type Front } from "./one.ts";
import { zenAskView, zenWords, type ZenChoice } from "./zen.ts";

export type Does =
  | { kind: "answer"; card: DecisionCard; choice: ZenChoice }
  /** A fresh agent on work that stopped. */
  | { kind: "retry"; key: string; project: string; taskId: string }
  /** It takes more than a yes: go to where it is done. */
  | { kind: "open" };

export interface Decision {
  key: string;
  project: string | null;
  /** Where the scene shows it; null for home base. */
  at: string | null;
  sentence: string;
  /** What the first answer brings about, or why it is asked; "" when nothing plain is on record. */
  line: string;
  /** Said before a yes that costs money, reaches other people or can't be taken back. */
  care: string;
  /** What waits on it by name and its minutes, from the shared order (world.ts `whyFor`); absent when no record says. */
  why?: string | null;
  /** Such a yes is asked for twice when the card itself is always deliberate. */
  confirm: boolean;
  yes: { label: string; does: Does };
  /** A permission's own no; null for "Not now", which changes nothing. */
  no: { label: string; does: Does } | null;
  /** The card's other answers, behind "Something else". */
  others: ZenChoice[];
  card: DecisionCard | null;
  exact: string | null;
}

const sentenceOf = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);
const small = (text: string) => text.charAt(0).toLowerCase() + text.slice(1).replace(/[.]+$/, "");

/** Words in a card that carries no facts of its own, but may cost, reach people or destroy. */
const WEIGHTY = /\$\s?\d|\b(?:pay|buy|purchase|charge|invoice|refund|spend|publish|deploy|release|go(?:es)? live|customers?|subscribers?|send(?:s|ing)?|email|delete|remove|erase|production)\b/i;

/** What to know before saying yes, from the card's own facts. A harmless one says nothing. */
export function careOf(card: DecisionCard, choice: Pick<ZenChoice, "label" | "consequence">): string {
  const { plain } = card;
  if (!plain?.request) return WEIGHTY.test(`${card.title} ${choice.label} ${choice.consequence}`) ? "Arcadia can't say for certain what this costs, who sees it, or whether it can be undone." : "";
  const said = [];
  if (/^unknown/i.test(plain.cost)) said.push("Arcadia can't tell what it costs.");
  else if (!/^(?:free|nothing|usually nothing|no cost)/i.test(plain.cost)) said.push(zenWords(plain.cost) ? `It costs ${small(plain.cost)}.` : "Check what it costs before saying yes.");
  if (/^unknown/i.test(plain.seenBy)) said.push("Arcadia can't tell who will see it.");
  else if (/everyone|customer|subscriber|visit|follow|reviewer|people/i.test(plain.seenBy)) said.push(zenWords(plain.seenBy) ? `Seen by ${small(plain.seenBy)}.` : "Check who will see it before saying yes.");
  if (/^unknown/i.test(plain.undo)) said.push("Arcadia can't tell whether it can be undone.");
  else if (!/^(?:yes|nothing changes)/i.test(plain.undo)) said.push(zenWords(plain.undo) ? `Can it be undone? ${sentenceOf(plain.undo)}` : "Check whether it can be undone before saying yes.");
  return said.join(" ");
}

const SHOW = { label: "Show me", does: { kind: "open" } } as const;

function askOf(card: DecisionCard, key: string, projects: ProjectSummary[]): Decision {
  const view = zenAskView(askedPlainly(card), projects);
  const base = { key, project: card.project, at: card.project, sentence: view.sentence, line: view.line, care: "", confirm: false, no: null, others: [], card, exact: view.exact };
  if (view.lookCloser) return { ...base, line: "", yes: SHOW };
  const all = [...view.big, ...view.other];
  const does = (choice: ZenChoice): Does => ({ kind: "answer", card, choice });
  // Only a worker waiting for a permission has a no worth a button of its own; any other no is a choice too, kept behind "Something else".
  const safeId = card.questionKey.startsWith("permit:") ? (card.plain?.safe.optionId ?? null) : null;
  const safe = all.find((choice) => choice.optionId !== null && choice.optionId === safeId) ?? null;
  // A yes is what Arcadia recommends, or the only answer there is. A real choice between things is shown, never guessed.
  const recommended = all.find((choice) => choice.optionId !== null && choice.optionId === card.recommended && choice !== safe);
  const left = all.filter((choice) => choice !== safe);
  const go = recommended ?? (safe || left.length === 1 ? left[0] : undefined);
  if (!go) return { ...base, confirm: view.confirm, yes: SHOW, others: all };
  const care = go.optionId === null ? "" : careOf(card, go);
  const consequence = inPlainWords(go.consequence, projects, "");
  return {
    ...base,
    line: consequence.title || view.line,
    exact: base.exact ?? (go.consequence.trim() ? consequence.exact ?? null : null),
    care,
    confirm: view.confirm || (care !== "" && !card.plain?.request),
    yes: { label: go.label, does: does(go) },
    no: safe && { label: safe.label, does: does(safe) },
    others: all.filter((choice) => choice !== go && choice !== safe)
  };
}

/** What to know before one of the card's other answers, and whether to ask for it twice: the first answer's own warning isn't about these. */
export function careFor(decision: Decision, does: Does): { care: string; twice: boolean } {
  if (does.kind !== "answer") return { care: "", twice: false };
  const care = does.choice.optionId === null ? "" : careOf(does.card, does.choice);
  return { care, twice: decision.confirm || (care !== "" && !does.card.plain?.request) };
}

/** What the wait before an answer goes, with its Undo, is kept under (client/answerSoon.ts). */
export const waitKey = ({ key, card }: Decision): string => card?.id ?? key;

/** Finished changes never ask this way: they have the merge button (components/MergeDock.tsx). */
export function decisionOf(front: Exclude<Front, { kind: "merge" }>, projects: ProjectSummary[]): Decision {
  const base = { key: front.key, project: frontProject(front), at: frontProject(front), line: "", care: "", confirm: false, no: null, others: [], card: null, exact: null };
  if (front.kind === "ask") return askOf(front.card, front.key, projects);
  if (front.kind === "cause") {
    const { title, body } = front.cause;
    const headline = inPlainWords(title, projects, "Several things need the same help.");
    const line = inPlainWords(body, projects, "");
    return { ...base, at: front.cause.members[0]?.card.project ?? null, sentence: headline.title, line: line.title, yes: SHOW, exact: [headline.exact, line.exact].filter(Boolean).join("\n") || null };
  }
  if (front.kind === "work" && front.stopped) {
    const { taskId, canRetry } = front.stopped;
    const { title, exact } = inPlainWords(frontTitle(front), projects, "One step");
    const name = exact ? title : `“${title.replace(/[.?!]+$/, "")}”`;
    const says = { ...base, exact: exact ?? null };
    return canRetry
      ? { ...says, sentence: `${name} stopped. Try again?`, line: "Nobody is on it now. A fresh agent starts on it.", yes: { label: "Try again", does: { kind: "retry", key: front.key, project: front.work.project, taskId } } }
      : { ...says, sentence: `${name} stopped, and nobody is on it.`, line: "Another try won't help until something changes.", yes: SHOW };
  }
  const { title, exact } = inPlainWords(frontTitle(front), projects, front.kind === "work" ? "There's a step only you can do." : front.kind === "site" ? SITE_WORDS : "Something needs setting up.");
  return { ...base, sentence: sentenceOf(title), line: front.kind === "work" ? "This one takes a few steps." : "", yes: SHOW, card: front.kind === "fix" ? front.card : null, exact: exact ?? null };
}
