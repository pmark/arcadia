/**
 * The voice controller (docs/design/UX-VISION.md §5): push-to-talk or typed
 * commands in, plain sentences out, spoken when read-back is on and always
 * captioned. It acts only through the OperatorSource verbs the screen already
 * uses, so a spoken answer is the same record as a tap.
 *
 * Rules it keeps:
 * - Anything that seals a record (answer a Card, add a task, start a plan,
 *   send words to the coordinator) is read back first and waits for "yes"
 *   (§3.9). "No", "cancel" or silence drops it and nothing changes: silence
 *   is a turn that hears no words, or YES_WINDOW.ms after the read-back ends
 *   with no answer (docs/design/eyes-free-loop/README.md §4).
 * - Pausing is reversible, so it happens at once and offers "undo".
 * - Arcadia speaks only in answer to the operator; arrivals get an earcon and
 *   a caption, never unprompted speech (§3.7).
 */
import { withoutCode } from "../design/titles.ts";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { About, DecisionCard, LoopProject } from "../contract/operator.ts";
import { parseThreadKey, type ThreadSummary } from "../contract/threads.ts";
import { readThreads } from "../client/threads.ts";
import { EARLIER_EVENT, matchThread, threadOfCard } from "../design/thread.ts";
import { notifyWrote, useOverHttp, useRead, useSourceWithRefresh } from "../client/data.tsx";
import { coordinatorStatus, streamTurn } from "../client/coordinator.ts";
import { go, href, parse as parsePlace, usePlace, type Place } from "../client/router.ts";
import { openCompanion } from "../client/talk.tsx";
import { lastRouted, moveRouted, newThreadFor } from "../client/route.ts";
import { pref, setPref } from "../client/labs.ts";
import { isZenHome, lastLooked, lastProject, savedHome } from "../client/zen.ts";
import { homeReadsLive, hostReachable } from "../client/network.ts";
import { priorityRequests } from "../components/WorkPriority.tsx";
import { askForPlan } from "../client/zenPlan.ts";
import { finishedLine, planReadBack, suggestProjects, tellMe, zenProjectName, zenState, zenWords } from "../views/zen.ts";
import { useSession } from "../client/session.tsx";
import { placeLabel, useHandoff } from "../client/handoff.ts";
import { rememberedPairs } from "../client/pairing.ts";
import { HELP_SENTENCE, matchProject, parse, resolveOption, type Command } from "./grammar.ts";
import { cardSentence, confirmSentence, earlierSentence, frontSentence, planStartResult, planStartSentence, portfolioSummary, projectSentence, replyReadBack, threadSentence } from "./sentences.ts";
import { waitsOnYou } from "../design/brief.ts";
import { needsSentence, NEEDS_UNKNOWN, type Needs } from "../views/one.ts";
import { useNeeds } from "../views/oneFacts.ts";
import { startRefusal } from "../design/plans.ts";
import { earcon, listenOnce, recognitionAvailable, speak, speechAvailable, stopSpeaking, type Earcon, type Listening } from "./speech.ts";
import { receiptHerald } from "../design/receipt.ts";
import { useAnnouncer } from "../client/announcer.tsx";
import { needsYouNow } from "../design/attention.ts";
import { personaName, setPersonaNames, withNames } from "../contract/personaNames.ts";
import { openScreen, screenAsked } from "../contract/screens.ts";

export interface Caption {
  id: number;
  who: "you" | "arcadia" | "phone" | "screen";
  text: string;
}

export type Pending =
  | { kind: "answer"; card: DecisionCard; optionIndex: number }
  | { kind: "add-task"; slug: string; title: string; text: string }
  /** Approves the plan if it is a draft and starts its next ready step (OperatorSource.startPlan). */
  | { kind: "start-plan"; slug: string; title: string; planId: string; planTitle: string }
  | { kind: "tell"; slug: string; title: string; text: string }
  /** "Start something": a request for a draft plan (Zen design §5.3). */
  | { kind: "plan"; slug: string; title: string; text: string }
  /** Words for the open thread: sent about its subject, so they land in it. */
  | { kind: "reply"; slug: string; title: string; about: About; text: string };

export interface VoiceCtx {
  canListen: boolean;
  canSpeak: boolean;
  listening: boolean;
  interim: string;
  speaking: boolean;
  /** A command is running (reading data, sending). */
  working: boolean;
  readBack: boolean;
  setReadBack: (on: boolean) => void;
  sounds: boolean;
  setSounds: (on: boolean) => void;
  captions: Caption[];
  pending: Pending | null;
  focusCardId: string | null;
  setFocusCardId: (id: string | null) => void;
  toggleListen: () => void;
  run: (text: string, spoken?: boolean) => Promise<void>;
  confirm: () => Promise<void>;
  cancel: () => void;
  /** Sentence out: caption, live region, and speech when read-back is on. */
  say: (text: string, tone?: Earcon) => void;
  /** For the remote's buttons and the switcher. */
  exec: (command: Command) => Promise<void>;
  /**
   * Push-to-talk turns from a held button (voice/holdToTalk.ts): beginTurn when the mic opens,
   * endTurn with the words heard, or null when it heard none (silence drops a waiting change).
   */
  beginTurn: () => void;
  endTurn: (words: string | null) => void;
  /**
   * On a paired phone: the operator's choice of the screen that reads replies aloud
   * (docs/design/two-screen/README.md §3.3 Sound). "stage" is kept while the big screen is away,
   * but replies are read on the phone until it is back; `repliesOn` says where they are read now.
   */
  speakOn: "phone" | "stage";
  setSpeakOn: (on: "phone" | "stage") => void;
  repliesOn: "phone" | "stage";
}

