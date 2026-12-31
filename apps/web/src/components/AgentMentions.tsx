import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { usePersonaNames } from "../client/personaNames.tsx";
import { personaName } from "../contract/personaNames.ts";
import { agentsMatching } from "../design/agentMentions.ts";
import { Insignia } from "./Insignia.tsx";

/** An @ mention being written, as opposed to an email address or a finished mention. */
function mentionAt(text: string, caret: number) {
  const match = /(?:^|[\s([{])@([\p{L}\p{M}\p{N}'’. -]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1];
  return { start: caret - query.length - 1, query: query.toLowerCase() };
}

export function useAgentMentions(field: RefObject<HTMLTextAreaElement | null>, text: string, change: (text: string) => void) {
  usePersonaNames();
  const id = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const restoreCaret = useRef<number | null>(null);
  const menu = useRef<HTMLUListElement>(null);
  const mention = caret === null ? null : mentionAt(text, caret);
  const agents = mention ? agentsMatching(mention.query, personaName) : [];

  useLayoutEffect(() => {
    if (restoreCaret.current === null) return;
    field.current?.setSelectionRange(restoreCaret.current, restoreCaret.current);
    restoreCaret.current = null;
  }, [caret, field, text]);

  function close() {
    setCaret(null);
  }

  function choose(name: string) {
    const input = field.current;
    if (!input || input.selectionStart !== caret || input.selectionEnd !== caret || !mention) {
      close();
      return;
    }
    const tail = text.slice(caret);
    const suffix = mention.query.endsWith(" ") ? tail : tail.replace(/^[\p{L}\p{M}\p{N}'’.-]*/u, "");
    const address = `${text.slice(0, mention.start)}@${name}`;
    const separator = /^\s/.test(suffix) ? "" : " ";
    restoreCaret.current = address.length + (separator || suffix.startsWith(" ") ? 1 : 0);
    change(address + separator + suffix);
    close();
    input.focus();
  }

  function open() {
    const input = field.current;
    if (!input) return;
    input.focus();
    if (mention) {
      close();
      return;
    }
    const end = input.selectionEnd;
    const before = text.slice(0, end);
    const after = text.slice(end);
    const address = before + (before && !/[\s([{]$/.test(before) ? " @" : "@");
    const separator = after && !/^\s/.test(after) ? " " : "";
    restoreCaret.current = address.length;
    change(address + separator + after);
    setCaret(address.length);
  }

  function edit(input: HTMLTextAreaElement) {
    const next = mentionAt(input.value, input.selectionStart);
    const writingMention = next && (next.start === mention?.start || text[next.start] !== "@");
    change(input.value);
    setCaret(writingMention ? input.selectionStart : null);
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!mention || event.nativeEvent.isComposing) return false;
    if (event.key === "ArrowDown" && agents.length) menu.current?.querySelector("button")?.focus();
    else if (event.key === "Enter" && !event.shiftKey) {
      if (agents[0]) choose(agents[0].name);
    }
    else if (event.key === "Escape") close();
    else return false;
    event.preventDefault();
    return true;
  }

  const button = (
    <button type="button" className="btn btn-quiet ask-mention-button" aria-label="Mention an agent"
      aria-expanded={!!mention} aria-controls={mention ? id : undefined} onClick={open}
      onMouseDown={(event) => { if (event.button === 0 && document.activeElement === field.current) event.preventDefault(); }}>
      @
    </button>
  );
  const picker = mention && (
    <div id={id} className="ask-mention-picker">
      <p className="sr-only" role="status">{agents.length ? `${agents.length} agents` : "No matching agents"}</p>
      {agents.length ? (
        <ul ref={menu} className="ask-mention-list" aria-label="Agents">
          {agents.map(({ persona, name, label }) => (
            <li key={persona}>
              <button type="button" className="btn btn-quiet ask-mention-choice" onClick={() => choose(name)}
                // Keep the draft focused without cancelling WebKit's touch click.
                onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}>
                <Insignia persona={persona} decorative />
                <span><strong>{name}</strong><span className="t-small">{label}</span></span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="t-small ask-mention-empty" aria-hidden="true">No matching agents</p>}
    </div>
  );

  return { button, picker, close, edit, keyDown, closeIfMoved: (input: HTMLTextAreaElement) => {
    if (mention && (input.selectionStart !== caret || input.selectionEnd !== caret)) close();
  } };
}
