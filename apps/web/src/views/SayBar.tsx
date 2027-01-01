/**
 * The message box at the foot of the home screen, list or rovers, always in
 * view: say what you want done, or name a screen to go to it
 * (contract/screens.ts). One line until it is used, so the page stays calm;
 * its other tools come with it. The question and the answer show right above
 * the words. It stays through a lost connection, so what is said then waits
 * on this device like any other message.
 *
 * It tells the page how tall it is (`--say-bar-room`), so whatever else rests
 * at the foot, an Undo or a launch, always stands above it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProjectSummary } from "../contract/operator.ts";
import { AskBox } from "../components/AskBox.tsx";
import { draftKeyOf, Reply } from "./One.tsx";

/** A press in the box can take the cursor out of it just before it lands (Safari): that isn't leaving. */
const PRESS_MS = 700;

export function SayBar({ projects, onUse }: { projects: ProjectSummary[]; /** Whether the operator is at the box: the rovers' tour waits for them. */ onUse: (inUse: boolean) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Not the browser's own focus: Safari moves none to a pressed button, and the button would go before the press lands.
  const [used, setUsed] = useState(false);
  useEffect(() => {
    onUse(used);
    return () => onUse(false);
  }, [used, onUse]);
  // Its full screen is drawn outside it, and is still the box.
  const within = (node: EventTarget | null) => node instanceof Element && (!!bar.current?.contains(node) || !!node.closest(".zen-composer"));
  const pressedAt = useRef(Number.NEGATIVE_INFINITY);
  /** Sent, or the phone's keyboard closed: still in use only with the cursor in it, words waiting, or its question open. */
  const settle = () => window.setTimeout(() => {
    if (!bar.current) return;
    setUsed(within(document.activeElement) || !!field.current?.value.trim() || !!bar.current.querySelector(".ask-question"));
  }, 0);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const here = within(event.target);
      if (here) pressedAt.current = event.timeStamp;
      setUsed(here);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);
  useLayoutEffect(() => {
    const at = bar.current;
    const page = at?.parentElement;
    if (!at || !page || typeof ResizeObserver === "undefined") return;
    const tell = () => page.style.setProperty("--say-bar-room", `${Math.ceil(at.getBoundingClientRect().height)}px`);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(at);
    return () => {
      watch.disconnect();
      page.style.removeProperty("--say-bar-room");
    };
  }, []);
  return (
    <div
      ref={bar}
      className="say-bar"
      data-used={used ? "" : undefined}
      onFocus={() => setUsed(true)}
      onBlur={(event) => {
        if (event.relatedTarget) {
          if (!within(event.relatedTarget)) setUsed(false);
        } else if (event.timeStamp - pressedAt.current > PRESS_MS) settle();
      }}
    >
      <div className="say-reply">
        <Reply projects={projects} slug={sentTo} onSlug={setSentTo} still />
      </div>
      <AskBox slug={null} name="Arcadia" label="Message Arcadia" field={field} titleOf={(to) => projects.find(({ slug }) => slug === to)?.title ?? to} rows={1} placeholder="Say anything" draftKey={draftKeyOf(null)} onSent={(to) => { setSentTo(to); settle(); }} projectChoices={projects} />
    </div>
  );
}
