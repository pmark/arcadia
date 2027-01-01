/**
 * The Zen composer (docs/design/zen/composer.md): one full screen for writing
 * or saying a message, then hearing the answer, with nothing else in view.
 *
 * Opened from any composer (AskBox's "Full screen"), it edits that composer's
 * own words, so nothing is lost going in or out (client/keptWords.ts). Talk
 * starts a conversation: each phrase heard is added to the page, or is a
 * command when the whole phrase is one ("send it", "read it back", "scratch
 * that", "new line", "stop", "close"; voice/zenDictation.ts). After a send,
 * the reply shows here and, with Speak replies on, is read aloud, and then it
 * listens again: say, hear, say.
 *
 * On the device first: recognition asks for on-device processing where the
 * browser has it (Chrome's on-device Web Speech; "Use offline voice" installs
 * it), and read-aloud picks a voice on the device. Where neither exists the
 * browser's own service is used, and the screen says so.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { installLocalRecognition, listenOnce, localRecognition, recognitionAvailable, speak, speechAvailable, stopSpeaking, type Listening } from "../voice/speech.ts";
import { appendWords, scratchLast, zenSpoken } from "../voice/zenDictation.ts";
import { useHostReachable } from "../client/network.ts";

export interface ZenComposerProps {
  open: boolean;
  onClose: () => void;
  text: string;
  setText: (next: string | ((t: string) => string)) => void;
  /** Sends what is on the page; resolves once the host has it, or with why it didn't go. */
  onSend: (words: string) => Promise<string | null | void>;
  /** "Rowan in Arcadia". */
  to: string;
  /** The coordinator's reply to the last send, as it arrives. */
  reply: string | null;
  /** A send or reply is in flight. */
  busy: boolean;
  opening?: ReactNode;
  routeQuestion?: ReactNode;
  receipt?: string;
  topicsToRead?: string;
}

type Ear = "off" | "listening" | "hearing";

const SPEAK_KEY = "arcadia:zen-speak";

