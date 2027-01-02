/**
 * The composer for asking the coordinator, shared by the companion and the
 * "Ask about this" box on a step or task: words, an optional item it is
 * about (shown as a chip), and pictures pasted, dropped or attached.
 *
 * With a Project given, the message goes to that Project's coordinator. With
 * none ("work it out"), the host reads the words and pictures for the Project
 * and step (askRoute.ts); when it can't tell, it asks one short question here
 * with up to four choices, and the message waits until the operator picks.
 *
 * Accessibility: every control has a name; pictures are a list with a Remove
 * button each; what happens (picture added, couldn't be added, which Project
 * it went to) is announced politely; the question takes focus.
 */
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { About, ConversationMessage, ProjectSummary } from "../contract/operator.ts";
import { GENERAL_KEY, threadKey } from "../contract/threads.ts";
import { href, parse } from "../client/router.ts";
import { openScreen, screenAsked, type Screen } from "../contract/screens.ts";
import { reachOf, recipientWords, storedOnlyWords } from "../design/delivery.ts";
import { MAX_PICTURES, namedProjects, type AskChoice } from "../contract/ask.ts";
import { holdPicture, picturesIn, pictureProblem, routeAsk } from "../client/ask.ts";
import { useTalk } from "../client/talk.tsx";
import { TALK_DRAFT, useBox, type Box } from "../client/boxState.ts";
import { handWords, keptDraft, RECOVERED_WORDS, useKeptText } from "../client/keptWords.ts";
import { hostReachable } from "../client/network.ts";
import { queueMessage } from "../client/outbox.ts";
import { OutboxList } from "./Outbox.tsx";
import { ZenComposer } from "./ZenComposer.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { useOverHttp, useSource } from "../client/data.tsx";
import { useHoldToTalk } from "../voice/holdToTalk.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { earcon } from "../voice/speech.ts";
import { MicGlyph } from "./VoiceDock.tsx";
import { useAgentMentions } from "./AgentMentions.tsx";

export interface AskBoxProps {
  /** The Project to send to, or null to let the host work it out. */
  slug: string | null;
  about?: About | null;
  /** The chip's words for `about`. */
  aboutLabel?: string;
  /** Takes the item off (the companion's chip has an ×). Absent, the chip stays. */
  onClearAbout?: () => void;
  /** Shown on the chip: who it goes to and in which Project, "Rowan · Arcadia". */
  to?: string;
  /** Sent, to this Project (the routed one when slug was null). */
  onSent?: (slug: string) => void;
  /** The box is the one conversation's, wherever it is drawn: its pictures, question and problems go along with its words. */
  shared?: boolean;
  /** On its way to this Project: the conversation can open to show it. */
  onSending?: (slug: string) => void;
  /** The words opened a screen instead of being sent, so a panel over the page can fold away. */
  onWent?: () => void;
  /** Who answers, for labels: "Rowan". */
  name: string;
  /** For labels when slug is given. */
  projectTitle?: string;
  /** A Project's title, to say where a worked-out message went. */
  titleOf?: (slug: string) => string;
  /** Words inside the empty field; the room leaves it empty. */
  placeholder?: string;
  /** The field's accessible name, when the default ("Message Rowan in …") isn't right. */
  label?: string;
  field?: RefObject<HTMLTextAreaElement | null>;
  /** The id of the textarea, for an outside label. */
  id?: string;
  rows?: number;
  /**
   * The way back to where "Ask about this" was pressed, drawn beside the
   * chip: a link of its own, apart from the chip's Remove context, so taking
   * the item off never leaves the room and going back never drops the draft.
   */
  back?: { href: string; label: string; about: About; onReturn: () => void; onEarlier?: () => void } | null;
  /**
   * Keeps what is typed on this device under this key, across leaving, reloads
   * and closed tabs, until the host has the message (client/keptWords.ts).
   */
  draftKey?: string;
  /**
   * Told whether a message is being written: words in the field while it (or
   * the full-screen composer) is in use, or speech being heard. The one calm
   * screen holds new arrivals back meanwhile (views/One.tsx).
   */
  onWriting?: (writing: boolean) => void;
  /** Nothing goes until the operator chooses a Project, even where the host could work one out (the subject the words were for is gone). */
  mustPick?: boolean;
  /** For a new message from the rovers, use a named project or ask the operator. */
  projectChoices?: readonly { slug: string; title: string }[];
}