const Ctx = createContext<VoiceCtx | null>(null);

/** Null when the voice preview is off. */
export function useVoice(): VoiceCtx | null {
  return useContext(Ctx);
}

const asking = needsYouNow;
/** The remote and Zen's calm home draw no message box: say how to reach one instead of claiming it opened. */
export const NO_MESSAGES = "There's no message box on this screen. Say go to, then a project's name, to talk to Rowan in its room.";

/** How long a read-back waits for "yes" once it has been said; then it lapses and nothing changes. Tests shorten it. */
export const YES_WINDOW = { ms: 30_000 };

/**
 * A task's words as the quick-task line reads them (src/loop/model.ts
 * parseQuickTask): a dictated colon would name a plan, " -- " would start
 * criteria and "@" would pick a persona, so the voice path keeps them out.
 */
export function taskWords(text: string): string {
  return text.replace(/\s*:\s*/g, " ").replace(/-{2,}/g, " ").replace(/@/g, " at ").replace(/\s+/g, " ").trim();
}

/** Keeps what needs the operator at hand for the voice, without drawing the app again with every read. */
function Heed({ into }: { into: { current: Needs } }) {
  const needs = useNeeds();
  useLayoutEffect(() => {
    into.current = needs;
  });
  return null;
}

export function VoiceProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  if (!enabled) return <>{children}</>;
  return <Voice>{children}</Voice>;
}

