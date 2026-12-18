/**
 * The voice menu, a Lab experiment (docs/design/voice-menu/README.md): one
 * press of Listen, then Arcadia speaks small numbered menus composed from what
 * really waits on the operator (open cards, their own Focus Board steps),
 * listens for a number or a word after each question, reads every change back
 * and acts only on a spoken yes. The same menu is drawn as large numbered
 * buttons, so voice and screen never disagree.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardStep, DecisionCard } from "../contract/operator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { hostVoice, unlockedPlayer } from "../client/catchUp.ts";
import { cardMenu, changes, confirms, hear, isEcho, menuPrompt, menuSentence, pageItems, readBack, stepMenu, topMenu, type Menu, type MenuAction, type MenuItem, type Waiting } from "../voice/menu.ts";
import { listenForAnswer, openMic, pickEars, type EarsKind } from "../voice/ears.ts";
import { earcon, speak as deviceSpeak, stopSpeaking } from "../voice/speech.ts";

type Phase = "off" | "speaking" | "listening" | "working";

/** How long the mic waits for an answer to start, after a question. */
const ANSWER_WINDOW_MS = 8000;
/** A read-back waits this long for yes. */
const YES_WINDOW_MS = 30_000;
const HELP = "Say a number to choose. Say back, more, repeat, or stop.";
/** The pause after the listening sound before the mic records. */
const LISTEN_DELAY_MS = 400;

