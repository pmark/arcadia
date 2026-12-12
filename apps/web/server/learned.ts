/**
 * What Arcadia has learned, in one file on this host (<web state>/learned.json):
 * the operator's preferences, a Project's facts and practices, and problems
 * with Arcadia itself. It needs no engine, so a fresh install has it.
 *
 * Who may save what (design.md §4):
 * - The operator's own ask ("remember…") is saved at once, in force.
 * - Rowan may save a fact or practice about one Project, with evidence, at
 *   once; the room shows it with an Undo. Anything about the operator,
 *   anything for everywhere or Arcadia, anything that replaces a learning and
 *   anything without evidence is only proposed until the operator keeps it.
 * - Nothing about permission, gates, spending or secrets is kept at all: a
 *   learning is knowledge, never permission, and no gate reads this file.
 *
 * Proposals stay few: at most three open per Project (a fourth lapses the
 * oldest), and one nobody answers lapses after 14 days. Nothing in force
 * expires by itself.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { withFileLock, writeJsonAtomic } from "../../../src/loop/store.ts";
import {
  appliesIn,
  inForce,
  MAX_ACTIVE_PER_SCOPE,
  isQuiet,
  scopeProject,
  scopeWords,
  type LearnedAct,
  type Learning,
  type LearningKind,
  type LearningRef,
  type LearningScope
} from "../src/contract/learned.ts";

export const LEARNED_FILE = "learned.json";
export const LEARNING_MAX = 300;
export { MAX_ACTIVE_PER_SCOPE };
export const MAX_OPEN_PROPOSALS = 3;
export const PROPOSAL_LAPSE_DAYS = 14;
/** What a coordinator turn gets: at most this many lines and bytes; the rest are counted and found with recall_learnings. */
export const TURN_LINES = 40;
export const TURN_BYTES = 6 * 1024;

export function learnedPath(stateDir: string): string {
  return join(stateDir, LEARNED_FILE);
}

interface LearnedFile {
  version: 1;
  next: number;
  learnings: Learning[];
  imported?: { preferences?: string };
}

export interface CaptureInput {
  text: string;
  kind: LearningKind;
  scope: LearningScope;
  audience?: Learning["audience"];
  by: Learning["source"]["by"];
  how: "asked" | "noticed";
  quote?: string;
  evidence?: string[];
  ref: LearningRef;
  replaces?: string;
  followUp?: Learning["followUp"];
}

export interface CaptureResult {
  learning: Learning;
  /** saved: in force now; proposed: waits for the operator; existing: the same words were already kept (or proposed). */
  outcome: "saved" | "proposed" | "existing";
  /** Why a noticed learning was only proposed, in plain words. */
  why?: string;
}

/** Words that would make a learning a permission. Refused whoever asks; permission changes go through their own settings. */
const AUTHORITY =
  /\b(without (asking|approval|review|a card|my (ok|okay|word|say))|skip(ping)? (the )?(review|checks?|tests?|cards?|ci)|bypass|override|(you|rowan|workers?|arcadia) (may|can|are allowed to|is allowed to) (merge|deploy|spend|push|publish|delete|force)|auto-?merge|force[- ]push|no need to ask)\b/i;
