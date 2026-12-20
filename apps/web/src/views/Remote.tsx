import { useEffect, useRef } from "react";
import type { DecisionCard } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { ZEN } from "../client/labs.ts";
import { setZenFull } from "../client/zen.ts";
import { useSession } from "../client/session.tsx";
import { useHandoff } from "../client/handoff.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { earcon } from "../voice/speech.ts";
import { useHoldToTalk, type TalkState } from "../voice/holdToTalk.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { MicGlyph } from "../components/VoiceDock.tsx";
import { Failed, Reading } from "../components/Reading.tsx";
import { needsYouNow } from "../design/attention.ts";

/**
 * The phone as the remote (UX-VISION.md §7): the big screen is the stage, this
 * is the mic, the thumbs and the haptics. Voice handles the easy things ("what's
 * new", "option two", "yes"); the phone's buttons handle what is hard to say:
 * picking from a list, reading a Card's detail, adding a note, and choosing
 * what the big screen shows.
 */
export function Remote() {
  const voice = useVoice();
  const session = useSession();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const handoff = useHandoff();
  // Push-to-talk (UX-VISION.md §5): hold Talk, speak, let go. What was heard runs as a spoken command,
  // and on a paired phone it acts on the session: "show me Garden Log" moves the big screen (two-screen §3.4).
  const talk = useHoldToTalk(
    (words) => voice?.endTurn(words),
    (why) => {
      // A turn that heard nothing is silence: it drops a change waiting for "yes".
      if (voice?.pending) voice.endTurn(null);
      else voice?.say(why, "refused");
    },
    (words) => voice?.say(`I heard “${words}” before the mic stopped, so nothing was sent. Say it again.`, "refused")
  );
  const talkState = useRef<TalkState>("idle");
  useEffect(() => {
    const now = talk?.state ?? "idle";
    if (now === "held" && talkState.current === "idle") voice?.beginTurn();
    talkState.current = now;
  }, [talk?.state, voice]);
  const lastPointer = useRef(0);

  // When the stage focuses a Card, the remote holds the same one.
  const theirCard = session?.theirFocus?.focus.cardId ?? null;
  const setFocus = voice?.setFocusCardId;
  useEffect(() => {
    if (theirCard && setFocus) setFocus(theirCard);
  }, [theirCard, setFocus]);

  if (!voice) {
    return (
      <section className="panel stack">
        <h1 className="t-title">Remote</h1>
        <p className="t-small">The remote is part of the voice preview. Open this page with ?voice=1 to turn it on for this device.</p>
      </section>
    );
  }
  if (!portfolio.data) return portfolio.state === "error" ? <Failed error={portfolio.error} /> : <Reading what="the portfolio" />;
  const p = portfolio.data;
  const list: DecisionCard[] = (cards.data ?? []).filter(needsYouNow);
  const index = Math.max(0, list.findIndex((c) => c.id === voice.focusCardId));
  const card = list[index];
  const projectOf = (slug: string) => p.projects.find((x) => x.slug === slug) ?? null;

  const stages = (session?.devices ?? []).filter((d) => d.role === "stage");
  const onStage = session?.theirFocus?.role === "stage" ? session.theirFocus.focus.label : null;
  // One short word or two on screen; the full sentence is the accessible name.
  const connection = !session?.live
    ? { status: "idle" as const, short: "On its own", text: "Working alone. The shared session is off on this host." }
    : !session.connected
      ? { status: "waiting" as const, short: "Connecting…", text: "Connecting to the host…" }
      : stages.length === 0
        ? { status: "waiting" as const, short: "No big screen", text: "No big screen yet. Open Arcadia on your laptop or iPad with the voice preview on." }
        : {
            status: "done" as const,
            short: onStage ?? (stages.length === 1 ? "Big screen on" : `${stages.length} big screens`),
            text: onStage ? `On the big screen: ${onStage}.` : `${stages.length === 1 ? "A big screen is" : `${stages.length} big screens are`} connected.`,
          };

  const show = (hash: string, label: string, cardId: string | null = null) => {
    session?.publishFocus({ hash, cardId, label }, true);
    earcon("heard", voice.sounds);
    voice.say(`Showing ${label} on the big screen.`);
  };
  const step = (by: number) => {
    if (list.length === 0) return;
    const next = list[(index + by + list.length) % list.length];
    voice.setFocusCardId(next.id);
    earcon("heard", voice.sounds);
  };

  return (
    <div className="remote stack-group">
      {/* The place's name for screen readers; the header shows Remote as the current place. */}
      <h1 className="sr-only">Remote</h1>
      <section className="panel stack remote-talk" aria-label="Talk">
        <h2 className="sr-only">Talk</h2>
        <p className="remote-status t-small" role="status">
          <StatusGlyph status={connection.status} size="sm" />
          <span className="clip-line" aria-hidden="true">
            {connection.short}
          </span>
          <span className="sr-only">{connection.text}</span>
        </p>
        {talk ? (
          <>
            <button
              type="button"
              className="btn talk-big"
              data-state={talk.state === "idle" ? (voice.speaking ? "speaking" : "ready") : talk.state === "sending" ? "working" : "listening"}
              aria-pressed={talk.state === "held" || talk.state === "latched"}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                lastPointer.current = performance.now();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                talk.controller.press();
              }}
              onPointerUp={() => talk.controller.release()}
              onPointerCancel={() => talk.controller.cancel()}
              onLostPointerCapture={() => talk.controller.lost()}
              onBlur={() => talk.controller.lost()}
              onKeyDown={(e) => {
                if (e.key !== " " && e.key !== "Enter") return;
                // Held Space or Enter talks like a held finger; the button's own click doesn't fire.
                e.preventDefault();
                if (!e.repeat) talk.controller.press();
              }}
              onKeyUp={(e) => {
                if (e.key !== " " && e.key !== "Enter") return;
                e.preventDefault();
                talk.controller.release();
              }}
              onClick={(e) => {
                // A screen reader or switch activates with a bare click: a tap, so it latches, and the next one sends.
                if (e.detail !== 0 || performance.now() - lastPointer.current < 1000) return;
                talk.controller.press();
                talk.controller.release();
              }}
            >
              <MicGlyph />
              <span>
                {talk.state === "held" ? "Listening… let go to send" : talk.state === "latched" ? "Listening… press again to send" : talk.state === "sending" ? "Sending…" : "Hold to talk"}
              </span>
            </button>
            {talk.state !== "idle" && (
              // Shown, not announced: the screen reader would talk over the operator.
              <p className="t-small" style={{ margin: 0 }}>
                {talk.heard ? `“${talk.heard}”` : "Listening…"}
              </p>
            )}
          </>
        ) : (
          <button type="button" className="btn talk-big" data-state={voice.listening ? "listening" : voice.speaking ? "speaking" : "ready"} aria-pressed={voice.listening} onClick={voice.toggleListen}>
            <MicGlyph />
            <span>{voice.listening ? "Listening… tap to stop" : "Tap and talk"}</span>
          </button>
        )}
        {handoff.side === "remote" && session?.live && handoff.other && (
          // Where replies are read aloud (two-screen §3.3 Sound): the phone by default, or the big screen with speakers.
          <fieldset className="remote-speak">
            <legend className="t-small">Read replies aloud on</legend>
            <label className="row-tight">
              <input type="radio" name="speak-on" checked={voice.speakOn === "phone"} onChange={() => voice.setSpeakOn("phone")} />
              This phone
            </label>
            <label className="row-tight">
              <input type="radio" name="speak-on" checked={voice.speakOn === "stage"} onChange={() => voice.setSpeakOn("stage")} />
              {handoff.other.name}
            </label>
            {voice.speakOn === "stage" && voice.repliesOn === "phone" && (
              <p className="t-small" style={{ margin: 0 }}>
                {handoff.other.name} isn't connected, so replies are read on this phone until it is.
              </p>
            )}
            {!voice.readBack && (
              <p className="t-small" style={{ margin: 0 }}>
                Read-back is off, so replies are captioned, not read aloud.
              </p>
            )}
          </fieldset>
        )}
        {handoff.side === "remote" && session?.live && (
          // The view and back (two-screen §3.2): the other verb is "Show on big screen", on the place it brings here.
          <button type="button" className="btn" onClick={() => voice.say(handoff.move("phone"))} disabled={handoff.viewOn === "phone"}>
            Bring to phone <span aria-hidden="true">↓</span>
          </button>
        )}
        {/* A way back to Zen on the phone while the detail stays on the big screen. Going back reads only: it answers and acknowledges nothing. */}
        <a className="btn" href={href({ name: "board", step: null })} onClick={() => setZenFull(false)}>
          {ZEN ? "Back to Zen" : "Back to Focus"}
        </a>
        <div className="remote-quick">
          <button type="button" className="btn" onClick={() => void voice.exec({ kind: "summary" })}>
            What's new
          </button>
          <button type="button" className="btn" onClick={() => void voice.exec({ kind: "read-card" })} disabled={!card} title="Read the card aloud">
            Read card
          </button>
          <button type="button" className="btn" onClick={() => void voice.exec({ kind: "help" })} title="What can I say">
            Help
          </button>
        </div>
      </section>

      <section className="stack" aria-label="Card">
        {/* Heading levels in order (the card's own question is an h3), and a rotor stop. */}
        <h2 className="sr-only">Card</h2>
        {card ? (
          <>
            <div className="spread panel remote-pager">
              <button type="button" className="btn" onClick={() => step(-1)} disabled={list.length < 2} aria-label="Previous card">
                ‹
              </button>
              <span className="t-small">
                <span aria-hidden="true">
                  {index + 1} / {list.length}
                </span>
                <span className="sr-only">
                  Card {index + 1} of {list.length}
                </span>
              </span>
              <button type="button" className="btn" onClick={() => step(1)} disabled={list.length < 2} aria-label="Next card">
                ›
              </button>
            </div>
            <DecisionCardView key={card.id} card={card} project={projectOf(card.project)} />
            {session?.live && (
              <button
                type="button"
                className="btn"
                title="Show this card's project on the big screen"
                onClick={() => show(href({ name: "project", slug: card.project, tab: "map", sheet: null }), projectOf(card.project)?.title ?? card.project, card.id)}
              >
                Show on big screen
              </button>
            )}
          </>
        ) : cards.data ? (
          <div className="panel row">
            <StatusGlyph status="done" size="lg" />
            <p className="t-heading" style={{ margin: 0 }}>
              Nothing needs you.
            </p>
          </div>
        ) : (
          <Reading what="what needs you" />
        )}
      </section>

      {session?.live && (
        <section className="panel stack" aria-label="Show on the big screen">
          <h2 className="t-heading">Show on the big screen</h2>
          <div className="remote-places">
            <button type="button" className="btn" onClick={() => show("#/", "the Focus Board")}>
              Focus
            </button>
            <button type="button" className="btn" onClick={() => show("#/projects", "the portfolio")}>
              Portfolio
            </button>
            {p.projects.map((proj) => (
              <Scope key={proj.slug} kind="project" brand={proj.brand}>
                <button type="button" className="btn remote-place" onClick={() => show(href({ name: "project", slug: proj.slug, tab: "map", sheet: null }), proj.title)}>
                  <Mark brand={proj.brand} size="md" fallback={proj.title} />
                  <span className="grow">{proj.title}</span>
                  <StatusGlyph status={proj.health} size="sm" />
                </button>
              </Scope>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
