import { withoutCode } from "../design/titles.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Status } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { go, usePlace, type Place } from "../client/router.ts";
import { planStatus, taskStatus } from "../design/status.ts";
import { normalize } from "../voice/grammar.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { needsYouNow } from "../design/attention.ts";
import { setUi, useUi, uiNow } from "../client/ui.ts";

interface Item {
  id: string;
  label: string;
  /** Where it is, in words: "Private Practice Now · plan". */
  where: string;
  status: Status | null;
  place: Place;
  cardId?: string;
}

/**
 * Go anywhere in two keystrokes (Ctrl+K or Cmd+K): places, projects, the
 * Cards that need you, and this project's plans, tasks, proposals and docs.
 * A combobox with a listbox, so screen readers and the keyboard get the same
 * thing the eye does.
 */
/** Where focus returns when the switcher closes: whatever opened it. */
let opener: HTMLElement | null = null;

/** Opens the switcher from elsewhere (the phone header's menu), returning focus to `from` on close. */
export function openSwitcher(from: HTMLElement | null): void {
  opener = from;
  setUi({ switcher: true });
}

export function Switcher({ button = true }: { button?: boolean }) {
  const { switcher: open } = useUi();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (uiNow().switcher) close();
        else openSwitcher(document.activeElement as HTMLElement | null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      {button && (
        <button type="button" className="btn btn-quiet" onClick={(e) => openSwitcher(e.currentTarget)} aria-label="Go to (Ctrl+K)" title="Go to (Ctrl+K or Cmd+K)">
          <SearchGlyph />
        </button>
      )}
      {open && <SwitcherDialog onClose={close} />}
    </>
  );
}

function close(): void {
  setUi({ switcher: false });
  const back = opener;
  opener = null;
  if (back?.isConnected) back.focus();
}

export function SearchGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10.5 10.5 L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function SwitcherDialog({ onClose }: { onClose: () => void }) {
  const place = usePlace();
  const slug = place.name === "project" ? place.slug : null;
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const project = useRead(`project:${slug ?? "-"}`, (s) => (slug ? s.project(slug) : Promise.resolve(null)));
  const docs = useRead(`docs:${slug ?? "-"}`, (s) => (slug ? s.docs(slug) : Promise.resolve(null)));
  const voice = useVoice();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [
      { id: "everything", label: "Everything", where: "What needs you, what is moving, what finished", status: null, place: { name: "everything" } },
      { id: "focus", label: "Focus", where: "Every project's next steps", status: null, place: { name: "board", step: null, home: "full" } },
      { id: "home", label: "Portfolio", where: "Every project", status: null, place: { name: "portfolio" } }
    ];
    const titleOf = (s: string) => portfolio.data?.projects.find((p) => p.slug === s)?.title ?? s;
    for (const c of cards.data ?? []) {
      if (!needsYouNow(c)) continue;
      out.push({ id: `card-${c.id}`, label: withoutCode(c.title), where: `${titleOf(c.project)} · card`, status: c.kind === "failed" || c.kind === "fix-it" ? "failed" : "attention", place: { name: "project", slug: c.project, tab: "map", sheet: null }, cardId: c.id });
    }
    for (const p of portfolio.data?.projects ?? []) {
      out.push({ id: `p-${p.slug}`, label: p.title, where: "Project", status: p.health, place: { name: "project", slug: p.slug, tab: "map", sheet: null } });
    }
    const p = project.data;
    if (p) {
      for (const tab of ["docs", "crew"] as const) out.push({ id: `tab-${tab}`, label: tab === "docs" ? "Docs" : "Crew", where: p.title, status: null, place: { name: "project", slug: p.slug, tab, sheet: null } });
      for (const plan of p.plans) {
        out.push({ id: `plan-${plan.id}`, label: plan.title, where: `${p.title} · plan`, status: planStatus(plan.status, p.tasks.filter((t) => t.planId === plan.id)), place: { name: "project", slug: p.slug, tab: "map", sheet: { kind: "plan", id: plan.id } } });
      }
      for (const task of p.tasks) {
        out.push({ id: `task-${task.id}`, label: withoutCode(task.title), where: `${p.title} · task`, status: taskStatus(task.status), place: { name: "project", slug: p.slug, tab: "map", sheet: { kind: "task", id: task.id } } });
      }
    }
    for (const d of docs.data?.entries ?? []) {
      if (!slug) break;
      out.push({ id: `doc-${d.path}`, label: d.title, where: `${project.data?.title ?? slug} · doc`, status: null, place: { name: "project", slug, tab: "docs", sheet: { kind: "doc", id: d.path } } });
    }
    out.push({ id: "remote", label: "Remote", where: "Use this device as the remote for a big screen", status: null, place: { name: "remote" } });
    // Ideas last: many matching ideas must never push a place (Remote, a doc) past the 40 shown.
    if (p) {
      for (const pr of p.proposals) {
        out.push({ id: `prop-${pr.id}`, label: pr.title, where: `${p.title} · idea`, status: null, place: { name: "project", slug: p.slug, tab: "map", sheet: { kind: "proposal", id: pr.id } } });
      }
    }
    return out;
  }, [portfolio.data, cards.data, project.data, docs.data, slug]);

  const q = normalize(query);
  const shown = (q ? items.filter((i) => q.split(" ").every((w) => normalize(`${i.label} ${i.where}`).includes(w))) : items).slice(0, 40);
  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (item.cardId) voice?.setFocusCardId(item.cardId);
    go(item.place);
    onClose();
  };
  const optId = (i: number) => `switch-opt-${i}`;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="switcher panel" role="dialog" aria-modal="true" aria-label="Go to">
        <input
          ref={input}
          className="field"
          role="combobox"
          aria-expanded="true"
          aria-controls="switch-list"
          aria-activedescendant={shown[active] ? optId(active) : undefined}
          aria-autocomplete="list"
          placeholder="Go to a project, card, plan, task or doc"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, shown.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              pick(shown[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "Tab") e.preventDefault(); // keep focus in the dialog
          }}
        />
        <ul id="switch-list" role="listbox" aria-label="Places" className="switch-list">
          {shown.map((item, i) => (
            <li
              key={item.id}
              id={optId(i)}
              role="option"
              aria-selected={i === active}
              className="switch-item"
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(item)}
            >
              {item.status ? <StatusGlyph status={item.status} size="sm" /> : <span className="sz-sm" aria-hidden="true" />}
              <span className="switch-text">
                <span className="switch-label">{item.label}</span>
                <span className="t-label switch-where">{item.where}</span>
              </span>
            </li>
          ))}
          {shown.length === 0 && <li className="empty">Nothing matches “{query}”.</li>}
        </ul>
        <div className="sr-only" aria-live="polite">
          {`${shown.length} ${shown.length === 1 ? "result" : "results"}`}
        </div>
      </div>
    </>
  );
}
