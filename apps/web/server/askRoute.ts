/**
 * With no item in view, works out which Project (and which Focus Board step)
 * a message is about, so the companion can hand it to that Project's
 * coordinator, or asks one short question with choices.
 *
 * Plain reading first, no model: a step code in the words (PPN-2) or one
 * Project named. Only when that finds nothing does a classifier (a model that
 * can see the pictures) get a turn, and only its answer that names a real
 * Project or step counts; anything else becomes the question.
 */
import type { About, BoardStep, OperatorSource } from "../src/contract/operator.ts";
import { namedProjects, STEP_CODE, type AskChoice, type AskRoute } from "../src/contract/ask.ts";
import type { Picture } from "./pictures.ts";
import { DEFAULT_ROUTE_MODE, pointsBackIn, type RouteMode } from "./threadRoute.ts";

/** How long the latest exchange stays the topic a follow-up ("make it bigger") belongs to. */
export const LATEST_TOPIC_MS = 30 * 60_000;

export interface AskRouter {
  route(input: { text: string; pictures: string[] }): Promise<AskRoute>;
}

/** What a classifier may pick from. */
export interface RouteCandidates {
  projects: { slug: string; title: string }[];
  steps: { code: string; project: string; title: string; now?: string }[];
}

/** A model's guess. Any slug or code not among the candidates is ignored. */
export interface RouteGuess {
  slug: string | null;
  code: string | null;
  sure: boolean;
  /** Up to four slugs or codes it weighed, best first, for the question. */
  maybe?: string[];
}

export type RouteClassifier = (input: { text: string; pictures: Picture[]; candidates: RouteCandidates }) => Promise<RouteGuess | null>;

export function createAskRouter(opts: { source: OperatorSource; held: (id: string) => Picture | null; classify?: RouteClassifier; mode?: RouteMode; now?: () => Date }): AskRouter {
  const mode = opts.mode ?? DEFAULT_ROUTE_MODE;
  return {
    async route({ text, pictures }) {
      const portfolio = await opts.source.portfolio();
      const projects = portfolio.projects.map((p) => ({ slug: p.slug, title: p.title }));
      const board = await opts.source.board().catch(() => null);
      const slugs = new Set(projects.map((p) => p.slug));
      const steps = (board?.steps ?? []).filter((s) => slugs.has(s.project));
      const plain = readPlainly(text, projects, steps);
      // A Project mentioned in passing can be unrelated to where the work belongs, so a name alone is never sure:
      // the classifier decides in auto mode, and otherwise the operator does, with the named Project first.
      const named = plain?.kind === "sure" && !plain.about ? plain.slug : null;
      if (plain && !named) return plain;
      if (named && (mode === "ask" || !opts.classify)) return question(projects, steps, [named], { confirm: true });

      // The latest topic: words that point back at what was just said belong where it was said.
      // Only the Project's name leaves here; no Project's words reach another.
      // "This" beside a picture means the picture, which the classifier reads.
      const back = pictures.length || named ? null : pointsBackIn(text);
      const latest = back ? await latestExchange(opts.source, projects.map((p) => p.slug), (opts.now?.() ?? new Date()).getTime()) : null;
      if (back && latest) {
        const title = projects.find((p) => p.slug === latest)?.title ?? latest;
        if (back === "pointer" && mode === "auto") return { kind: "sure", slug: latest, why: `It follows your last message in ${title}.` };
        return question(projects, steps, [latest], { confirm: true });
      }

      const candidates: RouteCandidates = {
        projects,
        steps: steps.filter((s) => !s.doneAt).map((s) => ({ code: s.code, project: s.project, title: s.title, ...(nowLine(s) ? { now: nowLine(s) } : {}) }))
      };
      let guess: RouteGuess | null = null;
      if (opts.classify) {
        const held = pictures.map((id) => opts.held(id)).filter((p): p is Picture => !!p);
        guess = await opts.classify({ text, pictures: held, candidates }).catch(() => null);
      }
      const step = guess?.code ? steps.find((s) => s.code.toUpperCase() === guess.code!.toUpperCase()) : undefined;
      const slug = step?.project ?? (guess?.slug && slugs.has(guess.slug) ? guess.slug : null);
      if (guess?.sure && slug && mode === "auto") {
        const title = projects.find((p) => p.slug === slug)?.title ?? slug;
        return { kind: "sure", slug, ...(step ? { about: stepAbout(step) } : {}), why: step ? `It looks like ${step.code}, “${step.title}”.` : `It looks like ${title}.` };
      }
      return question(projects, steps, [...(step ? [step.code] : slug ? [slug] : []), ...(named ? [named] : []), ...(guess?.maybe ?? [])], { confirm: !!named });
    }
  };
}

/**
 * The Project of the newest exchange across every Project: the operator's
 * message or a coordinator reply with words, within LATEST_TOPIC_MS. Null
 * when nothing is that recent or a conversation can't be read, so the
 * message is asked about rather than guessed.
 */
