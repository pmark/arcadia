/**
 * The voice menu (docs/design/voice-menu/README.md): small numbered menus
 * composed, at the moment they are spoken, from what really waits on the
 * operator, and a resolver for what they say back. Pure, so it is tested
 * without a browser. Choosing grants nothing: a change becomes a read-back
 * that the session acts on only after a spoken yes.
 */
import { withoutCode } from "../design/titles.ts";
import type { BoardStep, DecisionCard } from "../contract/operator.ts";
import { needsYouNow } from "../design/attention.ts";
import { needsSentence, type Needs } from "../views/one.ts";
import { normalize, numberWord } from "./grammar.ts";
import { cardSentence, plural } from "./sentences.ts";

/** At most this many items are spoken at once; the rest wait for "more". */
export const PAGE = 5;

/** What one numbered item does when chosen. */
export type MenuAction =
  | { kind: "open-card"; cardId: string }
  | { kind: "open-step"; code: string }
  | { kind: "answer"; cardId: string; optionId: string | null }
  | { kind: "step-done"; code: string }
  | { kind: "back" }
  | { kind: "read-steps"; code: string }
  /** Listed so the operator knows it waits, but answered only on the screen (§4.6). */
  | { kind: "screen"; why: string };

export interface MenuItem {
  /** The words spoken after its number, and drawn on its button. */
  words: string;
  /** Extra words a listener may say to pick it (its label, its project). */
  keys: string[];
  action: MenuAction;
}

export interface Menu {
  /** What this menu is about, for "repeat" and the screen's heading. */
  title: string;
  /** Spoken before the items. */
  intro: string;
  items: MenuItem[];
  /** Spoken after the items: what to say next. */
  prompt: string;
  /** Which page of items is spoken (0-based). */
  page: number;
  /** "top" lists what waits; a card or step menu goes back to it. */
  level: "top" | "card" | "step";
}

export interface Waiting {
  cards: DecisionCard[];
  steps: BoardStep[];
  /** A Project's title by slug. */
  title: (slug: string) => string;
  /** The home screen's list (views/oneFacts.ts useNeeds), so what was put off isn't asked and the number is the same one. */
  needs: Needs;
  /** How many of those this menu can't hold, such as finished changes: they wait on the screen. */
  elsewhere: number;
}

const end = (s: string) => s.trim().replace(/[.?!:;,]*$/, "");