export function ZenComposer({ open, onClose, text, setText, onSend, to, reply, busy, opening, routeQuestion, receipt, topicsToRead }: ZenComposerProps) {
  const connected = useHostReachable();
  const area = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [ear, setEar] = useState<Ear>("off");
  const [heard, setHeard] = useState("");
  const [line, setLine] = useState("");
  const [local, setLocal] = useState<"available" | "downloadable" | "downloading" | "unavailable" | "unknown">("unknown");
  const [speakReplies, setSpeakReplies] = useState(() => {
    try {
      return localStorage.getItem(SPEAK_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const want = useRef(false);
  const current = useRef<Listening | null>(null);
  const partial = useRef("");
  const textNow = useRef(text);
  textNow.current = text;
  /** Changes the page now, not at the next render: a "send it" right after a phrase sends that phrase too. */
  const edit = useCallback(
    (change: (page: string) => string) => {
      const next = change(textNow.current);
      textNow.current = next;
      setText(next);
    },
    [setText],
  );
  const waitingReply = useRef(false);
  const lastSpoken = useRef<string | null>(null);
  const topicsNow = useRef(topicsToRead);
  topicsNow.current = topicsToRead;
  const replyNow = useRef(reply);
  replyNow.current = reply;
  /** Talk is on: listening comes back after each pause (reading aloud, sending). */
  const talking = useRef(false);
  /** The page before and after the last phrase heard, so "scratch that" takes off just that phrase. */
  const lastPhrase = useRef<{ before: string; after: string } | null>(null);

  const contextual = !!opening;
  useEffect(() => {
    if (!open) return;
    if (contextual) layer.current?.focus();
    else area.current?.focus();
    void localRecognition().then(setLocal);
  }, [open, contextual]);

  const stop = useCallback(() => {
    want.current = false;
    talking.current = false;
    partial.current = "";
    current.current?.stop();
    current.current = null;
    setEar("off");
    setHeard("");
  }, []);

  /** Stops the ear for a moment (its own voice reading, a send) without ending the conversation. */
  const pause = useCallback(() => {
    want.current = false;
    current.current?.abort();
    current.current = null;
    setHeard("");
  }, []);

  const onSendNow = useRef(onSend);
  onSendNow.current = onSend;
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const listenRef = useRef<() => void>(() => {});
  /** After a pause, listens again if Talk is still on. */
  const goOn = useCallback(() => {
    if (!talking.current) return;
    want.current = true;
    listenRef.current();
  }, []);

  const send = useCallback(async () => {
    const words = textNow.current.trim();
    if (!words || busyNow.current) return;
    setLine("Sending…");
    // The reply on screen now answers the last send: only a new one is read aloud.
    lastSpoken.current = replyNow.current;
    waitingReply.current = true;
    lastPhrase.current = null;
    const why = await onSendNow.current(words);
    // A send that didn't go says why here, not behind the layer, and isn't waiting for a reply.
    // Cleared first, so the same reason twice is announced twice.
    if (why) waitingReply.current = false;
    setLine("");
    if (why) setTimeout(() => setLine(why), 0);
  }, []);

  const listen = useCallback(() => {
    // One recognizer at a time: a second start would hear the same words twice.
    if (!want.current || current.current) return;
    setEar("listening");
    const l: Listening | null = listenOnce({
      local: local === "available",
      onText: (t, final) => {
        partial.current = final ? "" : t;
        setEar("hearing");
        setHeard(final ? "" : t);
        if (!final) return;
        const said = zenSpoken(t);
        if (topicsNow.current && /^read topics[.!?]*$/i.test(t.trim())) {
          if (speechAvailable()) {
            pause();
            void speak(topicsNow.current).then(goOn);
          } else setLine("This browser can’t read topics aloud.");
        } else if (said.kind === "words")
          edit((page) => {
            const after = appendWords(page, said.text);
            lastPhrase.current = { before: page, after };
            return after;
          });
        else if (said.kind === "newline") edit((page) => `${page.replace(/ +$/, "")}\n`);
        else if (said.kind === "paragraph") edit((page) => `${page.replace(/\s+$/, "")}\n\n`);
        else if (said.kind === "scratch")
          edit((page) => {
            const last = lastPhrase.current;
            lastPhrase.current = null;
            return last && last.after === page ? last.before : scratchLast(page);
          });
        else if (said.kind === "clear") edit(() => "");
        else if (said.kind === "read") {
          // The ear is off while it reads, so it never hears itself.
          pause();
          void speak(textNow.current || "There's nothing on the page yet.").then(goOn);
        } else if (said.kind === "send") {
          // Listening pauses while it sends and comes back once the host has it, so
          // the conversation goes on whether or not a reply is read aloud.
          pause();
          void send().then(goOn);
        } else if (said.kind === "stop") stop();
        else if (said.kind === "close") {
          stop();
          onClose();
        }
      },
      onEnd: () => {
        // A recognizer paused or replaced since then is no longer the current one.
        if (current.current !== l) return;
        current.current = null;
        partial.current = "";
        setHeard("");
        if (want.current) listen();
        else setEar("off");
      },
      onError: (message, code) => {
        // Silence just means listen again; anything else stops and says why.
        if (code === "no-speech") return;
        want.current = false;
        talking.current = false;
        setEar("off");
        const words = partial.current;
        partial.current = "";
        if (words) edit((page) => appendWords(page, words));
        setLine(textNow.current.trim() ? `${message} Your draft is unsent.` : message);
      }
    });
    if (!l) {
      want.current = false;
      talking.current = false;
      setEar("off");
      setLine("This browser can't listen. Type instead.");
      return;
    }
    current.current = l;
  }, [local, onClose, send, edit, stop, pause, goOn]);
  listenRef.current = listen;

  const talk = () => {
    if (ear !== "off") return stop();
    stopSpeaking();
    setLine("");
    talking.current = true;
    want.current = true;
    listen();
  };

  // A reply to what was sent: shown, read aloud when chosen, then the conversation goes on.
  useEffect(() => {
    if (!open || !reply || busy || !waitingReply.current || lastSpoken.current === reply) return;
    lastSpoken.current = reply;
    waitingReply.current = false;
    if (!speakReplies || !speechAvailable()) return;
    // The ear is off while the reply is read, so it never takes the reply for the operator's words.
    pause();
    void speak(reply).then(goOn);
  }, [reply, busy, open, speakReplies, pause, goOn]);

  // A real modal: the page behind is inert (no tabbing or clicking into it, and screen
  // readers skip it), and Esc is caught before any other key handler on the page sees it.
  const closeNow = useRef(() => {});
  closeNow.current = () => {
    stop();
    onClose();
  };
  useEffect(() => {
    const el = layer.current;
    if (!open || !el) return;
    const behind: Element[] = [];
    const quiet = (c: Element) => {
      if (c === el || c.hasAttribute("inert")) return;
      c.setAttribute("inert", "");
      behind.push(c);
    };
    for (const c of [...document.body.children]) quiet(c);
    // Anything added behind it while it is open (a toast, another portal) is inert too.
    const later = new MutationObserver((changes) => {
      for (const m of changes) for (const n of m.addedNodes) if (n instanceof Element) quiet(n);
    });
    later.observe(document.body, { childList: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeNow.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      want.current = false;
      talking.current = false;
      current.current?.abort();
      current.current = null;
      stopSpeaking();
      later.disconnect();
      for (const c of behind) c.removeAttribute("inert");
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  // Leaving stops the ear and the voice. A page that only arrives with this closed leaves what Arcadia is saying alone.
  const wasOpen = useRef(false);
  useEffect(() => {
    const left = wasOpen.current && !open;
    wasOpen.current = open;
    if (!left) return;
    want.current = false;
    talking.current = false;
    current.current?.abort();
    current.current = null;
    stopSpeaking();
    setEar("off");
  }, [open]);

  if (!open) return null;
  const canTalk = recognitionAvailable();
  const voiceNote =
    local === "available"
      ? "Listening on this device; works offline."
      : local === "downloadable"
        ? "Listening uses the browser's online service."
        : local === "downloading"
          ? "Downloading the offline voice…"
          : "Listening uses this browser's own speech service.";

  // A portal, so no clipped or transformed parent (the companion, a thread
  // pane) can trap the full-screen layer inside its own box.
  return createPortal(
    <div ref={layer} className="zen-composer" data-topic-page={contextual || undefined} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="zen-composer-to" onKeyDown={(e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void send();
      }
    }}>
      <div className="zen-composer-inner stack">
        <div className="row zen-composer-top">
          <p className="t-label grow" id="zen-composer-to" style={{ margin: 0 }}>
            To {to}
          </p>
          <button type="button" className="btn btn-quiet" onClick={() => { stop(); onClose(); }} aria-label="Close full screen (Esc)">
            Close
          </button>
        </div>
        {opening}
        {topicsToRead && speechAvailable() && (
          <button type="button" className="btn btn-quiet zen-read-topics" onClick={() => {
            pause();
            void speak(topicsToRead).then(goOn);
          }}>Read topics aloud</button>
        )}
        <label className="sr-only" htmlFor="zen-composer-page">
          Your message to {to}
        </label>
        <textarea
          id="zen-composer-page"
          ref={area}
          className="zen-composer-page"
          value={text}
          placeholder={canTalk ? "Type, or press Talk and say it." : "Type your message."}
          onChange={(e) => edit(() => e.target.value)}
        />
        <p className="zen-composer-heard t-small" aria-live="polite" style={{ margin: 0 }}>
          {ear === "off" ? "" : heard || "Listening…"}
        </p>
        {routeQuestion}
        {receipt && <p className="t-small" role="status">{receipt}</p>}
        {reply && (
          <section className="zen-composer-reply" aria-label="Reply" aria-live="polite">
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{reply}</p>
          </section>
        )}
        <div className="row zen-composer-actions">
          {canTalk && (
            <button type="button" className="btn btn-large mic" data-state={ear === "off" ? "ready" : "listening"} aria-pressed={ear !== "off"} onClick={talk}>
              {ear === "off" ? "Talk" : "Stop listening"}
            </button>
          )}
          {speechAvailable() && (!contextual || !!text.trim()) && (
            <button type="button" className="btn btn-large btn-quiet" onClick={() => {
                pause();
                void speak(text || "There's nothing on the page yet.").then(goOn);
              }} disabled={!text.trim()}>
              Read it back
            </button>
          )}
          <button type="button" className="btn btn-large btn-primary" onClick={() => void send()} disabled={!text.trim() || busy}>
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
        <div className="row zen-composer-foot t-small">
          {speechAvailable() && (
            <label className="row">
              <input
                type="checkbox"
                checked={speakReplies}
                onChange={(e) => {
                  setSpeakReplies(e.target.checked);
                  try {
                    localStorage.setItem(SPEAK_KEY, e.target.checked ? "1" : "0");
                  } catch {
                    // Kept for this visit only.
                  }
                }}
              />
              Speak replies
            </label>
          )}
          {canTalk && <span className="grow">{voiceNote}</span>}
          {local === "downloadable" && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                setLocal("downloading");
                void installLocalRecognition().then(async (ok) => setLocal(ok ? await localRecognition() : "downloadable"));
              }}
            >
              Use offline voice
            </button>
          )}
        </div>
        {(line || (!connected && text.trim())) && (
          <p className="t-small" role="status" style={{ margin: 0 }}>
            {line || "Unsent draft. Your words are on this device."}
          </p>
        )}
        <p className="t-small zen-composer-help" style={{ margin: 0 }}>
          {topicsToRead && speechAvailable() && <>Say "read topics" to hear the list. </>}
          Say "send it", "read it back", "scratch that", "new line", "stop" or "close". Cmd or Ctrl + Enter sends.
        </p>
      </div>
    </div>,
    document.body,
  );
}