function Voice({ children }: { children: ReactNode }) {
  const { source, refresh: bump } = useSourceWithRefresh();
  // Every write re-reads here and tells the other devices in the session.
  const refresh = useCallback(() => {
    bump();
    notifyWrote();
  }, [bump]);
  const overHttp = useOverHttp();
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const session = useSession();
  // "Show it on the big screen" and "bring it to my phone": the same verbs as the buttons.
  const handoff = useHandoff();

  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [working, setWorking] = useState(false);
  const [readBack, setReadBackState] = useState(() => pref("readBack", true));
  const [sounds, setSoundsState] = useState(() => pref("sounds", true));
  const [speakOn, setSpeakOnState] = useState<"phone" | "stage">(() => (pref("speakOnStage", false) ? "stage" : "phone"));
  const [captions, setCaptions] = useState<Caption[]>([]);
  // Screen readers hear Arcadia through the app's one live region, queued behind anything else being announced.
  const announcer = useAnnouncer();
  const [pending, setPendingState] = useState<Pending | null>(null);
  const [focusCardId, setFocusCardIdState] = useState<string | null>(null);

  const listener = useRef<Listening | null>(null);
  const yesTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSpoken = useRef("");
  const undo = useRef<{ label: string; run: () => Promise<unknown> } | null>(null);
  const captionId = useRef(0);
  // Refs so async command chains always see the latest values.
  const pendingRef = useRef<Pending | null>(null);
  const focusRef = useRef<string | null>(null);
  const placeRef = useRef<Place>(place);
  placeRef.current = place;
  const readBackRef = useRef(readBack);
  readBackRef.current = readBack;
  const soundsRef = useRef(sounds);
  soundsRef.current = sounds;
  // A paired phone with its big screen here: replies are read aloud where the operator chose.
  const stageHere = handoff.side === "remote" && !!session?.live && session.connected && !!handoff.other && session.devices.some((d) => d.id === handoff.other!.device);
  const repliesOn: "phone" | "stage" = speakOn === "stage" && stageHere ? "stage" : "phone";
  const repliesOnRef = useRef(repliesOn);
  repliesOnRef.current = repliesOn;
  /** What needs the operator, as the screen has it: its number is the one said. */
  const needsRef = useRef<Needs>(NEEDS_UNKNOWN);
  const handoffRef = useRef(handoff);
  handoffRef.current = handoff;

  const setPending = (p: Pending | null) => {
    if (yesTimer.current) clearTimeout(yesTimer.current);
    yesTimer.current = null;
    pendingRef.current = p;
    setPendingState(p);
  };
  const setFocusCardId = useCallback((id: string | null) => {
    focusRef.current = id;
    setFocusCardIdState(id);
  }, []);

  const addCaption = useCallback((who: Caption["who"], text: string) => {
    setCaptions((cs) => [...cs.slice(-5), { id: ++captionId.current, who, text }]);
  }, []);

  /** Says a sentence; resolves when Arcadia's own voice has finished it (at once when the screen reader speaks). */
  const sayOut = useCallback(
    (said: string, tone?: Earcon): Promise<void> => {
      // Arcadia says the operator's agent names, in its own words and in what it reads aloud.
      const text = withNames(said);
      lastSpoken.current = text;
      addCaption("arcadia", text);
      // Read aloud on the big screen the operator chose: the phone stays quiet and asks it to (two-screen §3.3).
      const onStage = readBackRef.current && repliesOnRef.current === "stage";
      // When Arcadia speaks itself, the live region stays quiet, so nothing is said twice.
      if (!readBackRef.current || onStage) announcer.say(text);
      session?.publishCaption("said", text, onStage);
      if (tone) earcon(tone, soundsRef.current);
      return readBackRef.current && !onStage ? speak(text, setSpeaking) : Promise.resolve();
    },
    [addCaption, session, announcer]
  );
  const say = useCallback((text: string, tone?: Earcon) => void sayOut(text, tone), [sayOut]);

  /**
   * The read-back: holds the change as the one pending action and says what it
   * will do. Nothing acts until "yes"; once the sentence ends, YES_WINDOW.ms of
   * silence drops it.
   */
  const propose = (p: Pending, text: string) => {
    setPending(p);
    void sayOut(text).then(() => armYes(p));
  };
  /** Starts (or restarts) the window in which "yes" may answer `p`. */
  const armYes = (p: Pending) => {
    if (pendingRef.current !== p) return;
    if (yesTimer.current) clearTimeout(yesTimer.current);
    yesTimer.current = setTimeout(() => {
      yesTimer.current = null;
      if (pendingRef.current !== p) return;
      setPending(null);
      say("No answer, so nothing changed.", "refused");
    }, YES_WINDOW.ms);
  };

  // Captions from the other devices in the session: the sound-off test holds across devices.
  useEffect(() => {
    if (!session) return;
    return session.onEvent((ev) => {
      if (ev.kind !== "caption") return;
      addCaption(ev.role === "remote" ? "phone" : "screen", ev.who === "heard" ? `“${ev.text}”` : ev.text);
      // The big screen reads a reply aloud when its own paired phone asks: the operator chose to hear it here.
      if (ev.speak && ev.who === "said" && rememberedPairs().some((p) => p.stage.device === session.me && p.remote.device === ev.device)) {
        void speak(ev.text, setSpeaking);
      }
    });
  }, [session, addCaption]);

  const projects = () => portfolio.data?.projects ?? [];
  const placeLabelOf = (p: Place) => placeLabel(p, portfolio.data ?? null);
  const titleOf = (slug: string) => projects().find((p) => p.slug === slug)?.title ?? slug;
  /**
   * The place commands are about. On a paired phone that is the remote, it is what the big screen shows:
   * "open plans" or "tell Rowan" there mean the room on the stage (two-screen §3.4).
   */
  const contextPlace = (): Place => {
    const h = handoffRef.current;
    if (placeRef.current.name === "remote" && h.side === "remote" && h.stageView) return parsePlace(h.stageView.hash);
    return placeRef.current;
  };
  const currentSlug = () => {
    const p = contextPlace();
    return p.name === "project" ? p.slug : null;
  };
  /**
   * On a paired phone that is the remote, a spoken "go" moves the big screen and the phone stays the
   * remote (two-screen §3.4 Go). Returns the big screen's name when it was sent, null to go here.
   */
  const goOnStage = (to: Place, label: string): string | null => {
    const h = handoffRef.current;
    if (placeRef.current.name !== "remote" || h.side !== "remote" || h.viewOn !== "stage" || !h.other || !session?.live) return null;
    session.publishFocus({ hash: href(to), cardId: null, label }, true);
    return h.other.name;
  };

  /** Open questions, this room's first, in the order the screen shows them. */
  const openCards = async (): Promise<DecisionCard[]> => {
    const all = (await source.cards({ open: true })).filter(asking);
    const here = currentSlug();
    return here ? [...all.filter((c) => c.project === here), ...all.filter((c) => c.project !== here)] : all;
  };

  const focused = async (): Promise<{ list: DecisionCard[]; index: number }> => {
    const list = await openCards();
    const i = list.findIndex((c) => c.id === focusRef.current);
    return { list, index: i < 0 ? 0 : i };
  };

  /** The card just named is the one an answer is for. When something else was named, no card is, so an answer names its card first. */
  const focusFirst = (needs: Needs): boolean => {
    const card = needs.first?.kind === "ask" && (!overHttp || hostReachable()) ? needs.first.card.id : null;
    setFocusCardId(card);
    return card !== null;
  };

  const readCard = (list: DecisionCard[], index: number) => {
    const card = list[index];
    setFocusCardId(card.id);
    const of = list.length > 1 ? `Card ${index + 1} of ${list.length}. ` : "";
    say(of + cardSentence(card, titleOf(card.project)));
  };

  /** The thread open on screen (its own address, or a card's), with its summary. */
  const openThread = async (): Promise<{ slug: string; thread: ThreadSummary | null; key: string } | null> => {
    const p = contextPlace();
    if (p.name !== "project" || (p.sheet?.kind !== "thread" && p.sheet?.kind !== "card")) return null;
    const threads = await threadsOf(p.slug);
    const key = p.sheet.kind === "thread" ? p.sheet.id : threadOfCard(p.sheet.id, threads, (await source.cards({ project: p.slug })).find((c) => c.id === p.sheet!.id)?.taskId);
    return { slug: p.slug, key, thread: threads.find((t) => t.key === key) ?? null };
  };
  const threadsOf = async (slug: string) => readThreads(source, slug, await source.project(slug));
  const nameOf = async () => {
    const people = await source.personas();
    setPersonaNames(people);
    return (id: string) => people.find((x) => x.id === id)?.name ?? personaName(id);
  };
  /** Where "earlier" picks up in the thread last read aloud. */
  const heard = useRef<{ key: string; before: number } | null>(null);

  const sendToCoordinator = async (slug: string, text: string, about?: About) => {
    const live = overHttp ? (await coordinatorStatus()).live : false;
    if (!live) {
      const stored = await source.say(slug, about ? `${text}\n\n(${about.kind === "step" ? `About ${about.code}` : `About ${about.kind} ${about.id}`})` : text);
      // The sentence below says Sent: its receipt isn't said again (design/receipt.ts).
      if (stored?.id) receiptHerald.mark(stored.id, "sent");
      refresh();
      say(`Sent to ${titleOf(slug)}. The coordinator isn't live on this host, so the message waits in the conversation.`, "done");
      return;
    }
    say("Sent. Waiting for the coordinator.", "heard");
    let reply = "";
    let failed = false;
    let saidId: string | null = null;
    for await (const ev of streamTurn(slug, { text, ...(about ? { about } : {}) })) {
      if (ev.kind === "said") receiptHerald.mark((saidId = ev.message.id), "sent");
      if (ev.kind === "reply" || (ev.kind === "error" && ev.reply)) {
        const message = ev.kind === "reply" ? ev.message : ev.reply!;
        failed = ev.kind === "error";
        reply = replyReadBack(message, 600);
        // Spoken (or announced) just below as the result; the companion mustn't announce it again.
        // Only its words are spoken, so its cards stay unclaimed for the card announcer to name.
        announcer.claim(`message:${message.id}`);
      }
      if (ev.kind === "error" && !ev.reply) throw new Error(ev.message);
    }
    // Reading the answer aloud is its receipt: Seen and Answered aren't said over it (design/receipt.ts).
    if (saidId && reply && !failed) receiptHerald.mark(saidId, "seen", "answered");
    refresh();
    say(reply || "The coordinator answered with no text.", failed ? "refused" : "done");
  };

  const exec = async (cmd: Command): Promise<void> => {
    switch (cmd.kind) {
      case "stop":
        stopSpeaking();
        listener.current?.stop();
        return;
      case "help":
        return say(HELP_SENTENCE);
      case "repeat":
        return say(lastSpoken.current || "I haven't said anything yet.");
      case "cancel":
        stopSpeaking();
        if (pendingRef.current) {
          setPending(null);
          return say("Cancelled. Nothing changed.");
        }
        return say("Nothing to cancel.");
      case "undo": {
        const u = undo.current;
        if (!u) return say("Nothing to undo.", "refused");
        undo.current = null;
        await u.run();
        refresh();
        return say(`Undone: ${u.label}.`, "done");
      }
      case "summary": {
        const calm = isZenHome(parsePlace(window.location.hash), savedHome());
        const [p, list, priority] = await Promise.all([
          source.portfolio(), openCards(), source.workPriority?.().catch(() => null)
        ]);
        // In Zen the words heard are the words shown (Zen design §3.5): the home's sentence, its line, then what finished.
        if (calm) {
          const now = new Date();
          const { eligible, held } = priorityRequests(list, priority);
          const zen = zenState(p, list, priority ? eligible : undefined, priority?.unread, priority?.ranked);
          const top = priority?.ranked[0];
          const live = !overHttp || homeReadsLive();
          setFocusCardId(live && top?.target.kind === "card" ? top.target.id : null);
          // As Zen shows it: "There's a next step" only when nothing counts as needing the operator.
          const lead = top && top.target.kind !== "card" && zen.asks.length + zen.steps.length === 0 ? { sentence: "There’s a next step.", line: zenWords(top.title, p.projects) ?? "There’s work ready to review." } :
            held.length > 0 && zen.sentence === "All calm." ? { sentence: "Open requests are waiting for verification.", line: "" } : zen;
          // Hearing the summary acknowledges nothing: only an explicit "Got it" does.
          return say(`${live ? "" : "Saved status. "}${tellMe(lead, finishedLine(p.projects, lastLooked(now), now))}`);
        }
        const needs = needsRef.current;
        return say(portfolioSummary(p, needs) + (focusFirst(needs) ? " Say read the card to hear it." : ""));
      }
      case "brief": {
        // Reading changes nothing, so it never waits for a yes (docs/design/calm/README.md §3.6).
        if (!source.brief) return say("This host can't compose the morning brief yet.", "refused");
        const brief = await source.brief();
        const needs = needsRef.current;
        // The host can't know what was put off on this device, so what comes first is the screen's to say.
        const lines = [...(needs.first ? [frontSentence(needs.first, titleOf)] : []), ...brief.lines.filter((line) => !waitsOnYou(line))];
        return say([brief.headline, needsSentence(needs), ...lines].join(" ") + (focusFirst(needs) ? " Say read the card to hear it." : ""));
      }
      case "project-summary": {
        const slug = cmd.slug ?? currentSlug();
        if (!slug) return say("Which project? Say how is, then its name.", "refused");
        const [p, cards] = await Promise.all([source.project(slug), source.cards({ project: slug, open: true })]);
        return say(projectSentence(p, cards.filter(asking).length));
      }
      case "read-card": {
        const { list, index } = await focused();
        if (list.length === 0) return say("No card is waiting for an answer.");
        return readCard(list, index);
      }
      case "next-card":
      case "previous-card": {
        const { list, index } = await focused();
        if (list.length === 0) return say("No card is waiting for an answer.");
        if (list.length === 1) return say("That's the only card. " + cardSentence(list[0], titleOf(list[0].project)));
        const step = cmd.kind === "next-card" ? 1 : -1;
        return readCard(list, (index + step + list.length) % list.length);
      }
      case "choose": {
        const { list, index } = await focused();
        const card = list[index];
        if (!card) return say("There's no card to answer.", "refused");
        const option = resolveOption(cmd.option, card.options, card.recommended);
        if (!option) {
          const names = card.options.map((o, i) => `${i + 1}, ${o.label}`).join("; ");
          return say(`I couldn't match that to an option. The options are ${names}.`, "refused");
        }
        // A card that wasn't the one last read is named first, so a yes never answers a question that wasn't heard.
        const unheard = card.id !== focusRef.current ? `For “${withoutCode(card.title).replace(/[.?!]+$/, "")}”. ` : "";
        setFocusCardId(card.id);
        const optionIndex = card.options.indexOf(option);
        return propose({ kind: "answer", card, optionIndex }, unheard + confirmSentence(card, optionIndex));
      }
      case "seen": {
        const all = (await source.cards({ open: false })).filter((c) => !c.answer && c.options.length === 0);
        const focused = all.find((c) => c.id === focusRef.current);
        if (focused?.kind === "product-outage") return say("This request closes when the product recovers.");
        const card = focused ?? all.find((c) => c.kind !== "product-outage");
        if (!card) return say("There's nothing to clear.");
        await source.answerCard(card.id, { optionId: null });
        refresh();
        return say(`Cleared: ${withoutCode(card.title)}.`, "done");
      }
      case "confirm": {
        const p = pendingRef.current;
        if (!p) return say("There's nothing waiting for a yes.", "refused");
        const governed = p.kind === "answer" || p.kind === "start-plan";
        const zen = isZenHome(parsePlace(window.location.hash), savedHome());
        if (overHttp && governed && (!hostReachable() || (zen && !homeReadsLive()))) {
          setPending(null);
          return say("Refresh before confirming a card or a start.", "refused");
        }
        setPending(null);
        if (p.kind === "answer") {
          const option = p.card.options[p.optionIndex];
          const answered = await source.answerCard(p.card.id, { optionId: option.id, note: "Answered by voice", expectedRevision: p.card.selectionRevision });
          refresh();
          setFocusCardId(null);
          if (answered.answer?.refused?.length) return say("Arcadia refused that choice. Check the card for details.", "refused");
          const rest = (await openCards()).length;
          return say(`Answered: ${option.label}.${rest ? ` ${rest === 1 ? "One card is" : `${rest} cards are`} left.` : " No other card is waiting."}`, "done");
        }
        if (p.kind === "add-task") {
          await source.addTask(p.slug, p.text);
          refresh();
          return say(`Added to ${p.title}: ${p.text}.`, "done");
        }
        if (p.kind === "plan") {
          const how = await askForPlan(source, overHttp, p.slug, p.text);
          refresh();
          return say(how === "planning" ? "Sent. Arcadia is planning it. You'll hear it as a question when it's ready." : `Sent. Arcadia will plan it for ${p.title} when its planner is back.`, "done");
        }
        if (p.kind === "start-plan") {
          const result = await source.startPlan(p.slug, p.planId);
          refresh();
          return say(planStartResult(result, (await source.project(p.slug)).tasks), result.taskId ? "done" : "refused");
        }
        if (p.kind === "reply") return sendToCoordinator(p.slug, p.text, p.about);
        return sendToCoordinator(p.slug, p.text);
      }
      case "pause":
      case "resume": {
        const slug = cmd.slug ?? currentSlug();
        if (!slug) return say(`Which project? Say ${cmd.kind}, then its name.`, "refused");
        const paused = cmd.kind === "pause";
        await source.setPaused(slug, paused);
        refresh();
        const title = titleOf(slug);
        undo.current = { label: `${paused ? "paused" : "resumed"} ${title}`, run: () => source.setPaused(slug, !paused) };
        return say(
          paused ? `Paused ${title}. Running tasks finish; nothing new starts. Say undo to resume.` : `Resumed ${title}. The loop may start its tasks again. Say undo to pause.`,
          "done"
        );
      }
      case "plan": {
        const p = await source.portfolio();
        const slug = currentSlug() ?? suggestProjects(p.projects, cmd.text, lastProject())[0]?.slug ?? null;
        if (!slug) return say("There's no project to plan for yet.", "refused");
        const project = p.projects.find((x) => x.slug === slug) ?? null;
        const title = zenProjectName(project, p.projects);
        return propose({ kind: "plan", slug, title, text: cmd.text }, `${planReadBack(title, cmd.text)} Nothing starts until you say so. Say yes, or cancel.`);
      }
      case "add-task": {
        const slug = cmd.slug ?? currentSlug();
        if (!slug) return say("Which project? Say add a task to, then the project's name and the task.", "refused");
        const title = titleOf(slug);
        const text = taskWords(cmd.text);
        if (!text) return say("What's the task? Say add a task, then its words.", "refused");
        return propose({ kind: "add-task", slug, title, text }, `Add a task to ${title}: ${text}. Say yes to add it, or cancel.`);
      }
      case "start-plan": {
        const slug = cmd.slug ?? currentSlug();
        if (!slug && !cmd.name) return say("Which plan? Say start, then the plan's name, then plan.", "refused");
        const slugs = slug ? [slug] : projects().map((p) => p.slug);
        const rooms: LoopProject[] = await Promise.all(slugs.map((s) => source.project(s)));
        // Plans Start can take: not done, not work started one step at a time.
        const plans = rooms.flatMap((room) => room.plans.filter((plan) => !startRefusal(plan)).map((plan) => ({ room, plan, key: `${room.slug}/${plan.id}` })));
        let pick: (typeof plans)[number] | undefined;
        if (cmd.name) {
          const key = matchProject(cmd.name, plans.map((x) => ({ slug: x.key, title: x.plan.title })));
          pick = plans.find((x) => x.key === key);
          if (!pick) {
            const some = plans.slice(0, 3).map((x) => x.plan.title);
            return say(`I couldn't tell which plan you mean by ${cmd.name}.${some.length ? ` Plans you can start: ${some.join(", ")}.` : ""} Say start, then more of its name.`, "refused");
          }
        } else {
          const drafts = plans.filter((x) => x.plan.status === "draft");
          pick = drafts.length === 1 ? drafts[0] : plans.length === 1 ? plans[0] : undefined;
          if (!pick) {
            const some = (drafts.length ? drafts : plans).slice(0, 3).map((x) => x.plan.title);
            return say(some.length ? `Which plan? Say start, then its name: ${some.join(", ")}.` : "There's no plan to start here.", "refused");
          }
        }
        const { room, plan } = pick;
        if (!room.tasks.some((t) => t.planId === plan.id)) return say(`${plan.title} has no steps yet, so it can't start. Add a task to it first.`, "refused");
        const title = titleOf(room.slug);
        return propose({ kind: "start-plan", slug: room.slug, title, planId: plan.id, planTitle: plan.title }, planStartSentence(plan, room.tasks, title));
      }
      case "tell": {
        const slug = currentSlug();
        if (!slug) return say("Open a project first, then say tell Rowan.", "refused");
        const title = titleOf(slug);
        return propose({ kind: "tell", slug, title, text: cmd.text }, `Send to the coordinator in ${title}: ${cmd.text}. Say yes to send, or cancel.`);
      }
      case "go": {
        const t = cmd.target;
        if (t.kind === "portfolio") {
          const stage = goOnStage({ name: "portfolio" }, "the portfolio");
          if (!stage) go({ name: "portfolio" });
          const p = await source.portfolio();
          return say(`${stage ? `Showing the portfolio on ${stage}.` : "Portfolio."} ${portfolioSummary(p, needsRef.current)}${focusFirst(needsRef.current) ? " Say read the card to hear it." : ""}`);
        }
        if (t.kind === "remote") {
          go({ name: "remote" });
          return say("Remote.");
        }
        if (t.kind === "new-project") {
          go({ name: "new" });
          return say("New project. First, pick the folder that holds it. You can type or paste its path.");
        }
        if (t.kind === "project") {
          const room: Place = { name: "project", slug: t.slug, tab: "map", sheet: null };
          const stage = goOnStage(room, titleOf(t.slug));
          if (!stage) go(room);
          const [p, cards] = await Promise.all([source.project(t.slug), source.cards({ project: t.slug, open: true })]);
          return say(`${stage ? `Showing ${titleOf(t.slug)} on ${stage}. ` : ""}${projectSentence(p, cards.filter(asking).length)}`);
        }
        const slug = currentSlug();
        if (!slug) return say("Open a project first.", "refused");
        if (t.tab !== "talk") {
          const tab: Place = { name: "project", slug, tab: t.tab, sheet: null };
          const stage = goOnStage(tab, placeLabelOf(tab));
          if (stage) return say(`Showing ${placeLabelOf(tab)} on ${stage}.`);
        }
        if (t.tab === "talk") window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }));
        else {
          go({ name: "project", slug, tab: t.tab, sheet: null });
          // The room shows the conversation alone until a view is asked for: open it, even on the route it's already on.
          window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "map" }));
        }
        return say(t.tab === "talk" ? "Conversation." : t.tab === "map" ? "Plans." : t.tab === "docs" ? "Docs." : "Crew.");
      }
      case "move-view": {
        const said = handoff.move(cmd.to);
        return say(said, said.startsWith("Pair") || said.startsWith("It's already") || said.startsWith("The shared") ? "refused" : undefined);
      }
      case "ask-about": {
        // An open step or task sheet presses its "Ask about this" (InlineAsk): the item goes on its room composer's chip.
        const handled = !window.dispatchEvent(new CustomEvent("arcadia:ask", { cancelable: true }));
        const went = handled ? null : openCompanion({ open: true });
        if (went === "none") return say(NO_MESSAGES, "refused");
        return say(handled ? "Asking about it. Type your question, or paste a screenshot." : went === "composer" ? "Ready. Type your question." : "Messages open. Type your question.");
      }
      case "open-thread": {
        const slug = currentSlug();
        if (!slug) return say("Open a project first, then say open thread and its name.", "refused");
        const threads = await threadsOf(slug);
        const key = matchThread(cmd.name, threads);
        const t = key ? threads.find((x) => x.key === key) : undefined;
        if (!t) return say(`I couldn't tell which thread you mean by ${cmd.name}. Say open thread, then more of its name.`, "refused");
        heard.current = null;
        go({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: t.key } });
        const asks = t.openCardId ? " A question waits in it." : "";
        return say(`${withoutCode(t.title)}. ${t.messages === 1 ? "One message" : `${t.messages} messages`}.${asks} Say read thread to hear it, or reply.`);
      }
      case "read-thread":
      case "earlier": {
        const open = await openThread();
        if (!open) return say(`Open a thread first: say open thread, then its name.`, "refused");
        const messages = await source.conversation(open.slug, { about: open.key });
        const names = await nameOf();
        if (cmd.kind === "read-thread" || heard.current?.key !== open.key) {
          const read = threadSentence(open.thread?.title ?? "This thread", messages, names);
          heard.current = { key: open.key, before: read.before };
          return say(read.text);
        }
        const more = earlierSentence(messages, heard.current.before, names);
        heard.current = { key: open.key, before: more.before };
        // Unfold the screen too, so what is heard is in view.
        window.dispatchEvent(new CustomEvent(EARLIER_EVENT));
        return say(more.text);
      }
      case "reply": {
        const open = await openThread();
        const about = open ? parseThreadKey(open.key) : null;
        if (!open || !about) return say("Open a thread first, then say reply and your words. To write to the room, say tell Rowan.", "refused");
        const title = open.thread?.title ?? "this thread";
        return propose({ kind: "reply", slug: open.slug, title, about, text: cmd.text }, `Reply in ${title}: ${cmd.text}. Say yes to send, or cancel.`);
      }
      case "where-message":
      case "move-message":
      case "new-thread": {
        const slug = currentSlug();
        if (!slug) return say("Open a project first.", "refused");
        const messages = await source.conversation(slug);
        const said = lastRouted(messages);
        if (!said) return say("Nothing you sent from the room is waiting to be filed.", "refused");
        const where = said.thread?.title ?? "General";
        if (cmd.kind === "where-message") return say(`In thread ${where}. Say move, or new, to change it.`);
        if (cmd.kind === "new-thread") {
          const done = await newThreadFor(source, slug, messages, said);
          undo.current = { label: `moved back to ${where}`, run: done.undo };
          refresh();
          return say(`Moved to a new thread, ${withoutCode(done.title)}. ${done.workerCorrection ? `${done.workerCorrection} ` : ""}Say undo to put it back.`, "done");
        }
        const threads = (await threadsOf(slug)).filter((t) => t.key !== said.thread?.key || (said.route?.question && said.route.choices?.some((choice) => choice.key === t.key)));
        if (!cmd.to) {
          const offer = [...(said.route?.choices ?? []), ...threads].filter((t) => t.key !== said.thread?.key).map((t) => t.title).filter((x, i, all) => all.indexOf(x) === i).slice(0, 3);
          return say(`It's in ${where}. Say move to, then a thread's name${offer.length ? `: ${offer.join(", ")}` : ""}. Or say new.`);
        }
        const key = matchThread(cmd.to, threads);
        if (!key) return say(`I couldn't tell which thread you mean by ${cmd.to}. Say move to, then more of its name.`, "refused");
        const done = await moveRouted(source, slug, messages, said, key);
        undo.current = { label: `moved back to ${where}`, run: done.undo };
        refresh();
        return say(`Moved to ${withoutCode(done.title)}. ${done.workerCorrection ? `${done.workerCorrection} ` : ""}Say undo to put it back.`, "done");
      }
      case "back-to-room": {
        const p = placeRef.current;
        if (p.name !== "project") return say("Open a project first.", "refused");
        heard.current = null;
        go({ name: "project", slug: p.slug, tab: "map", sheet: null });
        window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "talk" }));
        return say("Room.");
      }
      case "companion":
        if (!cmd.open) {
          openCompanion({ open: false });
          return say("Messages folded.");
        }
        // In a room or thread its own composer takes the ask: no second message box opens.
        switch (openCompanion({ open: true })) {
          case "none":
            return say(NO_MESSAGES, "refused");
          case "composer":
            return say("Ready. Type your message, or say tell Rowan.");
          default:
            return say("Messages open. Type your message, or say tell Rowan.");
        }
      case "unknown": {
        const slug = currentSlug();
        if (!slug) return say("I didn't catch a command. Say help to hear what you can say.", "refused");
        const title = titleOf(slug);
        earcon("refused", soundsRef.current);
        return propose({ kind: "tell", slug, title, text: cmd.text }, `That isn't a command. Send it to the coordinator in ${title}? Say yes, or cancel.`);
      }
    }
  };

  const execGuarded = async (cmd: Command) => {
    setWorking(true);
    try {
      await exec(cmd);
    } catch (error) {
      say(`That didn't work: ${error instanceof Error ? error.message : String(error)}`, "refused");
    } finally {
      setWorking(false);
    }
  };

  /** A push-to-talk turn opens: a waiting change doesn't lapse while the operator answers. */
  const beginTurn = () => {
    stopSpeaking();
    if (yesTimer.current) clearTimeout(yesTimer.current);
    yesTimer.current = null;
  };
  /** A push-to-talk turn ends: its words run like any spoken command; none is silence. */
  const endTurn = (words: string | null) => {
    if (words?.trim()) {
      // A turn that didn't settle a waiting change starts its window again.
      void run(words, true).then(() => pendingRef.current && !yesTimer.current && armYes(pendingRef.current));
      return;
    }
    if (pendingRef.current) {
      setPending(null);
      say("Nothing heard, so nothing changed.", "refused");
    } else say("I didn't hear anything.", "refused");
  };

  const run = async (text: string, spoken = false) => {
    const words = text.trim();
    if (!words) return;
    addCaption("you", words);
    session?.publishCaption("heard", words);
    if (spoken) earcon("heard", soundsRef.current);
    const cmd = parse(words, projects());
    // Any screen by its name, as in the message boxes. The grammar knows a few, and takes "open Arcade docs" for Arcade itself.
    const screen = cmd.kind === "unknown" || (cmd.kind === "go" && cmd.target.kind === "project") ? screenAsked(words, { projects: projects(), here: currentSlug() }) : null;
    if (screen && !(screen.place.name === "project" && screen.place.tab === "map" && !screen.plans)) {
      const stage = goOnStage(screen.place, screen.label);
      if (!stage) openScreen(screen);
      return void say(stage ? `Showing ${screen.label} on ${stage}.` : `${screen.label}.`);
    }
    await execGuarded(cmd);
  };

  const toggleListen = () => {
    if (listener.current) {
      listener.current.stop();
      return;
    }
    stopSpeaking();
    setInterim("");
    // A turn that hears no words while a read-back waits is silence: it drops the change.
    let heardWords = false;
    // The window doesn't lapse while the operator is answering; it starts again after a turn that didn't settle it.
    if (yesTimer.current) clearTimeout(yesTimer.current);
    yesTimer.current = null;
    const handle = listenOnce({
      onText: (t, final) => {
        if (final) {
          heardWords = true;
          setInterim("");
          void run(t, true);
        } else setInterim(t);
      },
      onEnd: () => {
        listener.current = null;
        setListening(false);
        setInterim("");
        if (!heardWords && pendingRef.current) {
          setPending(null);
          say("Nothing heard, so nothing changed.", "refused");
        } else if (pendingRef.current && !yesTimer.current) armYes(pendingRef.current);
      },
      onError: (message, code) => {
        // onEnd follows and says the one sentence for silence.
        if (code === "no-speech" && pendingRef.current) return;
        say(message, "refused");
      }
    });
    if (!handle) {
      say("Voice input isn't available in this browser. Type a command instead.", "refused");
      return;
    }
    listener.current = handle;
    setListening(true);
  };

  // Alt+V (Option+V) toggles listening anywhere; Escape stops talk and listening.
  const toggleRef = useRef(toggleListen);
  toggleRef.current = toggleListen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "KeyV") {
        e.preventDefault();
        toggleRef.current();
      } else if (e.key === "Escape" && (window.speechSynthesis?.speaking || listener.current)) {
        // Claimed here, so the Focus Board's own Escape (back to the board's pick) leaves the stage alone.
        e.preventDefault();
        stopSpeaking();
        listener.current?.stop();
      }
    };
    // Capture phase: runs before page-level key handlers, which check defaultPrevented.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(
    () => () => {
      stopSpeaking();
      if (yesTimer.current) clearTimeout(yesTimer.current);
    },
    []
  );

  const value: VoiceCtx = {
    canListen: recognitionAvailable(),
    canSpeak: speechAvailable(),
    listening,
    interim,
    speaking,
    working,
    readBack,
    setReadBack: (on) => {
      setReadBackState(on);
      setPref("readBack", on);
      if (!on) stopSpeaking();
    },
    sounds,
    setSounds: (on) => {
      setSoundsState(on);
      setPref("sounds", on);
    },
    captions,
    pending,
    focusCardId,
    setFocusCardId,
    toggleListen,
    run,
    confirm: () => execGuarded({ kind: "confirm" }),
    cancel: () => void execGuarded({ kind: "cancel" }),
    say,
    exec: execGuarded,
    beginTurn,
    endTurn,
    speakOn,
    setSpeakOn: (on) => {
      setSpeakOnState(on);
      setPref("speakOnStage", on === "stage");
    },
    repliesOn
  };
  return (
    <Ctx.Provider value={value}>
      <Heed into={needsRef} />
      {children}
    </Ctx.Provider>
  );
}