/** What "Return to …" calls the place it goes back to. */
export const returnWord = (about: About): string => (about.kind === "topic" ? "thread" : about.kind);

const notSentAbout = (label: string) => `Your message about “${label}” wasn't sent. Its words are kept in the home screen's box.`;

export function AskBox({ slug, about, aboutLabel, onClearAbout, to, onSent, onSending, name, projectTitle, titleOf, placeholder, label, field, id, rows = 2, back = null, draftKey, onWriting, onWent, mustPick = false, projectChoices, shared = false }: AskBoxProps) {
  const { send, busy, pending, boxes } = useTalk();
  const source = useSource();
  /** The Zen composer: this box's words on a full screen (components/ZenComposer.tsx). */
  const [zen, setZen] = useState(false);
  const zenNow = useRef(zen);
  zenNow.current = zen;
  const turn = slug ? pending[slug] : undefined;
  const replyText = turn?.reply ? turn.reply.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n") : turn?.text || null;
  const status = useCoordinatorStatus(useOverHttp());
  const canPicture = !!status.live && !!status.pictures;
  const kept = useKeptText(draftKey);
  const { text, setText } = kept;
  const [box, { tray, asking, routing, problem, went, saved, announce }] = useBox(shared && draftKey ? boxes.of(draftKey) : null);
  const setTray = (next: Parameters<typeof box.set<"tray">>[1]) => box.set("tray", next);
  const setAnnounce = (words: string) => box.set("announce", words);
  const setAsking = (next: Box["now"]["asking"]) => box.set("asking", next);
  const setRouting = (on: boolean) => box.set("routing", on);
  const setProblem = (why: string | null) => box.set("problem", why);
  const setWent = (words: string | null) => box.set("went", words);
  const setSaved = (next: Box["now"]["saved"]) => box.set("saved", next);
  const editText: typeof setText = (next) => {
    if (projectChoices) setAsking(null);
    setText(next);
  };
  /** No longer on screen; a send begun here can still be going. */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const [dragging, setDragging] = useState(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const area = field ?? own;
  const mentions = useAgentMentions(area, text, editText);
  const file = useRef<HTMLInputElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const hintId = `${uid}-hint`;
  const toId = `${uid}-to`;
  const reach = reachOf(status);
  // Who gets it, before it is sent. The chip already names the recipient when it shows one; then only Rowan being away is added.
  const chipNamesTo = !!(about && aboutLabel && to);
  const toLine = chipNamesTo
    ? reach === "stored"
      ? `${name} isn't running here, so this is saved for later, not answered now.`
      : null
    : projectChoices ? "Name a project in your message, or choose where it goes."
    : recipientWords({ kind: "coordinator", name, project: slug ? (projectTitle ?? slug) : null, reach });
  const questionId = `${uid}-q`;

  useEffect(() => {
    if (!asking) return;
    if (zenNow.current) setZen(false);
    else firstChoice.current?.focus();
  }, [asking]);
  // Back from Zen with a question waiting: its first choice gets the focus. Opening Zen
  // while a question waits is the operator's choice and stays open.
  useEffect(() => {
    if (!zen && box.now.asking) firstChoice.current?.focus();
  }, [zen, box]);
  // "Sent to …" belongs to a worked-out message; it goes once the box is scoped again.
  useEffect(() => {
    if (slug || about) box.set("went", null);
  }, [slug, about, box]);

  const add = (files: File[]) => {
    if (!canPicture || files.length === 0) return;
    // Failed pictures don't take a place; a second paste before the next render sees the first.
    const room = MAX_PICTURES - box.now.tray.filter((p) => !p.problem).length;
    if (room <= 0) {
      setAnnounce(`Up to ${MAX_PICTURES} pictures per message.`);
      return;
    }
    for (const f of files.slice(0, room)) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`;
      const url = URL.createObjectURL(f);
      const early = pictureProblem(f);
      const label = f.name && f.name !== "image.png" ? f.name : "Pasted picture";
      const entry = { key, name: label, url, held: null, problem: early };
      setTray((t) => [...t, entry]);
      if (early) {
        setAnnounce(`${label} couldn't be added: ${early}`);
        continue;
      }
      void holdPicture(f).then(
        (held) => {
          setTray((t) => t.map((p) => (p.key === key ? { ...p, held } : p)));
          setAnnounce(`${label} added.`);
        },
        (error: unknown) => {
          const why = error instanceof Error ? error.message : String(error);
          setTray((t) => t.map((p) => (p.key === key ? { ...p, problem: why } : p)));
          setAnnounce(`${label} couldn't be added: ${why}`);
        }
      );
    }
    if (files.length > room) setAnnounce(`Only ${room} more picture${room === 1 ? "" : "s"} fit in one message.`);
  };
  const remove = (key: string) => {
    const gone = box.now.tray.find((p) => p.key === key);
    if (!gone) return;
    box.drop([gone]);
    setAnnounce(`${gone.name} removed.`);
  };

  const uploading = tray.some((p) => !p.held && !p.problem);
  const ready = tray.filter((p) => p.held).map((p) => p.held!.id);
  const hasSomething = !!text.trim() || ready.length > 0;
  // Two messages' pictures can meet in one box; the host takes only so many.
  const tooMany = ready.length > MAX_PICTURES ? `Up to ${MAX_PICTURES} pictures per message. Remove ${ready.length - MAX_PICTURES}, then send.` : null;

  /** The words, wherever they are now: this composer may have gone, and its box moved to another subject, during a send. */
  const change = (next: (t: string) => string) => {
    if (gone.current && box.key && box.key !== draftKey) handWords(box.key, next(keptDraft(box.key)));
    else setText(next);
  };
  const deliver = async (to: string, what: About | undefined, said = text, was = said) => {
    const words = said.trim() || "What do you make of this?";
    const keep = said;
    // The words stay on this device until the host has them, even if the page closes now.
    kept.sending(keep);
    kept.clearRecovered();
    // Words added while the Project was worked out aren't in the message: they stay for the next one.
    change((t) => (t === said || t === was ? "" : t.startsWith(was) ? t.slice(was.length).trimStart() : t));
    setAsking(null);
    box.set("sentTo", to);
    // The conversation shows why a reply failed, whichever box the message was written in.
    if (shared) boxes.of(TALK_DRAFT).set("sentTo", to);
    onSending?.(to);
    const sent = await send(to, words, { about: what ?? undefined, pictures: ready }).catch(() => false as const);
    if (!sent && !hostReachable() && ready.length === 0 && queueMessage({ slug: to, words, ...(what ? { about: what } : {}), from: slug ?? "*" })) {
      // No connection: it waits on this device and goes by itself when the host is back (client/outbox.ts).
      kept.done();
      const note = "No connection. Saved on this device; it sends by itself when the host is back.";
      setAnnounce(note);
      return;
    }
    if (!sent) {
      // Anything typed while it was sending stays, after the message.
      const back = (t: string) => (t.trim() ? `${keep}\n\n${t}` : keep);
      change(back);
      kept.done();
      setProblem("Not sent. Your words are back in the box; send them again when you're connected.");
      // A box about one item that is off screen now, behind the conversation: said there too, with where the words are.
      const general = boxes.of(TALK_DRAFT);
      if (shared && aboutLabel && box.key !== TALK_DRAFT && gone.current) general.set("problem", notSentAbout(aboutLabel));
      return;
    }
    kept.done();
    box.drop(tray);
    if (sent.storedOnly) {
      const words = storedOnlyWords(name, titleOf?.(to) ?? (to === slug ? projectTitle : undefined) ?? to);
      setSaved({ words, href: threadHref(to, sent.said, what) });
      setAnnounce(words);
    }
    if (!slug) setWent(`Sent to ${titleOf?.(to) ?? to}${what?.kind === "step" ? `, about ${what.code}` : ""}.`);
    onSent?.(to);
  };

  /**
   * `said` is the message: the field's words, or with push-to-talk, the field's words and what was heard.
   * Resolves with why it didn't go, or null once it went (Zen shows the reason over its own layer).
   */
  const submit = async (said = text): Promise<string | null> => {
    if (!(said.trim() || ready.length > 0)) return "There's nothing to send yet.";
    if (busy || box.now.routing || box.inFlight) return "Wait for the last message to finish, then send.";
    if (uploading) return "Wait for the pictures to finish, then send.";
    if (tooMany) {
      setProblem(tooMany);
      return tooMany;
    }
    box.begin();
    try {
      await submitNow(said);
      return box.now.problem;
    } finally {
      box.end();
    }
  };
  /** The projects' names, read ahead so a message never waits for them. Until they are in, only the project on screen and the shared screens are known. */
  const names = useRef<readonly Pick<ProjectSummary, "slug" | "title">[]>(slug ? [{ slug, title: projectTitle ?? slug }] : []);
  useEffect(() => {
    let on = true;
    void source.portfolio().then((p) => on && (names.current = p.projects), () => undefined);
    return () => void (on = false);
  }, [source]);
  const asksFor = (said: string): Screen | null => {
    if (ready.length > 0) return null;
    const here = parse(window.location.hash);
    return screenAsked(said, { projects: projectChoices ?? names.current, here: here.name === "project" ? here.slug : null, bare: !slug && !about });
  };
  /** "Take me to ping settings" opens that screen and sends nothing (contract/screens.ts). Back undoes it. */
  const openAsked = (screen: Screen) => {
    setText("");
    kept.clearRecovered();
    setAsking(null);
    setZen(false);
    const opened = openScreen(screen);
    const words = opened ? `Opened ${screen.label}.` : `You're already on ${screen.label}.`;
    setAnnounce(words);
    setWent(words);
    if (opened) onWent?.();
  };
  const submitNow = async (said: string) => {
    // On a failure the message goes back in the field; anything typed meanwhile stays after it.
    const before = text;
    const restore = () => setText((t) => (t === before ? said : t.startsWith(before) ? `${said}${t.slice(before.length)}` : t));
    setProblem(null);
    // Sent again from its own box: the conversation no longer says it wasn't.
    if (shared && aboutLabel && boxes.of(TALK_DRAFT).now.problem === notSentAbout(aboutLabel)) boxes.of(TALK_DRAFT).set("problem", null);
    setWent(null);
    setSaved(null);
    const screen = asksFor(said);
    if (screen) return openAsked(screen);
    if (slug) return deliver(slug, about ?? undefined, said, before);
    if (projectChoices) {
      const named = namedProjects(said, projectChoices);
      if (named.length === 1) return deliver(named[0].slug, undefined, said, before);
      setText(said);
      setAsking({ kind: "ask", question: "Which project should get this message?", choices: projectChoices.map(({ slug, title }) => ({ slug, label: title })) });
      return;
    }
    if (mustPick || !status.route) {
      // Spoken words aren't in the field yet; put them there so nothing said is lost.
      restore();
      setProblem(mustPick ? "Choose where these words go first." : "Pick a Project first: this host can't work it out.");
      return;
    }
    setRouting(true);
    try {
      const route = await routeAsk(said, ready);
      if (route.kind === "sure") {
        setAnnounce(`Sending to ${route.slug}. ${route.why}`);
        await deliver(route.slug, route.about, said, before);
      } else {
        // The question's choices send what is in the field, so the spoken words wait there, with anything typed since.
        restore();
        setAsking(route);
      }
    } catch (error) {
      // Routing failed before anything was sent: the words wait in the field to send again.
      restore();
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setRouting(false);
    }
  };

  const pick = (c: AskChoice) => {
    if (box.inFlight || uploading || !hasSomething) return;
    if (tooMany) return setProblem(tooMany);
    if (projectChoices && !projectChoices.some(({ slug }) => slug === c.slug)) {
      setAsking(null);
      setProblem("That project is no longer here. Try sending again to choose another.");
      return;
    }
    box.begin();
    setSaved(null);
    void deliver(c.slug, c.about).finally(() => {
      box.end();
    });
  };

  // Push-to-talk: hold Talk, speak, let go, and the words are sent like typed ones.
  const voice = useVoice();
  const tell = (message: string) => {
    // With voice on, Arcadia says it (and captions it); otherwise the screen reader hears it.
    if (voice) voice.say(message);
    else setAnnounce(message);
  };
  const talk = useHoldToTalk(
    (heard) => {
      if (busy || uploading || routing) {
        // Nothing is lost: the words wait in the field to send by hand.
        setText((t) => [t.trim(), heard].filter(Boolean).join(" "));
        return tell("Still sending the last message. Your words are in the box; send them when it's done.");
      }
      const message = [text.trim(), heard].filter(Boolean).join(" ");
      earcon("heard", voice?.sounds ?? false);
      tell(projectChoices || asksFor(message) ? `I heard: ${message}` : `Sending to ${name}: ${message}`);
      void submit(message);
    },
    (why) => {
      earcon("refused", voice?.sounds ?? false);
      tell(why);
    },
    (heard) => {
      // The mic failed mid-turn: what was heard waits in the field to send by hand.
      setText((t) => [t.trim(), heard].filter(Boolean).join(" "));
      tell("Your words are in the box; send them when you're ready.");
    }
  );
  const lastPointer = useRef(0);
  const [inUse, setInUse] = useState(false);
  const writing = (!!text.trim() && (inUse || zen)) || talk?.state === "held" || talk?.state === "latched";
  const tellWriting = useRef(onWriting);
  tellWriting.current = onWriting;
  useEffect(() => {
    tellWriting.current?.(writing);
  }, [writing]);
  useEffect(() => () => tellWriting.current?.(false), []);
  const talkLabel = !talk ? "" : talk.state === "held" ? "Listening. Let go to send" : talk.state === "latched" ? "Listening. Press again to send" : talk.state === "sending" ? "Sending what you said" : `Talk to ${name}. Hold to speak, let go to send`;

  const routingQuestion = asking && (
        <div className="ask-question stack" role="group" aria-labelledby={questionId}>
          <p id={questionId} className="t-small" style={{ margin: 0 }}>
            <strong>{name}:</strong> {asking.question}
          </p>
          <div className="ask-choices">
            {asking.choices.map((c, i) => (
              <button key={`${c.slug}-${i}`} ref={i === 0 ? firstChoice : undefined} type="button" className="btn" onClick={() => pick(c)} disabled={busy || uploading || !hasSomething}>
                {projectChoices ? `Send to ${c.label}` : c.label}
              </button>
            ))}
            <button type="button" className="btn btn-quiet" onClick={() => { setAsking(null); if (projectChoices) area.current?.focus(); }}>
              {projectChoices ? "Back to message" : "Not these"}
            </button>
          </div>
        </div>
      );
  return (
    <div className="ask-box stack">
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {((about && aboutLabel) || back) && (
        <div className="ask-context">
          {about && aboutLabel && (
            <span className="ask-about row-tight">
              <span className="t-label">About</span>
              <span className="ask-about-text" title={aboutLabel}>
                {aboutLabel}
              </span>
              {to && (
                <>
                  {" "}
                  <span className="t-label ask-about-to">To {to}</span>
                </>
              )}
              {onClearAbout && (
                <button
                  type="button"
                  className="btn btn-quiet ask-x"
                  onClick={() => {
                    onClearAbout();
                    // The field keeps focus and what is typed: only the item comes off.
                    area.current?.focus();
                  }}
                  aria-label={`Remove context: ${aboutLabel}`}
                  title="Remove context"
                >
                  <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </span>
          )}
          {back && (
            <span className="ask-back row-tight">
              <a className="btn btn-quiet ask-return" href={back.href} onClick={back.onReturn} aria-label={`Return to ${returnWord(back.about)}: ${back.label}`}>
                <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Return to {returnWord(back.about)}</span>
              </a>
              {back.onEarlier && (
                <button type="button" className="btn btn-quiet ask-earlier" onClick={back.onEarlier}>
                  Earlier about this
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {!zen && routingQuestion}

      {tray.length > 0 && (
        <ul className="ask-tray" aria-label="Pictures to send">
          {tray.map((p, i) => (
            <li key={p.key} className="ask-pic" data-state={p.problem ? "failed" : p.held ? "ready" : "sending"}>
              <img src={p.url} alt={`Picture ${i + 1} of ${tray.length}: ${p.name}`} />
              {!p.held && !p.problem && <span className="ask-pic-state t-label">Adding…</span>}
              {p.problem && (
                <span className="ask-pic-state t-label" title={p.problem}>
                  Not added
                </span>
              )}
              <button type="button" className="ask-pic-x" onClick={() => remove(p.key)} aria-label={`Remove picture ${i + 1}, ${p.name}`}>
                <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="companion-composer ask-composer"
        data-dragging={dragging ? "" : undefined}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) mentions.close();
        }}
        onKeyDown={(event) => {
          if (!mentions.picker || event.key !== "Escape" || event.defaultPrevented) return;
          event.preventDefault();
          mentions.close();
          area.current?.focus();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onDragOver={(e) => {
          if (!canPicture || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          const files = picturesIn(e.dataTransfer);
          if (!canPicture || files.length === 0) return;
          e.preventDefault();
          add(files);
        }}
      >
        <label className="sr-only" htmlFor={id ?? `${uid}-say`}>
          {label ?? (about && aboutLabel ? `Ask ${name} about ${aboutLabel}` : slug ? `Message ${name}${projectTitle ? ` in ${projectTitle}` : ""}` : `Message ${name}; it works out the Project`)}
        </label>
        <textarea
          id={id ?? `${uid}-say`}
          ref={area}
          rows={rows}
          value={text}
          placeholder={placeholder}
          aria-describedby={[toLine ? toId : null, canPicture ? hintId : null].filter(Boolean).join(" ") || undefined}
          onChange={(e) => mentions.edit(e.currentTarget)}
          onSelect={(e) => mentions.closeIfMoved(e.currentTarget)}
          onFocus={() => setInUse(true)}
          onBlur={() => setInUse(false)}
          onPaste={(e) => {
            const files = picturesIn(e.clipboardData);
            if (!canPicture || files.length === 0) return;
            e.preventDefault();
            add(files);
          }}
          onKeyDown={(e) => {
            if (mentions.keyDown(e) || e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="ask-tools">
        <button type="button" className="btn btn-quiet ask-zen" onClick={() => setZen(true)} aria-label="Write full screen" title="Write full screen">
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {canPicture && (
          <>
            <input
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              hidden
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <button type="button" className="btn btn-quiet ask-attach" onClick={() => file.current?.click()} aria-label="Add a picture" title="Add a picture (or paste or drop one)">
              <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1.5" y="3" width="13" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="5.5" cy="6.5" r="1.3" fill="currentColor" />
                <path d="M2.5 12 L6.5 8.5 L9 10.5 L11 9 L14 11.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              </svg>
            </button>
          </>
        )}
        {mentions.button}
        {talk && (
          <button
            type="button"
            className="btn btn-quiet mic ask-talk"
            data-state={talk.state === "idle" ? "ready" : talk.state === "sending" ? "working" : "listening"}
            aria-pressed={talk.state === "held" || talk.state === "latched"}
            aria-label={talkLabel}
            title={talkLabel}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              // Keeps focus (and the phone's keyboard) where it was, and the press on this button.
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
            {talk.state !== "idle" && <span className="t-label">{talk.state === "sending" ? "Sending" : "Listening"}</span>}
          </button>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || routing || uploading || !hasSomething}
          aria-label={uploading ? "Send (waiting for pictures)" : "Send"}
          onPointerDown={(e) => {
            // A tap on Send leaves focus in the field: a phone's keyboard stays up and the field stays put.
            if (e.button === 0 && document.activeElement === area.current) e.preventDefault();
          }}
        >
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 8 L14 2 L10 14 L8 9 Z" fill="currentColor" />
          </svg>
        </button>
        </div>
        {mentions.picker}
      </form>
      {toLine && (
        <p id={toId} className="t-small ask-to" data-reach={reach} style={{ margin: 0 }}>
          {toLine}
        </p>
      )}
      {saved && (
        <p className="t-small ask-saved" data-delivery="saved" style={{ margin: 0 }}>
          {saved.words} <a href={saved.href}>Open the message</a>
        </p>
      )}
      {canPicture && (
        <p id={hintId} className="sr-only">
          Paste or drop a screenshot here, or use Add a picture. Up to {MAX_PICTURES}.
        </p>
      )}
      {talk && talk.state !== "idle" && (
        // Shown, not announced: the screen reader would talk over the operator.
        <p className="t-small ask-heard" style={{ margin: 0 }}>
          {talk.heard ? `“${talk.heard}”` : "Listening…"}
        </p>
      )}
      {went && !routing && !asking && (
        <p className="t-small" style={{ margin: 0 }}>
          {went}
        </p>
      )}
      {routing && (
        <p className="t-small" role="status" style={{ margin: 0 }}>
          Working out which Project this is about…
        </p>
      )}
      {problem && (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          {problem}
        </p>
      )}
      <OutboxList slug={slug} />
      <ZenComposer
        open={zen}
        onClose={() => {
          setZen(false);
          area.current?.focus();
        }}
        text={text}
        setText={editText}
        onSend={(words) => submit(words)}
        to={projectChoices ? "Name a project, or choose where it goes" : slug ? `${name}${projectTitle ? ` in ${projectTitle}` : ""}` : `${name} (it works out the Project)`}
        reply={replyText}
        busy={busy || routing}
      />
      {kept.recovered && !problem && (
        <p className="t-small ask-recovered" role="status" style={{ margin: 0 }}>
          {RECOVERED_WORDS}
        </p>
      )}
    </div>
  );
}

/** The thread a stored message sits in: its own, or the one its item files to. */
function threadHref(slug: string, said: ConversationMessage | null, about: About | undefined): string {
  const key = said?.thread?.key ?? (said?.about ? threadKey(said.about) : about ? threadKey(about) : GENERAL_KEY);
  return href({ name: "project", slug, tab: "map", sheet: { kind: "thread", id: key } });
}
