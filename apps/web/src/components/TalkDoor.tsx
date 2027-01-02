import { openCompanion } from "../client/talk.tsx";

/** "Talk with Arcadia", wherever a screen offers it: opens the one conversation over, or beside, that screen. Focus comes back here on Close. */
export function TalkDoor({ children = "Talk with Arcadia" }: { children?: string }) {
  return (
    <button type="button" className="btn btn-quiet" data-talk-door="" aria-label="Talk with Arcadia" onClick={() => openCompanion()}>
      {children}
    </button>
  );
}