/** A secret stated as a value ("the API key is sk_…", "password: hunter22"); talking about secrets is fine. */
const SECRET = /\b(passwords?|passphrases?|api[ _-]?keys?|secrets?|access tokens?|tokens?|credentials?|private keys?)\s*(is|are|=|:)\s*["'`]?(?=[^\s"'`]*\d)[^\s"'`]{8,}/i;
/**
 * Likely a real secret value: a known key prefix, or a long unbroken run of
 * key-like characters. A bare 40-character hex run passes, so commit SHAs can
 * be cited; the cost is that a 40-hex token without a known prefix passes too.
 */
const SECRET_VALUE = /\b(?:sk|pk|ghp|gho|ghs|github_pat|xox[abp]|AKIA)[-_A-Za-z0-9]{12,}|\b(?![0-9a-f]{40}\b)[A-Za-z0-9_-]{40,}\b/;
/** A password written out after a colon or equals sign, digits or not ("password: hunter2"). */
const PASSWORD = /\b(passwords?|passphrases?)\s*[:=]\s*(?=\S*[\d!@#$%^&*+=~])\S{4,}/i;

/** The Project that is Arcadia itself on this host (ARCADIA_SELF_PROJECT, default "arcadia"). */
export const selfProject = (env: NodeJS.ProcessEnv = process.env): string => (env.ARCADIA_SELF_PROJECT ?? "arcadia").trim() || "arcadia";

/** Evidence and quotes keep their words, with anything that looks like a secret value blanked. */
export function redact(text: string): string {
  return text.replace(new RegExp(SECRET_VALUE.source, "g"), "[redacted]").replace(new RegExp(PASSWORD.source, "gi"), (m) => m.replace(/\S{4,}$/, "[redacted]")).replace(new RegExp(SECRET.source, "gi"), (m) => m.replace(/["'`]?[^\s"'`]{8,}$/, "[redacted]"));
}

/** null when the words may be kept; otherwise why not, in plain words. */
export function refusal(text: string, kind?: LearningKind): string | null {
  // A problem names what Arcadia should be able to do ("Workers can deploy with my Allow"); it is shown as a problem, never as a rule.
  if (kind !== "problem" && AUTHORITY.test(text)) return "Learnings can't grant permission (merging, deploying, skipping review or checks). That stays with your settings and your word each time.";
  if (SECRET.test(text) || SECRET_VALUE.test(text) || PASSWORD.test(text)) return "Learnings never hold passwords, keys, tokens or other secrets.";
  return null;
}

