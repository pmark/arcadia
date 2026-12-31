import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { usePersonaNames } from "../client/personaNames.tsx";
import { personaName } from "../contract/personaNames.ts";
import { agentsMatching, draftAgentSuggestions } from "../design/agentMentions.ts";
import { Insignia } from "./Insignia.tsx";

/** An @ mention being written, as opposed to an email address or a finished mention. */
function mentionAt(text: string, caret: number) {
  const match = /(?:^|[\s([{])@([\p{L}\p{M}\p{N}'’.-]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1];
  const rest = text.slice(caret).match(/^[\p{L}\p{M}\p{N}'’.-]*/u)?.[0] ?? "";
  return { start: caret - query.length - 1, end: caret + rest.length, query };
}

export function useAgentMentions(field: RefObject<HTMLTextAreaElement | null>, text: string, change: (text: string) => void) {
  usePersonaNames();
  const id = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [search, setSearch] = useState<{ draft: string; start: number; end: number; query: string } | null>(null);
  const restoreCaret = useRef<number | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const mention = caret === null ? null : mentionAt(text, caret);
  const lookup = search?.draft === text ? search : null;
  const searching = lookup !== null;
  const target = lookup ?? mention;
  const agents = target ? agentsMatching(target.query, personaName, searching ? "task" : "name") : [];
  const suggestions = target ? [] : draftAgentSuggestions(text, personaName);

  useLayoutEffect(() => {
    if (searching) searchField.current?.focus();
  }, [searching]);

  useLayoutEffect(() => {
    if (restoreCaret.current === null) return;
    field.current?.setSelectionRange(restoreCaret.current, restoreCaret.current);
    restoreCaret.current = null;
  }, [caret, field, text]);

  function close() {
    setCaret(null);
    setSearch(null);
  }

  function choose(name: string) {
    const input = field.current;
    if (!input || !target || (!searching && (input.selectionStart !== caret || input.selectionEnd !== caret))) {
      close();
      return;
    }
    const before = text.slice(0, target.start);
    const suffix = text.slice(target.end);
    const prefix = before && !/[\s([{]$/.test(before) ? " " : "";
    const address = `${before}${prefix}@${name}`;
    const separator = /^\s/.test(suffix) ? "" : " ";
    restoreCaret.current = address.length + (separator || suffix.startsWith(" ") ? 1 : 0);
    change(address + separator + suffix);
    close();
    input.focus();
  }

  function open() {
    const input = field.current;
    if (!input) return;
    if (searching) {
      close();
      input.focus();
      return;
    }
    setSearch({
      draft: text,
      start: mention?.start ?? input.selectionEnd,
      end: mention?.end ?? input.selectionEnd,
      query: ""
    });
    setCaret(null);
  }

  function edit(input: HTMLTextAreaElement) {
    const next = mentionAt(input.value, input.selectionStart);
    change(input.value);
    setSearch(null);
    setCaret(next ? input.selectionStart : null);
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean {
    if (!target || event.nativeEvent.isComposing) return false;
    if (event.key === "ArrowDown" && agents.length) menu.current?.querySelector("button")?.focus();
    else if (event.key === "Enter" && !event.shiftKey) {
      if (agents[0]) choose(agents[0].name);
    } else if (event.key === "Escape") {
      close();
      field.current?.focus();
    }
    else return false;
    event.preventDefault();
    return true;
  }

  const button = (
    <button type="button" className="btn btn-quiet ask-mention-button" aria-label="Mention an agent (@)"
      aria-expanded={!!target} aria-controls={target ? id : undefined} onClick={open}
      onMouseDown={(event) => { if (event.button === 0 && document.activeElement === field.current) event.preventDefault(); }}>
      @
    </button>
  );
  const picker = target && (
    <div id={id} className="ask-mention-picker">
      {lookup && (
        <input type="search" className="field ask-mention-search" ref={searchField}
          aria-label="Search by name or task" placeholder="Search by name or task" autoComplete="off"
          value={lookup.query} onKeyDown={keyDown}
          onChange={(event) => setSearch({ ...lookup, query: event.currentTarget.value })} />
      )}
      {agents.length > 0 && <p className="sr-only" role="status">{agents.length} agents</p>}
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
      ) : <p className="t-small ask-mention-empty" role="status">
        {searching ? "No matching agents" : "No matching names. Open @ to search by task."}
      </p>}
    </div>
  );
  const hints = (
    <div className="ask-agent-hints row-tight" aria-live="polite" aria-atomic="true">
      {suggestions.length > 0 && (
        <>
          <span className="t-small">Agent suggestions</span>
          <ul className="row-tight" aria-label="Agent suggestions">
            {suggestions.map(({ persona, name, label }) => (
              <li className="row-tight t-small" key={persona}>
                <Insignia persona={persona} size="sm" decorative />
                {name} · {label}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  return { button, picker, hints, close, edit, keyDown, closeIfMoved: (input: HTMLTextAreaElement) => {
    if (mention && (input.selectionStart !== caret || input.selectionEnd !== caret)) close();
  } };
}
