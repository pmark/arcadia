/**
 * Asking about something: the operator points at an item (a Focus Board
 * step, a card, a task), may add pictures, and the Project's coordinator gets
 * the item's context with their words. With no item in view, the host works
 * out which Project and item a message is about, or asks one short question.
 *
 * Shared by the server (handler.ts, coordinator.ts, askRoute.ts) and the browser.
 */
import type { About } from "./operator.ts";

/** POST, JSON { type, data } (base64): holds one picture until a message is sent; answers a HeldPicture. */
export const PICTURES_PATH = "/pictures" as const;

/** A picture held on the host, not yet part of a message. */
export interface HeldPicture {
  id: string;
  type: PictureType;
  bytes: number;
}

/** POST, JSON { text, pictures? (held ids) }: which Project and item a message is about (AskRoute). */
export const ASK_ROUTE_PATH = "/ask/route" as const;

/** The picture types the companion takes. SVG is left out: it can carry script. */
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];
export const PICTURE_EXT: Record<PictureType, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
/** Per picture. A full-screen Retina screenshot is about 3 to 6 MB. */
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
/** Per message. */
export const MAX_PICTURES = 4;

/** A stored picture: asset:<project>/<key> in the workspace asset store (docs/assets.md). */
export interface PictureRef {
  project: string;
  key: string;
  type: PictureType;
}

/** Where the browser loads a stored picture (the workspace asset route). */
export const pictureUrl = (p: Pick<PictureRef, "project" | "key">) => `/api/v1/assets/${encodeURIComponent(p.project)}/${p.key.split("/").map(encodeURIComponent).join("/")}`;
export const pictureRef = (p: Pick<PictureRef, "project" | "key">) => `asset:${p.project}/${p.key}`;

/** The body of one live turn (contract/coordinator.ts stream). */
export interface TurnInput {
  text: string;
  about?: About;
  /** Ids of pictures held with PICTURES_PATH; sending stores them in the Project's workspace assets. */
  pictures?: string[];
}

/** A choice the host offers when it can't tell what a message is about. */
export interface AskChoice {
  label: string;
  slug: string;
  about?: About;
}

export type AskRoute =
  /** Sure enough to send it there. */
  | { kind: "sure"; slug: string; about?: About; why: string }
  /** One short question, two to four choices. */
  | { kind: "ask"; question: string; choices: AskChoice[] };

/** Match whole project names and short names without mistaking part of a word for a name. */
export function namedProjects<P extends { slug: string; title: string }>(text: string, projects: readonly P[]): P[] {
  const words = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, " ").trim();
  const message = ` ${words(text)} `;
  return projects.filter(({ slug, title }) => [words(slug), words(title)].some((name) => name && message.includes(` ${name} `)));
}

/** Step codes as the board writes them: PPN-2, MO-14, NT-3. */
export const STEP_CODE = /\b([A-Za-z]{1,6}-\d{1,4})\b/g;

/** Checks the browser's body; a string is the reason it is refused. */
export function checkTurnInput(body: unknown, maxText: number): TurnInput | string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.text !== "string" || !b.text.trim()) return "text is required";
  if (b.text.length > maxText) return "text is too long";
  const out: TurnInput = { text: b.text };
  if (b.about !== undefined && b.about !== null) {
    const about = checkAbout(b.about);
    if (typeof about === "string") return about;
    out.about = about;
  }
  if (b.pictures !== undefined) {
    if (!Array.isArray(b.pictures) || b.pictures.length > MAX_PICTURES || !b.pictures.every((k) => typeof k === "string" && /^[0-9a-f]{32}$/.test(k))) return `pictures must be up to ${MAX_PICTURES} picture ids`;
    if (b.pictures.length) out.pictures = b.pictures as string[];
  }
  return out;
}

export function checkAbout(value: unknown): About | string {
  const a = value as Record<string, unknown>;
  if (!a || typeof a !== "object") return "about is invalid";
  const id = (k: string) => typeof a[k] === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(a[k]);
  if (a.kind === "step" && id("code")) {
    if (a.at !== undefined && !(Number.isInteger(a.at) && (a.at as number) >= 0 && (a.at as number) < 100)) return "about.at is invalid";
    return { kind: "step", code: a.code as string, ...(a.at !== undefined ? { at: a.at as number } : {}) };
  }
  if ((a.kind === "card" || a.kind === "task" || a.kind === "topic") && id("id")) return { kind: a.kind, id: a.id as string };
  return "about must name a step (code), card (id), task (id) or topic (id)";
}