/** Of what needs the operator: the cards, oldest first, with any that arrived since the list was made; then their own Focus Board steps not done or parked. */
export function waitingItems({ cards, steps, needs }: Pick<Waiting, "cards" | "steps" | "needs">): { cards: DecisionCard[]; steps: BoardStep[] } {
  return {
    cards: cards.filter((c) => needsYouNow(c) && !needs.aside.has(`card:${c.id}`)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    steps: steps.filter((s) => s.kind === "you" && !s.doneAt && !s.parked && needs.keys.has(`step:${s.code}`))
  };
}

/**
 * How a card may be answered by voice (design §4.6). Routine and "check" cards
 * with plain words: a spoken yes. A card without plain words: saying the
 * option's own label, so a stray "yes" from the room can't answer it. Cards
 * the rules always ask about (always-ask, never-routine) and fix-it cards
 * (credentials, settings, links): on the screen only.
 */
export function cardVoice(card: DecisionCard): "yes" | "label" | "screen" {
  if (card.kind === "fix-it" || card.fixIt || card.options.length === 0) return "screen";
  const tier = card.plain?.tier;
  if (tier === "always-ask" || tier === "never-routine") return "screen";
  if (card.plain?.request) return "yes";
  // Answered by saying an option's label: a label that is itself a yes word would let a stray yes answer it.
  return card.options.some((o) => YES.test(normalize(o.label))) ? "screen" : "label";
}

/** A Focus Board step can be ticked by voice only when nothing in it needs the screen: no command to paste, no link to open. */
export function stepVoice(step: BoardStep): boolean {
  return !(step.instructions ?? []).some((i) => i.command || i.link);
}

/** The top menu: what needs the operator, numbered. */
export function topMenu(w: Waiting, page = 0): Menu {
  const { cards, steps } = waitingItems(w);
  const items: MenuItem[] = [
    ...cards.map((c): MenuItem => {
      const words = `${w.title(c.project)}: ${end(c.plain?.request ? c.plain.sentence : withoutCode(c.title))}`;
      return c.kind !== "product-outage" && cardVoice(c) === "screen"
        ? { words: `${words}, on your screen`, keys: [], action: { kind: "screen", why: c.kind === "fix-it" || c.fixIt ? "It needs a setting or a sign-in on the screen." : "Arcadia always asks this one on the screen." } }
        : { words, keys: [c.title, c.plain?.sentence ?? "", w.title(c.project)], action: { kind: "open-card", cardId: c.id } };
    }),
    ...steps.map((s): MenuItem => ({
      words: `${w.title(s.project)}: ${end(s.title)}, your step${stepVoice(s) ? "" : ", on your screen"}`,
      keys: stepVoice(s) ? [s.title, s.code, w.title(s.project)] : [],
      action: stepVoice(s) ? { kind: "open-step", code: s.code } : { kind: "screen", why: "It has a command to paste or a link to open." }
    }))
  ];
  const n = items.length;
  return {
    title: "What needs you",
    // An answer just given is out of the list before the records are read again, so the number is counted from the list.
    intro: needsSentence({ count: n + w.elsewhere || (w.needs.sure ? 0 : null), putOff: w.needs.putOff }) +
      (w.elsewhere === 0 ? "" : n === 0 ? w.elsewhere === 1 ? " It waits on your screen." : " They wait on your screen." : ` ${w.elsewhere} ${w.elsewhere === 1 ? "waits" : "wait"} on your screen.`),
    items,
    prompt: n === 0 ? "" : more(n, page) ? "Say a number, or say more." : "Say a number.",
    page,
    level: "top"
  };
}

/** What needs the operator that the menu doesn't list. */
export function elsewhereOf(w: Pick<Waiting, "cards" | "steps" | "needs">): number {
  const { cards, steps } = waitingItems(w);
  const counted = cards.filter(({ id }) => w.needs.keys.has(`card:${id}`)).length + steps.length;
  return Math.max(0, (w.needs.count ?? 0) - counted);
}

/** A card's own menu: its options with their consequences, the recommended one named. */
export function cardMenu(card: DecisionCard, projectTitle: string): Menu {
  const head = card.plain?.request ? end(card.plain.sentence) : end(withoutCode(card.title));
  if (card.kind === "product-outage") {
    return {
      title: head,
      intro: cardSentence(card, projectTitle),
      items: [{ words: "Back", keys: ["back"], action: { kind: "back" } }],
      prompt: "Say back to return.",
      page: 0,
      level: "card"
    };
  }
  if (card.options.length === 0) {
    return {
      title: head,
      intro: `${projectTitle}. ${head}.${card.body ? ` ${firstSentence(card.body)}` : ""}`,
      items: [
        { words: "Seen: clear it", keys: ["seen", "clear", "clear it", "done"], action: { kind: "answer", cardId: card.id, optionId: null } },
        { words: "Back", keys: ["back"], action: { kind: "back" } }
      ],
      prompt: "Say a number, or back.",
      page: 0,
      level: "card"
    };
  }
  // One word for the suggested option everywhere: a card with plain words suggests its safe pick, else its recommendation.
  const safe = card.plain?.safe.optionId ? card.options.findIndex((o) => o.id === card.plain!.safe.optionId) : -1;
  const rec = safe >= 0 ? -1 : card.options.findIndex((o) => o.id === card.recommended);
  return {
    title: head,
    intro: `${projectTitle}. ${head}?`.replace(/\?\?$/, "?"),
    items: [
      ...card.options.map((o) => ({ words: `${end(o.label)}: ${end(o.consequence)}`, keys: [o.label], action: { kind: "answer" as const, cardId: card.id, optionId: o.id } })),
      { words: "Back", keys: ["back"], action: { kind: "back" as const } }
    ],
    prompt: `${rec >= 0 ? `Recommended: ${rec + 1}. ` : safe >= 0 ? `Safe pick: ${safe + 1}. ` : ""}Say a number, or back.`,
    page: 0,
    level: "card"
  };
}

/** One of the operator's own Focus Board steps: done, its instructions, or back. */
export function stepMenu(step: BoardStep, projectTitle: string): Menu {
  const how = (step.instructions ?? []).length > 0;
  return {
    title: end(step.title),
    intro: `${projectTitle}. Your step: ${end(step.title)}.${step.minutes ? ` About ${plural(step.minutes, "minute")}.` : ""}`,
    items: [
      { words: "Done: I've done it", keys: ["done", "ive done it", "finished", "tick it"], action: { kind: "step-done", code: step.code } },
      ...(how ? [{ words: "Read the steps", keys: ["read the steps", "read", "how"], action: { kind: "read-steps" as const, code: step.code } }] : []),
      { words: "Back", keys: ["back", "not yet", "later"], action: { kind: "back" } }
    ],
    prompt: "Say a number, or back.",
    page: 0,
    level: "step"
  };
}

/** The menu as one spoken passage: intro, the page's numbered items, "and N more", the prompt. */
export function menuSentence(menu: Menu): string {
  const shown = pageItems(menu);
  const first = menu.page * PAGE;
  // Each page is numbered from 1, so a listener only ever says one to five.
  const lines = shown.map((it, i) => `${i + 1}, ${end(it.words)}.`);
  const rest = menu.items.length - first - shown.length;
  // A later page skips the intro.
  return [menu.page === 0 ? menu.intro : "", ...lines, rest > 0 ? `And ${rest} more.` : "", menuPrompt(menu)].filter(Boolean).join(" ");
}

/** What to say next; the last page doesn't offer "more". */
export function menuPrompt(menu: Menu): string {
  return menu.items.length > (menu.page + 1) * PAGE ? menu.prompt : menu.prompt.replace(/, or say more\./, ".");
}

export function pageItems(menu: Menu): MenuItem[] {
  return menu.items.slice(menu.page * PAGE, menu.page * PAGE + PAGE);
}

/** What the listener said, against the menu on screen. */
export type Heard =
  | { kind: "item"; item: MenuItem; number: number }
  | { kind: "more" }
  | { kind: "back" }
  | { kind: "repeat" }
  | { kind: "help" }
  | { kind: "stop" }
  | { kind: "yes" }
  | { kind: "cancel" }
  | { kind: "nothing" }
  | { kind: "unknown"; words: string };

// Only whole utterances count as yes; "ok" and "sure" are what people say to someone else in the room (eyes-free §4.3).
const YES = /^(yes|yeah|yep|yup|confirm|do it|go ahead|answer it)$/;
const CANCEL = /^(cancel|no|nope|never mind|nevermind|forget it|dont)$/;

/** Resolves an utterance against a menu: a number (any page), a word from one item, or a control word. */
export function hear(utterance: string, menu: Menu): Heard {
  const t = normalize(utterance).replace(/^(number|option|item|choice) /, "").replace(/^(the )?(number )?/, "");
  if (!t) return { kind: "nothing" };
  if (YES.test(t)) return { kind: "yes" };
  if (CANCEL.test(t)) return { kind: "cancel" };
  if (/^(stop|quiet|be quiet|enough|stop listening)$/.test(t)) return { kind: "stop" };
  if (/^(more|next|next page|what else|and)$/.test(t)) return { kind: "more" };
  if (/^(repeat|say again|again|what|pardon|say that again)$/.test(t)) return { kind: "repeat" };
  if (/^(help|what can i say)$/.test(t)) return { kind: "help" };
  if (/^(back|go back|main menu|top|not yet|later)$/.test(t)) return { kind: "back" };
  const shown = pageItems(menu);
  if (/^(recommended|the recommended one|recommendation|safe pick|the safe one|the safe pick)$/.test(t)) {
    const m = /(?:Recommended|Safe pick): (\d+)/.exec(menu.prompt);
    const n = m ? Number(m[1]) : 0;
    if (n && shown[n - 1]) return { kind: "item", item: shown[n - 1], number: n };
  }
  // A whole-utterance number, one to five, on the page just spoken.
  const n = numberWord(t);
  if (n) return n <= shown.length ? { kind: "item", item: shown[n - 1], number: n } : { kind: "unknown", words: utterance.trim() };
  // "Don't ship it" must never match "Ship it".
  if (/\b(dont|do not|not|never|no)\b/.test(t)) return { kind: "unknown", words: utterance.trim() };
  // A word from exactly one item's label or keys, on this page.
  const hits = shown
    .map((item, i) => ({ item, number: i + 1, keys: (item.keys.length ? [item.words, ...item.keys] : []).map(normalize).filter(Boolean) }))
    .filter(({ keys }) => keys.some((k) => k === t || (t.length >= 4 && (k.includes(t) || (t.includes(k) && k.length >= 4)))));
  if (hits.length === 1) return { kind: "item", item: hits[0].item, number: hits[0].number };
  return { kind: "unknown", words: utterance.trim() };
}

/** The read-back for a change, before "yes". */
export function readBack(action: MenuAction, w: { card?: DecisionCard; step?: BoardStep }): string {
  if (action.kind === "answer" && w.card) {
    if (action.optionId === null) return `Clear ${end(w.card.title)}. Say yes, or cancel.`;
    const o = w.card.options.find((x) => x.id === action.optionId);
    if (!o) return "";
    const confirm = cardVoice(w.card) === "label" ? `To answer, say ${end(o.label)}. Or say cancel.` : "Say yes, or cancel.";
    return `${end(o.label)}, for ${end(w.card.plain?.request ? w.card.plain.sentence : w.card.title)}. ${end(o.consequence)}. ${confirm}`;
  }
  if (action.kind === "step-done" && w.step) {
    const next = w.step.planTask ? " Its plan's next steps can then start." : "";
    return `Mark your step done: ${end(w.step.title)}. Only if you really did it.${next} Say yes, or cancel.`;
  }
  return "";
}

/**
 * Whether what was heard confirms a change: a spoken yes, or, for a card
 * answered by its label (cardVoice "label"), the option's own label.
 */
export function confirms(heard: string, action: MenuAction, card?: DecisionCard): boolean {
  const t = normalize(heard);
  if (action.kind === "answer" && card && cardVoice(card) === "label") {
    const o = card.options.find((x) => x.id === action.optionId);
    return !!o && t === normalize(o.label);
  }
  return YES.test(t);
}

/** True when the words heard are Arcadia's own last sentence, or most of it, picked up by the mic. */
export function isEcho(heard: string, said: string): boolean {
  const h = normalize(heard).split(" ").filter((w) => w.length > 2);
  if (h.length < 3) return false;
  const s = new Set(normalize(said).split(" "));
  return h.filter((w) => s.has(w)).length / h.length >= 0.8;
}

/** True when an action changes a record and so waits for yes. */
export function changes(action: MenuAction): boolean {
  return action.kind === "answer" || action.kind === "step-done";
}

function more(n: number, page: number): boolean {
  return n > (page + 1) * PAGE;
}

function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const m = /^(.{1,200}?[.!?])(\s|$)/.exec(flat);
  return m ? m[1] : flat.slice(0, 200);
}