export function VoiceMenu() {
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const board = useRead("board", (s) => s.board());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const { run } = useWrite();

  const title = useCallback((slug: string) => portfolio.data?.projects.find((p) => p.slug === slug)?.title ?? slug, [portfolio.data]);
  const waiting = useCallback((c: DecisionCard[], b: BoardStep[]): Waiting => ({ cards: c, steps: b, title }), [title]);

  const [phase, setPhase] = useState<Phase>("off");
  const [menu, setMenu] = useState<Menu>(() => topMenu({ cards: [], steps: [], title: (s) => s }));
  const [caption, setCaption] = useState("");
  const [ears, setEars] = useState<EarsKind | null>(null);

  const live = useRef({ cards: [] as DecisionCard[], steps: [] as BoardStep[] });
  live.current = { cards: cards.data ?? [], steps: board.data?.steps ?? [] };
  // Before a session, the screen shows the live top menu.
  useEffect(() => {
    if (phase === "off") setMenu(topMenu(waiting(live.current.cards, live.current.steps)));
  }, [phase, cards.data, board.data, waiting]);

  const session = useRef<{ abort: AbortController; player: HTMLAudioElement | null; mic: MediaStream | null; ears: EarsKind } | null>(null);

  const end = useCallback(() => {
    const s = session.current;
    session.current = null;
    s?.abort.abort();
    s?.player?.pause();
    s?.mic?.getTracks().forEach((t) => t.stop());
    stopSpeaking();
    setPhase("off");
  }, []);
  useEffect(() => end, [end]);

  /** Speaks in Arcadia's voice (the host), else the device's; resolves when it has finished. */
  const say = useCallback(async (words: string) => {
    const s = session.current;
    if (!s) return;
    lastSaid.current = words;
    setCaption(words);
    setPhase("speaking");
    let blob: Blob | null = null;
    try {
      blob = await hostVoice(words, s.abort.signal);
    } catch {
      blob = null;
    }
    if (s.abort.signal.aborted) return;
    if (blob && s.player) {
      const url = URL.createObjectURL(blob);
      try {
        s.player.src = url;
        await new Promise<void>((resolve) => {
          s.player!.onended = () => resolve();
          s.player!.onerror = () => resolve();
          s.abort.signal.addEventListener("abort", () => resolve());
          s.player!.play().catch(() => resolve());
        });
      } finally {
        URL.revokeObjectURL(url);
      }
      return;
    }
    await deviceSpeak(words);
  }, []);

  /** The last thing Arcadia said, so its own words heard back by the mic are dropped (echo). */
  const lastSaid = useRef("");
  /** Listens once after a question; "" when nothing was heard. */
  const listen = useCallback(async (): Promise<string> => {
    const s = session.current;
    if (!s || s.ears === "none") return "";
    earcon("heard", true);
    // Let the earcon and any Bluetooth delay finish before the mic records.
    await new Promise((r) => setTimeout(r, LISTEN_DELAY_MS));
    if (session.current !== s) return "";
    setPhase("listening");
    const words = await listenForAnswer(s.ears, { windowMs: ANSWER_WINDOW_MS, stream: s.mic, signal: s.abort.signal }).catch(() => "");
    if (session.current === s) setPhase("working");
    return isEcho(words, lastSaid.current) ? "" : words;
  }, []);

  /** Fresh records, read at the moment they are needed (a card may have been answered elsewhere). */
  const fresh = useCallback(async () => {
    const [c, b] = await Promise.all([run((src) => src.cards({ open: true })), run((src) => src.board())]);
    return { cards: c ?? live.current.cards, steps: b?.steps ?? live.current.steps };
  }, [run]);

  const menuFor = useCallback(
    async (action: MenuAction): Promise<Menu | string> => {
      // Opening a menu changes nothing, so the records on screen do; act() re-reads before any change.
      const now = live.current;
      if (action.kind === "open-card") {
        const card = now.cards.find((c) => c.id === action.cardId && !c.answer);
        return card ? cardMenu(card, title(card.project)) : "That card was already answered.";
      }
      if (action.kind === "open-step") {
        const step = now.steps.find((st) => st.code === action.code && !st.doneAt);
        return step ? stepMenu(step, title(step.project)) : "That step is already done.";
      }
      return topMenu(waiting(now.cards, now.steps));
    },
    [title, waiting]
  );

  /** Acts on a change after yes, re-reading its object first. Returns the result sentence. */
  const act = useCallback(
    async (action: MenuAction): Promise<{ ok: boolean; words: string }> => {
      const now = await fresh();
      if (action.kind === "answer") {
        const card = now.cards.find((c) => c.id === action.cardId);
        if (!card || card.answer) return { ok: false, words: "That card was already answered elsewhere. Nothing changed." };
        const done = await run((src) => src.answerCard(card.id, { optionId: action.optionId, note: "Answered by voice (voice menu)" }));
        const label = action.optionId ? card.options.find((o) => o.id === action.optionId)?.label : "Seen";
        return done ? { ok: true, words: `Answered: ${label}.` } : { ok: false, words: "That didn't go through. Nothing changed." };
      }
      if (action.kind === "step-done") {
        const step = now.steps.find((st) => st.code === action.code);
        if (!step || step.doneAt) return { ok: false, words: "That step is already done. Nothing changed." };
        const done = await run((src) => src.markStep(step.code, { done: true }));
        return done ? { ok: true, words: `Done: ${step.title.replace(/[.?!]*$/, "")}.` } : { ok: false, words: "That didn't go through. Nothing changed." };
      }
      return { ok: false, words: "" };
    },
    [fresh, run]
  );

  /** The conversation: speak a menu, listen, follow the choice, until stop or nothing is left. */
  const loop = useCallback(
    async (first: Menu) => {
      let current = first;
      const stack: Menu[] = [];
      let silences = 0;
      let lead = "";
      while (session.current) {
        setMenu(current);
        await say(`${lead}${menuSentence(current)}`);
        lead = "";
        if (!session.current) return;
        if (current.items.length === 0) {
          earcon("done", true);
          return end();
        }
        const words = await listen();
        if (!session.current) return;
        const h = hear(words, current);
        if (h.kind === "nothing") {
          silences += 1;
          if (silences >= 2) {
            await say("Stopped. Press Listen to start again.");
            return end();
          }
          lead = "I didn't hear anything. ";
          continue;
        }
        silences = 0;
        if (h.kind === "stop") {
          await say("Stopped.");
          return end();
        }
        if (h.kind === "repeat") continue;
        if (h.kind === "help") {
          lead = `${HELP} `;
          continue;
        }
        if (h.kind === "more") {
          const next = (current.page + 1) * 5 < current.items.length ? current.page + 1 : 0;
          current = { ...current, page: next };
          continue;
        }
        if (h.kind === "back" || h.kind === "cancel" || (h.kind === "item" && h.item.action.kind === "back")) {
          const up = stack.pop();
          current = up ? ((await menuFor({ kind: "back" })) as Menu) : current;
          if (!up && h.kind === "cancel") lead = "Nothing to cancel. ";
          continue;
        }
        if (h.kind === "yes") {
          lead = "Nothing is waiting for yes. ";
          continue;
        }
        if (h.kind === "unknown") {
          earcon("refused", true);
          lead = `I didn't catch ${h.words ? `"${h.words}"` : "that"}. `;
          continue;
        }
        const item: MenuItem = h.item;
        const action = item.action;
        if (action.kind === "screen") {
          lead = `${action.why} It stays on your screen. `;
          continue;
        }
        if (action.kind === "read-steps") {
          const step = live.current.steps.find((st) => st.code === action.code);
          lead = `${(step?.instructions ?? []).map((i, n) => `Step ${n + 1}: ${"text" in i ? String((i as { text: unknown }).text) : ""}.`).join(" ")} `;
          continue;
        }
        if (!changes(action)) {
          const next = await menuFor(action);
          if (typeof next === "string") {
            lead = `${next} `;
            current = (await menuFor({ kind: "back" })) as Menu;
            stack.length = 0;
          } else {
            stack.push(current);
            current = next;
          }
          continue;
        }
        // A change: read it back, and act only on a spoken yes within 30 seconds.
        const card = action.kind === "answer" ? live.current.cards.find((c) => c.id === action.cardId) : undefined;
        const step = action.kind === "step-done" ? live.current.steps.find((st) => st.code === action.code) : undefined;
        const back = readBack(action, { card, step });
        const askedAt = Date.now();
        await say(back);
        if (!session.current) return;
        const said = await listen();
        if (!session.current) return;
        const ok = confirms(said, action, card);
        if (ok && Date.now() - askedAt < YES_WINDOW_MS) {
          const result = await act(action);
          earcon(result.ok ? "done" : "refused", true);
          stack.length = 0;
          current = (await menuFor({ kind: "back" })) as Menu;
          lead = `${result.words} `;
          continue;
        }
        lead = ok ? "That expired. Nothing changed. " : "Cancelled. Nothing changed. ";
      }
    },
    [say, listen, end, menuFor, act]
  );

  const start = useCallback(async () => {
    if (session.current) return end();
    // Everything a phone allows only inside a tap happens here, before anything is awaited for long.
    const player = unlockedPlayer();
    const abort = new AbortController();
    const micPromise = openMic();
    session.current = { abort, player, mic: null, ears: "none" };
    setPhase("working");
    const [mic, kind] = await Promise.all([micPromise, pickEars()]);
    if (!session.current) return mic?.getTracks().forEach((t) => t.stop());
    const chosen: EarsKind = kind === "host" && !mic ? (navigator && "webkitSpeechRecognition" in window ? "browser" : "none") : kind;
    session.current = { abort, player, mic, ears: chosen };
    setEars(chosen);
    const first = topMenu(waiting(live.current.cards, live.current.steps));
    if (chosen === "none") await say("I can't listen on this device yet. Tap a number instead.");
    if (chosen === "none") {
      setMenu(first);
      await say(menuSentence(first));
      return end();
    }
    await loop(first);
  }, [end, loop, say, waiting]);

  /** A tap on a numbered button: the same as saying its number, when no session runs. */
  const tap = useCallback(
    async (item: MenuItem) => {
      if (session.current) return;
      if (item.action.kind === "screen") return setCaption(`${item.action.why} Open it from the Focus Board or the Project.`);
      if (changes(item.action)) {
        const card = item.action.kind === "answer" ? live.current.cards.find((c) => item.action.kind === "answer" && c.id === item.action.cardId) : undefined;
        const step = item.action.kind === "step-done" ? live.current.steps.find((st) => item.action.kind === "step-done" && st.code === item.action.code) : undefined;
        if (!window.confirm(readBack(item.action, { card, step }).replace(/ Say yes, or cancel\.$/, ""))) return;
        const result = await act(item.action);
        setCaption(result.words);
        setMenu(topMenu(waiting(live.current.cards, live.current.steps)));
        return;
      }
      const next = await menuFor(item.action);
      if (typeof next === "string") setCaption(next);
      else setMenu(next);
    },
    [act, menuFor, waiting]
  );

  const shown = pageItems(menu);
  const first = menu.page * 5;
  const busy = phase !== "off";
  return (
    <section className="voice-menu" aria-labelledby="voice-menu-title">
      <h1 id="voice-menu-title" className="t-heading">
        Voice menu <span className="t-small voice-menu-lab">Lab experiment</span>
      </h1>
      <button type="button" className="voice-menu-listen" data-phase={phase} onClick={() => void start()} aria-pressed={busy}>
        {phase === "off" ? "Listen" : phase === "listening" ? "Listening… (press to stop)" : phase === "speaking" ? "Speaking… (press to stop)" : "Stop"}
      </button>
      <p className="t-small voice-menu-how">
        {ears === "none"
          ? "This device can't listen yet, so tap a number."
          : "Press Listen once. Arcadia reads what needs you, then listens: say a number, back, more, repeat or stop. Every change is read back and waits for your yes."}
      </p>
      <p className="voice-menu-caption" aria-live={busy ? "off" : "polite"}>
        {caption}
      </p>
      <h2 className="t-label">{menu.title}</h2>
      <p>{menu.intro}</p>
      <ol className="voice-menu-items" aria-live="off">
        {shown.map((item, i) => (
          <li key={`${menu.title}-${first + i}`}>
            <button type="button" className="voice-menu-item" onClick={() => void tap(item)} disabled={busy}>
              <span className="voice-menu-n" aria-hidden="true">
                {i + 1}
              </span>
              <span>{item.words}</span>
            </button>
          </li>
        ))}
      </ol>
      {menu.items.length > first + shown.length && (
        <button type="button" className="voice-menu-more" onClick={() => setMenu({ ...menu, page: menu.page + 1 })} disabled={busy}>
          More ({menu.items.length - first - shown.length})
        </button>
      )}
      {menuPrompt(menu) && <p className="t-small voice-menu-how">{menuPrompt(menu)}</p>}
      {menu.level !== "top" && !busy && !menu.items.some((i) => i.action.kind === "back") && (
        <button type="button" className="voice-menu-more" onClick={() => setMenu(topMenu(waiting(live.current.cards, live.current.steps)))}>
          Back
        </button>
      )}
    </section>
  );
}
