/**
 * Names, not ids: what Rowan writes never shows a raw task_ or card_ id. The
 * host turns a known one into its thread's name as a link to the thread, and
 * a Focus Board step code into a link to its thread; an id it doesn't know
 * becomes plain words ("a task", "a card"). Rowan's brief asks it to name work
 * anyway; this is the guarantee.
 */
import { threadKey } from "./threads.ts";
import type { About, OperatorSource } from "./operator.ts";

export interface NameContext {
  slug: string;
  tasks: { id: string; title: string }[];
  cards: { id: string; title: string }[];
  steps?: { code: string; title: string }[];
}

/** The in-app address of a thread (client/router.ts: #/p/:slug/thread/:key). */
export function threadHref(slug: string, about: About): string {
  return `#/p/${encodeURIComponent(slug)}/thread/${encodeURIComponent(threadKey(about))}`;
}

/** A link's words: square brackets become round ones, since the app's Markdown ends a link's words at the first ]. */
const label = (text: string) => text.replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim();

/** A Markdown link with `title` as its words. */
export const mdLink = (title: string, href: string) => `[${label(title)}](${href})`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A task_ or card_ id, with its backticks and the word before it ("task
 * task_x", "card `card_x`"), never inside an address (a / : % . or word
 * character before it).
 */
const ID = /(?<![\w/%:.-])(?:(?:task|card)\s+)?`?((?:task|card)_[A-Za-z0-9]+)`?(?![\w-])/gi;

/** `text` with every task_ and card_ id named, and every known step code a link. */
export function nameIds(text: string, ctx: NameContext): string {
  // Links made here are held aside, so a step code inside a task's title isn't linked again.
  const held: string[] = [];
  // Private-use marks stand in for held links; a reply never holds them.
  const hold = (link: string) => `${held.push(link) - 1}`;
  const named = text.replace(ID, (_whole, id: string) => {
    const lower = id.toLowerCase();
    if (lower.startsWith("task_")) {
      const task = ctx.tasks.find((t) => t.id.toLowerCase() === lower);
      return task ? hold(mdLink(task.title, threadHref(ctx.slug, { kind: "task", id: task.id }))) : "a task";
    }
    const card = ctx.cards.find((c) => c.id.toLowerCase() === lower);
    return card ? hold(mdLink(card.title, threadHref(ctx.slug, { kind: "card", id: card.id }))) : "a card";
  });
  const codes = (ctx.steps ?? []).map((s) => s.code).filter(Boolean);
  // A step code is a link only where it stands alone: not inside a link's words or address.
  const STEP = codes.length ? new RegExp(`(?<![\\w/%:.\\[-])(${codes.map(escape).join("|")})(?![\\w\\]-])`, "g") : null;
  const linked = STEP ? named.replace(/\[[^\]]*\]\([^)\s]*\)/g, hold).replace(STEP, (code: string) => `[${code}](${threadHref(ctx.slug, { kind: "step", code })})`) : named;
  return linked.replace(/(\d+)/g, (_m, i: string) => held[Number(i)]);
}

/** What a Project's ids are called, read from its records now; a record that can't be read leaves its ids as plain words. */
export async function readNames(source: OperatorSource, slug: string): Promise<NameContext> {
  const [project, cards, board] = await Promise.all([source.project(slug).catch(() => null), source.cards({ project: slug }).catch(() => []), source.board().catch(() => null)]);
  return { slug, tasks: project?.tasks ?? [], cards, steps: board?.steps.filter((s) => s.project === slug) ?? [] };
}
