/**
 * The thread mark: the name of the thread a message lives in, drawn above
 * the message's bubble and joined to its top-left corner by a thin arc. It
 * is a link into the thread, named "in thread <name>", with a hit area of at
 * least 44 units. ▲ shows only while a question waits in the thread.
 *
 * Used where messages of many threads run together (History, the room),
 * never inside a thread, and once per run (design/thread.ts markedMessages).
 *
 * Geometry (app.css .thread-mark): the name in 13-unit ink.secondary; the
 * arc 1.5 units wide on a 13.5-unit radius, meeting the bubble 16 units in
 * and ending 3 units above it. On the sky the mark takes ink.inverse (light)
 * or ink.secondary (dark).
 */
export function ThreadMark({ name, to, needsYou = false, sky = false }: { name: string; to: string; needsYou?: boolean; sky?: boolean }) {
  return (
    <a className="thread-mark" href={to} data-sky={sky ? "" : undefined} aria-label={`in thread ${name}`}>
      <ThreadArc />
      {needsYou && (
        <span className="thread-mark-ask" aria-hidden="true">
          ▲
        </span>
      )}
      <span className="thread-mark-name">{name}</span>
    </a>
  );
}

/** The arc that joins a thread's name to the message under it. */
export const ThreadArc = () => (
  <svg className="thread-mark-arc" viewBox="0 0 32 16" aria-hidden="true">
    {/* A quarter circle of radius 13.5: up from the bubble, 16 in, then across to the name. */}
    <path d="M16.75 16 A13.5 13.5 0 0 1 30.25 2.5 H32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);
