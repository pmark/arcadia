import { useState } from "react";
import type { ConversationMessage } from "../contract/operator.ts";
import { useBump, useSource } from "../client/data.tsx";
import { moveAcross, type MovedAcross } from "../client/oneConversation.ts";

/**
 * Move on the operator's own message in the one conversation: one tap on
 * another Project files it there, with its reply, and leaves no copy behind
 * (contract/messageMove.ts). The new label shows only after the host has
 * moved it. Undo puts it back in the thread it left; it never reruns work.
 */
export function MoveToProject({ message, slugs, titleOf }: { message: ConversationMessage; slugs: string[]; titleOf: (slug: string) => string }) {
  const source = useSource();
  const bump = useBump();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState<MovedAcross | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!source.moveMessage) return null;
  const others = slugs.filter((s) => s !== message.project);
  if (!others.length && !moved) return null;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      bump();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const moveTo = (to: string) => run(async () => {
    setMoved(await moveAcross(source, message.project, message.id, to));
    setOpen(false);
  });
  const undo = () => run(async () => {
    await moved?.undo();
    setMoved(null);
  });

  return (
    <div className="companion-move row-tight">
      {moved ? (
        <span className="row-tight" role="status">
          <span className="t-small">Moved to {titleOf(moved.project)} · {moved.title}.</span>
          <button type="button" className="btn btn-quiet companion-move-choice" disabled={busy} onClick={() => void undo()} aria-label="Undo: move it back">
            Undo
          </button>
        </span>
      ) : (
        <>
          <button type="button" className="btn btn-quiet companion-move-choice" disabled={busy} aria-expanded={open} aria-label="Move to another Project" onClick={() => setOpen(!open)}>
            Move
          </button>
          {open && (
            <span className="row-tight" role="group" aria-label="Move to">
              {others.map((s) => (
                <button key={s} type="button" className="btn btn-quiet companion-move-choice" disabled={busy} onClick={() => void moveTo(s)} aria-label={`Move to ${titleOf(s)}`}>
                  {titleOf(s)}
                </button>
              ))}
            </span>
          )}
        </>
      )}
      {problem && <p className="t-small" role="alert">{problem}</p>}
    </div>
  );
}