export async function latestExchange(source: Pick<OperatorSource, "conversation">, slugs: string[], now: number): Promise<string | null> {
  let best: { slug: string; at: number } | null = null;
  for (const slug of slugs) {
    let messages;
    try {
      messages = await source.conversation(slug, { limit: 20 });
    } catch {
      return null;
    }
    for (const m of messages) {
      const words = m.parts.some((p) => p.kind === "text" && p.text.trim());
      const at = Date.parse(m.at);
      if (m.from.kind === "system" || !words || !Number.isFinite(at) || now - at > LATEST_TOPIC_MS) continue;
      if (!best || at > best.at) best = { slug, at };
    }
  }
  return best?.slug ?? null;
}

/** A code or one named Project in the words, or null. */
export function readPlainly(text: string, projects: RouteCandidates["projects"], steps: BoardStep[]): AskRoute | null {
  const codes = [...new Set([...text.matchAll(STEP_CODE)].map((m) => m[1].toUpperCase()))];
  const named = codes.map((c) => steps.find((s) => s.code.toUpperCase() === c)).filter((s): s is BoardStep => !!s);
  if (named.length === 1) return { kind: "sure", slug: named[0].project, about: stepAbout(named[0]), why: `You named ${named[0].code}.` };
  if (named.length > 1) {
    return { kind: "ask", question: "Which step is this about?", choices: named.slice(0, 4).map((s) => ({ label: `${s.code}: ${s.title}`, slug: s.project, about: stepAbout(s) })) };
  }
  const hits = namedProjects(text, projects);
  if (hits.length === 1) return { kind: "sure", slug: hits[0].slug, why: `You named ${hits[0].title}.` };
  return null;
}

function stepAbout(step: BoardStep): About {
  if (step.kind !== "you" || !step.instructions?.length) return { kind: "step", code: step.code };
  const ticked = new Set(step.checked ?? []);
  const at = step.instructions.findIndex((_, i) => !ticked.has(i));
  return { kind: "step", code: step.code, ...(at >= 0 ? { at } : {}) };
}

function nowLine(step: BoardStep): string | undefined {
  const ticked = new Set(step.checked ?? []);
  return step.instructions?.find((_, i) => !ticked.has(i))?.text;
}

/** One short question: the guesses first, then the operator's own open steps, then Projects. */
function question(projects: RouteCandidates["projects"], steps: BoardStep[], prefer: string[], { confirm = false } = {}): AskRoute {
  const choices: AskChoice[] = [];
  const add = (c: AskChoice) => {
    if (choices.length < 4 && !choices.some((x) => x.slug === c.slug && JSON.stringify(x.about) === JSON.stringify(c.about))) choices.push(c);
  };
  for (const key of prefer) {
    const step = steps.find((s) => s.code.toUpperCase() === key.toUpperCase());
    if (step) add({ label: `${step.code}: ${step.title}`, slug: step.project, about: stepAbout(step) });
    else {
      const p = projects.find((x) => x.slug === key);
      if (p) add({ label: p.title, slug: p.slug });
    }
  }
  // Steps the operator is in the middle of (some ticks, not done) are the likeliest.
  for (const s of steps.filter((s) => s.kind === "you" && !s.doneAt && (s.checked?.length ?? 0) > 0)) add({ label: `${s.code}: ${s.title}`, slug: s.project, about: stepAbout(s) });
  for (const p of projects) add({ label: p.title, slug: p.slug });
  if (choices.length === 1 && !confirm) return { kind: "sure", slug: choices[0].slug, ...(choices[0].about ? { about: choices[0].about } : {}), why: `It can only be ${choices[0].label}.` };
  return { kind: "ask", question: choices.some((c) => c.about) ? "Which is this about?" : "Which Project is this about?", choices };
}

/** Parses a classifier's reply: the first JSON object in it. */
export function parseGuess(reply: string): RouteGuess | null {
  const m = /\{[\s\S]*\}/.exec(reply);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[0]) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      slug: str(raw.slug),
      code: str(raw.code),
      sure: raw.sure === true,
      maybe: Array.isArray(raw.maybe) ? raw.maybe.filter((x): x is string => typeof x === "string").slice(0, 4) : undefined
    };
  } catch {
    return null;
  }
}

export function classifierPrompt(text: string, candidates: RouteCandidates, pictureCount: number): string {
  return [
    "Arcadia's operator wrote a message without saying which Project it is about. Pick the Project and, if one fits, the Focus Board step.",
    pictureCount ? `They added ${pictureCount} picture${pictureCount === 1 ? "" : "s"} (shown above); read any names, URLs or product words in them.` : "",
    "",
    "Projects (slug: title):",
    ...candidates.projects.map((p) => `- ${p.slug}: ${p.title}`),
    "",
    "Open Focus Board steps (code, project, title, and the line the operator is on):",
    ...candidates.steps.map((s) => `- ${s.code} (${s.project}): ${s.title}${s.now ? `; now: ${s.now}` : ""}`),
    "",
    `Their message: ${text.trim() || "(no words, only the pictures)"}`,
    "",
    'Answer with one JSON object and nothing else: {"slug": "<slug or null>", "code": "<step code or null>", "sure": <true only if there is no real doubt>, "maybe": ["<up to four slugs or codes, best first>"]}'
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}
