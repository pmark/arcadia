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
import { DeploymentMenuCard } from "../components/DeploymentMenuCard.tsx";
import { Stale } from "../components/Reading.tsx";
import { useRead, useWrite } from "../client/data.tsx";
import { hostVoice, unlockedPlayer } from "../client/catchUp.ts";
import { cardMenu, cardVoice, changes, stepVoice, confirms, hear, isEcho, menuPrompt, menuSentence, pageItems, readBack, stepMenu, topMenu, type Menu, type MenuAction, type MenuItem, type Waiting } from "../voice/menu.ts";
import { listenForAnswer, openMic, pickEars, type EarsKind } from "../voice/ears.ts";
import { earcon, speak as deviceSpeak, stopSpeaking } from "../voice/speech.ts";

type Phase = "off" | "speaking" | "listening" | "working";
/** One press of Listen. Every await checks it is still the current one (a quick Stop and Listen starts another). */
interface Session {
  abort: AbortController;
  player: HTMLAudioElement | null;
  mic: MediaStream | null;
  ears: EarsKind;
}

/** How long the mic waits for an answer to start, after a question. */
const ANSWER_WINDOW_MS = 8000;
/** A read-back waits this long for yes. */
const YES_WINDOW_MS = 30_000;
const HELP = "Say a number to choose. Say back, more, repeat, or stop.";
/** The pause after the listening sound before the mic records. */
const LISTEN_DELAY_MS = 400;

