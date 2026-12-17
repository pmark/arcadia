import { useEffect } from "react";
import type { ConversationMessage, LoopTask, Persona, PersonaId } from "../contract/operator.ts";
import { receiptHerald, receiptOf, stepWords, type Receipt, type ReceiptHerald, type TurnLike } from "../design/receipt.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";

const nameFrom = (people: Persona[]) => (id: PersonaId) => people.find((p) => p.id === id)?.name ?? id.charAt(0).toUpperCase() + id.slice(1);

/**
 * The receipt under an operator's bubble (design/receipt.ts): each step
 * reached so far, a tick before each, in the order they happened.
 */
export function ReceiptLine({ receipt, people, coordinator, className = "" }: { receipt: Receipt; people: Persona[]; coordinator: PersonaId; className?: string }) {
  const nameOf = nameFrom(people);
  return (
    <p className={`receipt t-label ${className}`.trim()} data-receipt={receipt.steps[receipt.steps.length - 1]}>
      {receipt.steps.map((step) => (
        <span key={step} className="receipt-step" data-step={step}>
          <TickGlyph />
          {stepWords(step, receipt, nameOf, coordinator)}
        </span>
      ))}
    </p>
  );
}

/**
 * Every operator message's receipt, by message id. The turn's own message counts before the refetched log carries it.
 * `coordinatorOff`: the host's status lookup answered "not live" (client/coordinator.ts `known`), never a guess.
 */
export function receiptsOf(messages: ConversationMessage[], tasks: LoopTask[], turn: (TurnLike & { said: ConversationMessage | null }) | null | undefined, coordinatorOff = false): Map<string, Receipt> {
  const all = turn?.said && !messages.some((m) => m.id === turn.said!.id) ? [...messages, turn.said] : messages;
  const out = new Map<string, Receipt>();
  for (const m of all) {
    const r = receiptOf(m, { messages: all, tasks, turn, coordinatorOff });
    if (r) out.set(m.id, r);
  }
  return out;
}

/**
 * Says each new receipt step once when voice is on: the caption always, and
 * aloud when read-back is on (VoiceProvider say). Without voice it does nothing.
 * Null receipts mean the log isn't read yet: the first look must see what is
 * already there, so it is never read out as news.
 */
export function useReceiptVoice(project: string, receipts: Map<string, Receipt> | null, people: Persona[], coordinator: PersonaId, herald: ReceiptHerald = receiptHerald) {
  const voice = useVoice();
  const say = voice?.say;
  // Speech replaces what is being said, so news waits for the voice to finish.
  const busy = !!voice?.speaking;
  const nameOf = nameFrom(people);
  const sig = receipts ? [...receipts].map(([id, r]) => `${id}:${r.steps.join(",")}`).join(";") : null;
  useEffect(() => {
    if (!say || !receipts || busy) return;
    const list = [...receipts].map(([id, receipt]) => ({ id, receipt }));
    const news = herald.news(project, list, (step, r) => stepWords(step, r, nameOf, coordinator));
    // One sentence, so a second message's news doesn't cut the first off.
    if (news.length) say(news.join(" "));
    // sig stands for the receipts: a new map with the same steps is no news.
  }, [say, busy, project, sig, coordinator, herald]);
}

function TickGlyph() {
  return (
    <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5 L6.5 11.5 L12.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
