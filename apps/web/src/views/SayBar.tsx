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
  useEffect(() => {
    const away = (event: PointerEvent) => setUsed(!!bar.current?.contains(event.target as Node));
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
      onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && setUsed(false)}
    >
      <div className="say-reply">
        <Reply projects={projects} slug={sentTo} onSlug={setSentTo} still />
      </div>
      <AskBox slug={null} name="Arcadia" label="Message Arcadia" field={field} titleOf={(to) => projects.find(({ slug }) => slug === to)?.title ?? to} rows={1} placeholder="Say anything" draftKey={draftKeyOf(null)} onSent={setSentTo} projectChoices={projects} />
    </div>
  );
}