export function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
const key = (text: string) => cleanText(text).toLowerCase().replace(/[“”"'‘’.!]/g, "");

export class LearnedStore {
  private readonly now: () => Date;
  constructor(
    readonly file: string,
    private readonly opts: { now?: () => Date; preferencesFile?: string; selfSlug?: string } = {}
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  /** Every learning, after lapsing old proposals and importing the old preferences file once. */
  all(): Learning[] {
    return this.mutate((f) => f.learnings, { readOnly: true });
  }

  get(id: string): Learning | undefined {
    return this.all().find((l) => l.id === id);
  }

  /** What applies in one Project: everywhere, its own, and Arcadia's in the Arcadia Project. */
  forProject(slug: string, selfSlug?: string): Learning[] {
    return this.all().filter((l) => appliesIn(l, slug, selfSlug));
  }

  capture(input: CaptureInput): CaptureResult {
    const text = cleanText(input.text);
    if (!text) throw new Error("Say what to keep in a few words.");
    if (text.length > LEARNING_MAX) throw new Error(`Keep a learning under ${LEARNING_MAX} characters.`);
    const refused = refusal(text, input.kind);
    if (refused) throw new Error(refused);
    const decided = decide(input);
    return this.mutate((f) => {
      const at = this.now().toISOString();
      const same = f.learnings.find((l) => l.scope === input.scope && l.state !== "retired" && key(l.text) === key(text));
      if (same) {
        // Said again by the operator: a proposal of the same words is kept now, and a doubted one is current again.
        if ((same.state === "proposed" || same.state === "doubted") && decided.state === "active" && input.by === "operator") {
          if (same.state === "proposed") assertRoom(f, same.scope);
          same.state = "active";
          same.history.push({ at, by: input.by, change: "kept (asked again)" });
          if (same.replaces) retire(f, same.replaces, "replaced", input.by, at);
          return { learning: same, outcome: "saved" as const };
        }
        return { learning: same, outcome: "existing" as const };
      }
      // What the operator turned down (or let lapse) isn't offered again in the same words; their own ask still is.
      if (input.by !== "operator") {
        const turnedDown = f.learnings.find((l) => l.scope === input.scope && l.state === "retired" && (l.retiredWhy === "declined" || l.retiredWhy === "lapsed" || l.retiredWhy === "forgotten") && key(l.text) === key(text));
        if (turnedDown) throw new Error(`The operator already turned this down (${turnedDown.id}); don't offer it again.`);
      }
      // A learning may replace only one in force where it was learned: never another Project's.
      if (input.replaces && !f.learnings.some((l) => l.id === input.replaces && inForce(l) && appliesIn(l, input.ref.project, this.opts.selfSlug))) throw new Error(`${input.replaces} isn't a learning in force here.`);
      if (decided.state === "active") assertRoom(f, input.scope);
      const learning: Learning = {
        id: `L${f.next}`,
        text,
        kind: input.kind,
        scope: input.scope,
        audience: input.audience ?? (input.kind === "preference" ? "rowan" : "both"),
        state: decided.state,
        ...(input.replaces ? { replaces: input.replaces } : {}),
        source: {
          by: input.by,
          how: input.how,
          ...(input.quote ? { quote: redact(cleanText(input.quote)).slice(0, 300) } : {}),
          ...(input.evidence?.length ? { evidence: input.evidence.map((e) => redact(cleanText(e)).slice(0, 300)).filter(Boolean).slice(0, 5) } : {}),
          ref: input.ref,
          at
        },
        ...(input.followUp ? { followUp: input.followUp } : {}),
        use: { count: 0 },
        history: [{ at, by: input.by, change: decided.state === "active" ? (input.how === "asked" ? "saved on the operator's word" : "noted") : "proposed" }]
      };
      f.next += 1;
      f.learnings.push(learning);
      // A replacing learning the operator asked for retires the one it replaces.
      if (learning.state === "active" && learning.replaces) retire(f, learning.replaces, "replaced", input.by, at);
      if (learning.state === "proposed") lapseExtraProposals(f, learning, at);
      return { learning, outcome: learning.state === "active" ? ("saved" as const) : ("proposed" as const), ...(decided.why ? { why: decided.why } : {}) };
    });
  }

  /** The operator's own hand (the Learned views), or Rowan on the operator's quoted word. */
  act(input: LearnedAct, by = "operator"): Learning {
    return this.mutate((f) => {
      const l = f.learnings.find((x) => x.id === input.id);
      if (!l) throw new Error(`No learning ${input.id}.`);
      const at = this.now().toISOString();
      switch (input.act) {
        case "keep": {
          if (l.state !== "proposed") throw new Error(`${l.id} is already ${l.state === "retired" ? "retired" : "kept"}.`);
          if (input.scope) setScope(l, input.scope, this.opts.selfSlug);
          assertRoom(f, l.scope);
          l.state = "active";
          l.history.push({ at, by, change: `kept${input.scope ? ` for ${scopeWords(l.scope)}` : ""}` });
          if (l.replaces) retire(f, l.replaces, "replaced", by, at);
          break;
        }
        case "decline":
          if (l.state !== "proposed") throw new Error(`${l.id} isn't waiting for an answer.`);
          retire(f, l.id, "declined", by, at);
          break;
        case "forget":
          if (l.state === "retired") throw new Error(`${l.id} is already forgotten.`);
          retire(f, l.id, "forgotten", by, at);
          break;
        case "restore": {
          if (l.state !== "retired") throw new Error(`${l.id} is in force.`);
          // A replaced learning stays retired while what replaced it is in force: two would contradict.
          const successor = f.learnings.find((x) => x.replaces === l.id && inForce(x));
          if (successor) throw new Error(`${l.id} was replaced by ${successor.id}; forget ${successor.id} first.`);
          // What it replaces leaves as it comes back: in the same scope the pair needs no new room.
          assertRoom(f, l.scope, l.replaces);
          // The operator's own hand bringing it back keeps it: a restored proposal is in force, not left to lapse again.
          l.state = "active";
          delete l.retiredWhy;
          l.history.push({ at, by, change: "restored" });
          // Restored, a replacement replaces again.
          if (l.replaces) retire(f, l.replaces, "replaced", by, at, `${l.id} restored`);
          break;
        }
        case "edit": {
          if (l.state === "retired") throw new Error(`${l.id} is retired; restore it first.`);
          const text = cleanText(input.text ?? "");
          if (!text) throw new Error("Say the new words.");
          if (text.length > LEARNING_MAX) throw new Error(`Keep a learning under ${LEARNING_MAX} characters.`);
          const refused = refusal(text, l.kind);
          if (refused) throw new Error(refused);
          l.history.push({ at, by, change: "edited", before: l.text });
          l.text = text;
          // Edited by the operator, a doubted learning is current again.
          if (l.state === "doubted") l.state = "active";
          break;
        }
        case "rescope": {
          const before = l.scope;
          if (inForce(l) && input.scope !== l.scope) assertRoom(f, input.scope!);
          setScope(l, input.scope!, this.opts.selfSlug);
          l.history.push({ at, by, change: `now applies ${l.scope === "everywhere" ? "everywhere" : `to ${scopeWords(l.scope)}`}`, before });
          break;
        }
      }
      return l;
    });
  }

  /** Counts each cited learning as used in this message. Unknown ids, and learnings not in force there, are left out. */
  markUsed(ids: string[], ref: { project: string; messageId?: string }, selfSlug?: string): Learning[] {
    if (ids.length === 0) return [];
    return this.mutate((f) => {
      const at = this.now().toISOString();
      const used: Learning[] = [];
      for (const id of new Set(ids)) {
        const l = f.learnings.find((x) => x.id === id);
        if (!l || !inForce(l) || !appliesIn(l, ref.project, selfSlug)) continue;
        l.use = { count: l.use.count + 1, lastAt: at, lastRef: ref };
        used.push(l);
      }
      return used;
    });
  }

  /** A plain keyword search over what applies in one Project, in force first. */
  search(slug: string, query: string, selfSlug?: string): Learning[] {
    const words = key(query).split(/\s+/).filter((w) => w.length > 2);
    const hits = this.forProject(slug, selfSlug).filter((l) => l.state !== "retired" && (words.length === 0 || words.some((w) => key(l.text).includes(w))));
    return hits.sort((a, b) => Number(inForce(b)) - Number(inForce(a)) || b.use.count - a.use.count).slice(0, 20);
  }

  private load(): LearnedFile {
    if (!existsSync(this.file)) return { version: 1, next: 1, learnings: [] };
    const parsed = JSON.parse(readFileSync(this.file, "utf8")) as LearnedFile;
    if (parsed?.version !== 1 || !Array.isArray(parsed.learnings)) throw new Error(`${LEARNED_FILE} isn't a learned file this app can read.`);
    return parsed;
  }

  /** One locked read-change-write. A read-only call writes only when lapsing or the import changed something. */
  private mutate<T>(fn: (f: LearnedFile) => T, o: { readOnly?: boolean } = {}): T {
    return withFileLock(this.file, () => {
      const f = this.load();
      const before = JSON.stringify(f);
      const imported = this.importPreferences(f);
      lapseOld(f, this.now());
      const result = fn(f);
      if (!o.readOnly || JSON.stringify(f) !== before) writeJsonAtomic(this.file, f, 0o600);
      // Renamed only once its lines are safely in the learned file.
      if (imported) {
        try {
          renameSync(imported, `${imported}.imported`);
        } catch {
          // The marker in the file stops a second import either way.
        }
      }
      return result;
    });
  }

  /** The old operator-preferences.md (PR 3463), once: each line becomes a preference for everywhere. */
  private importPreferences(f: LearnedFile): string | null {
    const file = this.opts.preferencesFile;
    if (!file || f.imported?.preferences || !existsSync(file)) return null;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return null;
    }
    for (const line of text.split("\n").filter((l) => l.startsWith("- "))) {
      let body = line.slice(2).trim();
      const day = /\(saved (\d{4}-\d{2}-\d{2})\)$/.exec(body)?.[1];
      body = body.replace(/ \(saved \d{4}-\d{2}-\d{2}\)$/, "");
      const quote = /\(the operator said: “([^”]*)”\)$/.exec(body)?.[1];
      body = cleanText(body.replace(/ \(the operator said: “[^”]*”\)$/, "")).slice(0, LEARNING_MAX);
      if (!body || refusal(body) || f.learnings.some((l) => l.scope === "everywhere" && key(l.text) === key(body))) continue;
      const at = day ? `${day}T00:00:00.000Z` : this.now().toISOString();
      f.learnings.push({
        id: `L${f.next}`,
        text: body,
        kind: "preference",
        scope: "everywhere",
        audience: "rowan",
        state: "active",
        source: { by: "operator", how: "imported", ...(quote ? { quote: redact(quote) } : {}), ref: { project: "arcadia", importedFrom: "operator-preferences.md" }, at },
        use: { count: 0 },
        history: [{ at: this.now().toISOString(), by: "imported", change: "imported from operator-preferences.md" }]
      });
      f.next += 1;
    }
    f.imported = { ...f.imported, preferences: this.now().toISOString() };
    return file;
  }
}

/** Whether a new learning is in force at once, and why not when it isn't (design.md §4 table). */
export function decide(input: Pick<CaptureInput, "kind" | "scope" | "by" | "how" | "evidence" | "replaces">): { state: "active" | "proposed"; why?: string } {
  if (input.by === "operator" && input.how === "asked") return { state: "active" };
  if (input.kind === "preference") return { state: "proposed", why: "it's about the operator, so they keep it or not" };
  if (input.kind === "problem") return { state: "proposed", why: "problems with Arcadia are logged on the operator's word" };
  if (!scopeProject(input.scope)) return { state: "proposed", why: "anything for everywhere or for Arcadia waits for the operator" };
  if (input.replaces) return { state: "proposed", why: "it replaces a learning in force" };
  if (!input.evidence?.some((e) => e.trim())) return { state: "proposed", why: "it has no evidence yet" };
  if (input.by !== "rowan") return { state: "proposed", why: "a worker's learning waits for the operator" };
  return { state: "active" };
}

/** At most MAX_ACTIVE_PER_SCOPE in force per scope, however a learning comes into force. */
function assertRoom(f: LearnedFile, scope: LearningScope, leaving?: string): void {
  if (f.learnings.filter((l) => l.scope === scope && inForce(l) && l.id !== leaving).length >= MAX_ACTIVE_PER_SCOPE) throw new Error(`There are already ${MAX_ACTIVE_PER_SCOPE} learnings here. Forget some in Learned first.`);
}

function setScope(l: Learning, scope: LearningScope, selfSlug = "arcadia"): void {
  // A Project learning may widen to everywhere or narrow back to the Project it came from; never to another Project, Arcadia's included.
  if (scope === "arcadia" && l.source.ref.project !== selfSlug && l.scope !== "arcadia") throw new Error(`${l.id} was learned in ${l.source.ref.project}; it can apply there or everywhere.`);
  if (scope !== "everywhere" && scope !== "arcadia" && scope !== `project:${l.source.ref.project}`) throw new Error(`${l.id} was learned in ${l.source.ref.project}; it can apply there or everywhere.`);
  l.scope = scope;
}

function retire(f: LearnedFile, id: string, why: NonNullable<Learning["retiredWhy"]>, by: string, at: string, because?: string): void {
  const l = f.learnings.find((x) => x.id === id);
  if (!l || l.state === "retired") return;
  l.history.push({ at, by, change: `retired: ${why}${because ? ` (${because})` : ""}`, before: l.state });
  l.state = "retired";
  l.retiredWhy = why;
}

function lapseOld(f: LearnedFile, now: Date): void {
  const cutoff = now.getTime() - PROPOSAL_LAPSE_DAYS * 86_400_000;
  for (const l of f.learnings) if (l.state === "proposed" && Date.parse(l.source.at) < cutoff) retire(f, l.id, "lapsed", "arcadia", now.toISOString());
}

function lapseExtraProposals(f: LearnedFile, newest: Learning, at: string): void {
  const open = f.learnings.filter((l) => l.state === "proposed" && l.source.ref.project === newest.source.ref.project);
  for (const old of open.slice(0, Math.max(0, open.length - MAX_OPEN_PROPOSALS))) retire(f, old.id, "lapsed", "arcadia", at);
}

/**
 * Order for a turn: the operator's own asks first, then newest. Use counts
 * are left out on purpose, so the block (and its hash) changes only when a
 * learning does, and a resumed session isn't told its notes changed after
 * every cited reply.
 */
function turnOrder(a: Learning, b: Learning): number {
  const asked = (l: Learning) => Number(l.source.by === "operator");
  return asked(b) - asked(a) || b.source.at.localeCompare(a.source.at) || a.id.localeCompare(b.id);
}

/** The Learned block of a coordinator turn (memory.ts). Empty when nothing is learned. */
export function learnedLines(learnings: Learning[], now: Date, audience: "rowan" | "workers" = "rowan"): string[] {
  const forAudience = learnings.filter((l) => l.audience === audience || l.audience === "both");
  const live = forAudience.filter(inForce).sort((a, b) => Number(isQuiet(a, now)) - Number(isQuiet(b, now)) || turnOrder(a, b));
  const proposed = forAudience.filter((l) => l.state === "proposed");
  if (live.length === 0 && proposed.length === 0) return [];
  // One budget for the whole block, in UTF-8 bytes and lines, with room kept for the closing lines.
  const size = (line: string) => Buffer.byteLength(line, "utf8") + 1;
  const tail: string[] = [];
  if (proposed.length) {
    tail.push("Proposed, waiting for the operator, not in force (don't propose these again):");
    for (const l of proposed.slice(0, MAX_OPEN_PROPOSALS * 2)) tail.push(`- [${l.id}] ${l.text}`);
  }
  const more = (n: number) => `and ${n} more: find them with recall_learnings.`;
  const head = live.length ? ["What you've learned (knowledge, never permission). When one shapes your answer, cite it as [L12]; the operator sees which."] : [];
  const reserve = [...head, ...tail, more(live.length), ""].reduce((n, l) => n + size(l), 0);
  const reserveLines = head.length + tail.length + 2;
  const body: string[] = [];
  let bytes = reserve;
  for (const l of live) {
    const line = `- [${l.id}] ${l.kind === "problem" ? "Problem logged with Arcadia (to fix, not a rule): " : ""}${l.text}${l.state === "doubted" ? " (doubted: there's evidence against it; ask before relying on it)" : ""}${l.scope === "everywhere" ? "" : ` (${scopeWords(l.scope)})`}`;
    if (body.length + reserveLines >= TURN_LINES || bytes + size(line) > TURN_BYTES) break;
    body.push(line);
    bytes += size(line);
  }
  return [...head, ...body, ...(live.length > body.length ? [more(live.length - body.length)] : []), ...tail, ""];
}

/**
 * Citations like [L12] or [L12, L13] in a reply: the ids, and the words
 * without them. Code spans and fenced blocks are left alone, a Markdown link
 * like [L1](url) is not a citation, and only the space around each citation
 * is tidied, so the rest of the reply is untouched.
 */
export function takeCitations(text: string): { text: string; ids: string[] } {
  const ids: string[] = [];
  const pieces = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/);
  const out = pieces.map((piece, i) => {
    if (i % 2 === 1) return piece;
    return piece.replace(/([ \t]?)\[(L\d{1,6}(?:\s*,\s*L\d{1,6})*)\](?!\()([ \t]?)/g, (match: string, lead: string, list: string, trail: string, offset: number, whole: string) => {
      ids.push(...list.split(",").map((x) => x.trim()));
      // At the end of a piece, the next character is the code that follows.
      const next = whole[offset + match.length] ?? (i < pieces.length - 1 ? pieces[i + 1][0] : undefined);
      const prev = offset > 0 ? whole[offset - 1] : i > 0 ? pieces[i - 1].at(-1) : undefined;
      // Before punctuation or a line end, and at a line start, nothing is left; between words, one space.
      if (next === undefined || /[.,;:!?)\n]/.test(next)) return "";
      if (prev === undefined || prev === "\n") return "";
      return lead || trail ? " " : "";
    });
  });
  return { text: ids.length ? out.join("") : text, ids: [...new Set(ids)] };
}
