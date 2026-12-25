/**
 * The names the operator sees and hears for Arcadia's personas. Each persona
 * keeps its fixed id (`rowan`) in every record and route; only the shown name
 * follows the operator's choice in Settings › Agent names, which the host
 * sends with /personas (mirror src/loop/personas.ts personaName).
 *
 * One registry for the whole app, filled from every /personas read (so a
 * second screen picks up a rename on its next refresh). Copy the app writes
 * itself asks `personaName`/`coordinatorName`; text written before a rename
 * (old messages, notes, summaries) reads through `withNames`, so it shows the
 * new name with nothing stored rewritten.
 */
import type { PersonaId } from "./operator.ts";

/** The shipped names (mirror src/loop/personas.ts PERSONAS). */
export const SHIPPED_NAMES: Readonly<Record<PersonaId, string>> = {
  rowan: "Rowan",
  ellis: "Ellis",
  mira: "Mira",
  nadia: "Nadia",
  iris: "Iris",
  sage: "Sage",
  quinn: "Quinn",
  clara: "Clara",
  vida: "Vida"
};

let shown: Record<string, string> = { ...SHIPPED_NAMES };
let version = 0;
const listeners = new Set<() => void>();

/** Takes the names from a /personas read; true when any shown name changed. */
export function setPersonaNames(people: readonly { id: string; name: string; defaultName?: string }[]): boolean {
  const next: Record<string, string> = { ...SHIPPED_NAMES };
  for (const p of people) if (p.name?.trim()) next[p.id] = p.name.trim();
  const changed = Object.keys(next).some((id) => next[id] !== shown[id]) || Object.keys(shown).some((id) => !(id in next));
  if (!changed) return false;
  shown = next;
  version++;
  for (const fn of listeners) fn();
  return true;
}

/** The name shown for a persona id now; an unknown id is capitalised. */
export function personaName(id: string): string {
  return shown[id] ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : id);
}

/** The coordinator's shown name (Rowan until the operator renames it). */
export const coordinatorName = (): string => personaName("rowan");

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Quoted words on one line ("…" or “…”): someone's own words, which keep the names they used. */
const QUOTED = /(“[^”\n]{0,400}”|"[^"\n]{0,400}")/;

/**
 * Text as it reads with the current names: each shipped name the operator
 * changed becomes their name, as a whole word ("Rowan's crew" → "Relay's
 * crew"). Ids (`rowan`), paths, words containing the name and quoted words
 * are left alone.
 */
export function withNames(text: string): string {
  if (!text) return text;
  const renamed = (Object.keys(SHIPPED_NAMES) as PersonaId[]).filter((id) => shown[id] && shown[id] !== SHIPPED_NAMES[id]);
  if (renamed.length === 0) return text;
  return text
    .split(QUOTED)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      let out = part;
      for (const id of renamed) out = out.replace(new RegExp(`(?<![\\p{L}\\d_/.-])${escape(SHIPPED_NAMES[id])}(?![\\p{L}\\d_-]|\\.[\\p{L}\\d])`, "gu"), shown[id]);
      return out;
    })
    .join("");
}

/** A card as it reads with the current names: title, body and options' words; ids and answers untouched. */
export function namedCard<T extends { title: string; body: string; options: readonly { label: string; consequence: string }[] }>(card: T): T {
  return {
    ...card,
    title: withNames(card.title),
    body: withNames(card.body),
    options: card.options.map((o) => ({ ...o, label: withNames(o.label), consequence: withNames(o.consequence) }))
  };
}

/**
 * The words a spoken or typed command may use to address the coordinator,
 * lowercased: its shown name, its shipped name and the role words, so the
 * old name still works after a rename.
 */
export function coordinatorAddresses(): string[] {
  const names = [coordinatorName(), SHIPPED_NAMES.rowan, "Relay", "Signal", "the coordinator", "coordinator"].map((n) => n.toLowerCase().replace(/[^\p{L}\d ]+/gu, " ").replace(/\s+/g, " ").trim());
  return [...new Set(names.filter(Boolean))];
}

export function subscribeNames(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Changes whenever a shown name does (for useSyncExternalStore). */
export const namesVersion = (): number => version;