export function VoiceMenu() {
  const cards = useRead("menu:cards", (s) => s.cards());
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
  live.current = { cards: cards.data?.filter((card) => !card.answer) ?? [], steps: board.data?.steps ?? [] };
  const deployments = cards.data?.filter((card) => card.deployment) ?? [];
  const pendingDeployments = deployments.filter((card) => !card.answer || card.deployment?.result?.state === "approved"
    || card.deployment?.result?.state === "deploying" || card.deployment?.result?.state === "verifying");
  const recentDeployments = deployments.filter((card) => !pendingDeployments.includes(card)).slice(0, 5);
  // Before a session, the screen shows the live top menu.
  useEffect(() => {
    if (phase === "off") setMenu(topMenu(waiting(live.current.cards, live.current.steps)));
  }, [phase, cards.data, board.data, waiting]);

  const session = useRef<Session | null>(null);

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
  const sayAs = useCallback(async (s: Session, words: string) => {
    if (session.current !== s) return;
    lastSaid.current = words;
    setCaption(words);
    setPhase("speaking");
    let blob: Blob | null;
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
          s.abort.signal.addEventListener("abort", () => resolve(), { once: true });
          s.player!.play().catch(() => resolve());
        });
      } finally {
        URL.revokeObjectURL(url);
      }
      return;
    }
    if (session.current === s) await deviceSpeak(words);
  }, []);

  /** The last thing Arcadia said, so its own words heard back by the mic are dropped (echo). */
  const lastSaid = useRef("");
  /** Listens once after a question; "" when nothing was heard. */
  const listenAs = useCallback(async (s: Session): Promise<string> => {
    if (session.current !== s || s.ears === "none") return "";
    earcon("heard", true);
    // Let the earcon and any Bluetooth delay finish before the mic records.
    await new Promise((r) => setTimeout(r, LISTEN_DELAY_MS));
    if (session.current !== s) return "";
    setPhase("listening");
    // A failure on the Mac is not silence: it is said, and the session stops.
    const words = await listenForAnswer(s.ears, { windowMs: ANSWER_WINDOW_MS, stream: s.mic, signal: s.abort.signal });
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
    async (action: MenuAction, said: string | null = null): Promise<{ ok: boolean; words: string; now: { cards: DecisionCard[]; steps: BoardStep[] } }> => {
      const now = await fresh();
      const out = (ok: boolean, words: string, after = now) => ({ ok, words, now: after });
      if (action.kind === "answer") {
        const card = now.cards.find((c) => c.id === action.cardId);
        if (!card || card.answer) return out(false, "That card was already answered elsewhere. Nothing changed.");
        // The card may have changed since its menu was spoken: voice still may not answer it, or its option is gone.
        // `said` is the spoken confirmation, re-judged against the card as it is now (null: a tap, confirmed on screen).
        if (said !== null && (cardVoice(card) === "screen" || !confirms(said, action, card))) return out(false, "That card changed since I read it. Nothing changed.");
        if (action.optionId && !card.options.some((o) => o.id === action.optionId)) return out(false, "That option is gone. Nothing changed.");
        const done = await run((src) => src.answerCard(card.id, { optionId: action.optionId, note: "Answered by voice (voice menu)" }));
        const label = action.optionId ? card.options.find((o) => o.id === action.optionId)?.label : "Seen";
        const after = { cards: now.cards.filter((c) => c.id !== card.id), steps: now.steps };
        return done ? out(true, `Answered: ${label}.`, after) : out(false, "That didn't go through. Nothing changed.");
      }
      if (action.kind === "step-done") {
        const step = now.steps.find((st) => st.code === action.code);
        if (!step || step.doneAt) return out(false, "That step is already done. Nothing changed.");
        if (said !== null && !stepVoice(step)) return out(false, "That step now needs your screen. Nothing changed.");
        const done = await run((src) => src.markStep(step.code, { done: true }));
        const after = { cards: now.cards, steps: now.steps.filter((st) => st.code !== step.code) };
        return done ? out(true, `Done: ${step.title.replace(/[.?!]*$/, "")}.`, after) : out(false, "That didn't go through. Nothing changed.");
      }
      return out(false, "");
    },
    [fresh, run]
  );

  /** The conversation: speak a menu, listen, follow the choice, until stop or nothing is left. */
  const loop = useCallback(
    async (s: Session, first: Menu) => {
      const alive = () => session.current === s;
      const say = (w: string) => sayAs(s, w);
      const listen = async () => {
        try {
          return await listenAs(s);
        } catch (error) {
          if (alive()) await say(`Listening failed on this host: ${error instanceof Error ? error.message : String(error)} Stopped.`);
          if (alive()) end();
          return null;
        }
      };
      let current = first;
      const stack: Menu[] = [];
      let silences = 0;
      let lead = "";
      while (alive()) {
        setMenu(current);
        await say(`${lead}${menuSentence(current)}`);
        lead = "";
        if (!alive()) return;
        if (current.items.length === 0) {
          earcon("done", true);
          return end();
        }
        const words = await listen();
        if (words === null || !alive()) return;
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
          lead = `${action.why} `;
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
        // A change: read it back, and act only on a confirmation heard within 30 seconds of it.
        const card = action.kind === "answer" ? live.current.cards.find((c) => c.id === action.cardId) : undefined;
        const step = action.kind === "step-done" ? live.current.steps.find((st) => st.code === action.code) : undefined;
        const back = readBack(action, { card, step });
        if (!back || (action.kind === "answer" && (!card || cardVoice(card) === "screen"))) {
          lead = "That isn't waiting any more. Nothing changed. ";
          stack.length = 0;
          current = topMenu(waiting(live.current.cards, live.current.steps));
          continue;
        }
        await say(back);
        if (!alive()) return;
        const askedAt = Date.now();
        const said = await listen();
        if (said === null || !alive()) return;
        const ok = confirms(said, action, card);
        if (ok && Date.now() - askedAt < YES_WINDOW_MS) {
          const result = await act(action, said);
          if (!alive()) return;
          earcon(result.ok ? "done" : "refused", true);
          stack.length = 0;
          current = topMenu(waiting(result.now.cards, result.now.steps));
          lead = `${result.words} `;
          continue;
        }
        lead = ok ? "That expired. Nothing changed. " : "Cancelled. Nothing changed. ";
      }
    },
    [sayAs, listenAs, end, menuFor, act, waiting]
  );

  const start = useCallback(async () => {
    if (session.current) return end();
    // Everything a phone allows only inside a tap happens here, before anything is awaited for long.
    const s: Session = { abort: new AbortController(), player: unlockedPlayer(), mic: null, ears: "none" };
    const micPromise = openMic();
    session.current = s;
    setPhase("working");
    const [mic, kind] = await Promise.all([micPromise, pickEars()]);
    // Stopped (and maybe started again) while the mic was being asked for: this mic belongs to no one.
    if (session.current !== s) return mic?.getTracks().forEach((t) => t.stop());
    s.mic = mic;
    s.ears = kind === "host" && !mic ? ("webkitSpeechRecognition" in window || "SpeechRecognition" in window ? "browser" : "none") : kind;
    setEars(s.ears);
    const first = topMenu(waiting(live.current.cards, live.current.steps));
    if (s.ears === "none") {
      setMenu(first);
      await sayAs(s, `I can't listen on this device yet. Tap a number instead. ${menuSentence(first)}`);
      if (session.current === s) end();
      return;
    }
    await loop(s, first);
  }, [end, loop, sayAs, waiting]);

  /** A tap on a numbered button: the same as saying its number, when no session runs. */
  const tap = useCallback(
    async (item: MenuItem) => {
      if (session.current) return;
      if (item.action.kind === "screen") {
        if (item.action.deploymentId) document.getElementById(`deployment-${item.action.deploymentId}`)?.focus();
        setCaption(item.action.deploymentId ? item.action.why : `${item.action.why} Open it from the Focus Board or the Project.`);
        return;
      }
      if (changes(item.action)) {
        const card = item.action.kind === "answer" ? live.current.cards.find((c) => item.action.kind === "answer" && c.id === item.action.cardId) : undefined;
        const step = item.action.kind === "step-done" ? live.current.steps.find((st) => item.action.kind === "step-done" && st.code === item.action.code) : undefined;
        if (!window.confirm(readBack(item.action, { card, step }).replace(/ Say yes, or cancel\.$/, ""))) return;
        const result = await act(item.action, null);
        setCaption(result.words);
        setMenu(topMenu(waiting(result.now.cards, result.now.steps)));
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
      <button type="button" className="voice-menu-listen" data-phase={phase} onClick={() => void start()}>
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
      <Stale read={cards} />
      {pendingDeployments.length + recentDeployments.length > 0 && (
        <section className="stack" aria-labelledby="menu-deployments">
          <h2 className="t-label" id="menu-deployments">Deployments</h2>
          {[...pendingDeployments, ...recentDeployments].map((card) => (
            <DeploymentMenuCard key={card.id} card={card} projectTitle={title(card.project)} disabled={busy || cards.state !== "ready"} />
          ))}
        </section>
      )}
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
