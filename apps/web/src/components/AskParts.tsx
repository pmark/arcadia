/** How the parts of an asked message are drawn: what it is about, and its pictures. */
import type { About, MessagePart } from "../contract/operator.ts";
import { pictureRef, pictureUrl } from "../contract/ask.ts";
import { href } from "../client/router.ts";

type PicturePart = Extract<MessagePart, { kind: "picture" }>;

/** A chip naming the item, opening it: the step over the board, the task's sheet. A card is pinned in its thread already. */
export function AboutChip({ about, slug }: { about: About; slug: string }) {
  const words = about.kind === "step" ? `${about.code}${about.at !== undefined ? ` · part ${about.at + 1}` : ""}` : about.kind === "task" ? "a task" : about.kind === "topic" ? (about.id === "general" ? "General" : `thread ${about.id}`) : "a card";
  const to = about.kind === "step" ? href({ name: "board", step: about.code }) : about.kind === "task" ? href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: about.id } }) : null;
  const body = (
    <>
      <span className="t-label">About</span>
      <span>{words}</span>
    </>
  );
  return to ? (
    <a className="ref ask-about-chip" href={to}>
      {body}
    </a>
  ) : (
    <span className="ref ask-about-chip">{body}</span>
  );
}

/** The message's pictures as thumbnails; each opens full size in a new tab. */
export function PictureStrip({ pictures, size = "md" }: { pictures: PicturePart[]; size?: "sm" | "md" }) {
  if (!pictures.length) return null;
  return (
    <ul className="ask-strip" data-size={size} aria-label={`${pictures.length} picture${pictures.length === 1 ? "" : "s"}`}>
      {pictures.map((p, i) => (
        <li key={p.key}>
          <a href={pictureUrl(p)} target="_blank" rel="noreferrer" title={pictureRef(p)}>
            <img src={pictureUrl(p)} alt={`Picture ${i + 1}: ${p.alt}`} loading="lazy" />
            <span className="sr-only"> (opens full size in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export const picturesOf = (parts: MessagePart[]): PicturePart[] => parts.filter((p): p is PicturePart => p.kind === "picture");
