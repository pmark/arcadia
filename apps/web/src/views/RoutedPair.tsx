import { withoutCode } from "../design/titles.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ConversationMessage, DecisionCard, Persona, PersonaId } from "../contract/operator.ts";
import type { ThreadSummary } from "../contract/threads.ts";
import { useBump, useSource } from "../client/data.tsx";
import { moveRouted, newThreadFor, ROUTED_MORE_MS, type Moved } from "../client/route.ts";
import { Message, Streaming, type MarkOf } from "./Conversation.tsx";
import type { Pending } from "../client/talk.tsx";
import type { FullProject } from "./Project.tsx";
import type { Receipt } from "../design/receipt.ts";

/** How long a press is held before it opens Move and New. */
const LONG_PRESS_MS = 500;

/**
 * The message just sent from the room and Rowan's answer, above the composer
 * (room/design.md). The message carries its thread's mark (the name opens the
 * thread); the answer streams under it. Unsure: one question, up to three
 * threads plus New. Move shows for ROUTED_MORE_MS, and a long-press offers
 * Move and New. Every target is at least 44 units.
 */
export function RoutedPair({
  said,
  reply,
  pending,
  messages,
  threads,
  project,
  people,
  cards,
  coordinator,
  mark,
  replyMark,
  receipt = null,
  onBusy,
  startMenu = "closed"
}: {
  said: ConversationMessage;
  reply: ConversationMessage | null;
  pending: Pending | undefined;
  messages: ConversationMessage[];
  threads: ThreadSummary[];
  project: FullProject;
  people: Persona[];
  cards: Map<string, DecisionCard>;
  coordinator: PersonaId;
  mark: MarkOf | null;
  replyMark: MarkOf | null;
  /** What has happened to the message so far (design/receipt.ts). */
  receipt?: Receipt | null;
  /** True while a question or the menu waits on the operator: the pair doesn't fold then. */
  onBusy?: (busy: boolean) => void;
  /** The menu as first drawn (tests draw it open; a long-press or ··· opens it in use). */
  startMenu?: "closed" | "open" | "move";
}) {
  const slug = project.slug;
  const source = useSource();
  const bump = useBump();
  const [more, setMore] = useState(true);
  const [menu, setMenu] = useState<"closed" | "open" | "move">(startMenu);
  const [answered, setAnswered] = useState(false);
  const [moved, setMoved] = useState<Moved | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const press = useRef<number | undefined>(undefined);

  // ··· is offered for a few seconds after the message is filed; after that, a long-press.
  useEffect(() => {
    setMore(true);
    const t = window.setTimeout(() => setMore(false), ROUTED_MORE_MS);
    return () => window.clearTimeout(t);
  }, [said.id]);

  const asking = !!said.route && !said.route.sure && !answered && !moved;
  const waiting = !!pending && !reply && pending.said?.id === said.id;
  useEffect(() => onBusy?.(asking || menu !== "closed" || moving), [asking, menu, moving]);

  const act = async (run: () => Promise<Moved>) => {
    if (moving || waiting) return;
    setMoving(true);
    setFailed(null);
    try {
      const done = await run();
      setMoved(done);
      setAnswered(true);
      setMenu("closed");
      bump();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      setMoving(false);
    }
  };
  const moveTo = (key: string) => act(() => moveRouted(source, slug, messages, said, key));
  const fresh = () => act(() => newThreadFor(source, slug, messages, said));
  const undo = async () => {
    if (!moved) return;
    try {
      await moved.undo();
      setMoved(null);
      bump();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
  };

  const here = said.thread?.key ?? null;
  const choices = said.route?.choices ?? [];
  // Move offers the threads the router weighed, then the list's own order.
  const targets = [...choices, ...threads.filter((t) => !t.done).map((t) => ({ key: t.key, title: t.title }))].filter((t, i, all) => t.key !== here && all.findIndex((x) => x.key === t.key) === i).slice(0, 5);
  const holdStart = () => {
    window.clearTimeout(press.current);
    press.current = window.setTimeout(() => setMenu("open"), LONG_PRESS_MS);
  };
  const holdEnd = () => window.clearTimeout(press.current);

  return (
    <section className="room-routed stack" aria-label="Just said">
      <div
        className="room-routed-said"
        onPointerDown={holdStart}
        onPointerUp={holdEnd}
        onPointerLeave={holdEnd}
        onPointerCancel={holdEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu("open");
        }}
      >
        <ol className="msgs" role="list">
          <Message message={said} project={project} people={people} cards={cards} anchor={false} mark={mark} receipt={receipt} coordinator={coordinator} />
          {reply && <Message message={reply} project={project} people={people} cards={cards} anchor={false} mark={replyMark} />}
          {pending && !pending.reply && pending.said?.id === said.id && <Streaming pending={pending} persona={coordinator} people={people} />}
        </ol>
      </div>

      {asking && (
        <div className="room-routed-ask row-tight" role="group" aria-label="Which thread is this?">
          {!said.route?.question && <span className="t-small">Which thread?</span>}
          {choices.map((c) => (
            <Choice key={c.key} disabled={moving || waiting} onClick={() => void moveTo(c.key)} label={`In ${withoutCode(c.title)}`}>
              {withoutCode(c.title)}
            </Choice>
          ))}
          <Choice disabled={moving || waiting} onClick={() => void fresh()} label="New thread for it">
            New
          </Choice>
        </div>
      )}

      <div className="row-tight room-routed-tools">
        {(more || menu !== "closed") && !asking && (
          <button type="button" className="btn btn-quiet room-routed-more" disabled={moving || waiting} aria-haspopup="menu" aria-expanded={menu !== "closed"} aria-label="Move to another thread" onClick={() => setMenu(menu === "closed" ? "move" : "closed")}>
            Move
          </button>
        )}
        {menu === "open" && (
          <span className="row-tight" role="menu" aria-label="Change its thread">
            <Choice role="menuitem" onClick={() => setMenu("move")} label="Move to another thread">
              Move
            </Choice>
            <Choice role="menuitem" onClick={() => void fresh()} label="New thread for it">
              New
            </Choice>
          </span>
        )}
        {menu === "move" && (
          <span className="row-tight" role="menu" aria-label="Move to">
            {targets.map((t) => (
              <Choice key={t.key} role="menuitem" disabled={moving || waiting} onClick={() => void moveTo(t.key)} label={`Move to ${withoutCode(t.title)}`}>
                {withoutCode(t.title)}
              </Choice>
            ))}
            <Choice role="menuitem" disabled={moving || waiting} onClick={() => void fresh()} label="New thread for it">New</Choice>
          </span>
        )}
        {moved && (
          <span className="row-tight" role="status">
            <span className="t-small">Moved to {withoutCode(moved.title)}.{moved.workerCorrection && ` ${moved.workerCorrection}`}{said.route?.question && " Send the instruction there when you’re ready."}</span>
            <Choice onClick={() => void undo()} label={`Undo: move it back`}>
              Undo
            </Choice>
          </span>
        )}
      </div>
      {failed && (
        <p className="t-small" role="alert">
          {failed}
        </p>
      )}
    </section>
  );
}

function Choice({ children, onClick, label, role, disabled }: { children: ReactNode; onClick: () => void; label: string; role?: string; disabled?: boolean }) {
  return (
    <button type="button" className="btn btn-quiet room-routed-choice" role={role} aria-label={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
