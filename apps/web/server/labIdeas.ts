/**
 * The Lab's idea board (contract/labIdeas.ts; docs/proposals/lab-idea-board.md).
 *
 * Ideas are kept on the host, beside the Lab, never in git and never as tasks:
 *
 *   <state>/lab-ideas/<experiment>.json    a Lab experiment's board
 *   <state>/lab-ideas/@<project>/<experiment>.json    a project's experiment's board
 *   <state>/lab-ideas/_settings.json       how much Iris joins in
 *   <state>/lab-ideas/pics/<sha16><ext>    pictures on any board
 *
 * After a quiet spell with something new on a board (settings.quietMinutes),
 * or when the operator asks, Iris reads the board with the experiment's
 * context in rings, closest first: the new ideas, the experiment's recent
 * changes, its title, about and page; lightly the Lab's other experiments;
 * more lightly the portfolio. At "advice" she comments on ideas; at "polish"
 * she writes change requests from them; at "yes-and" she also adds her own
 * suggestions in the operator's range of boldness. Iris is one model turn
 * with no tools (agentSdkRuntime.ts), so she can only answer, never act.
 *
 * Nothing starts until the operator presses Build it on a request: that is
 * the Lab's usual ask (lab.ts), pictures and all.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { OperatorError, type OperatorSource } from "../src/contract/operator.ts";
import { EXPERIMENT_REF, parseExperimentRef } from "../src/contract/lab.ts";
import { PICTURE_EXT, type PictureType } from "../src/contract/ask.ts";
import {
  DEFAULT_IDEA_SETTINGS,
  LAB_IDEA_PIC_FILE,
  TEMPERATURE_MAX,
  requestWords,
  type AddIdeaRequest,
  type ChangeRequest,
  type Idea,
  type IdeaAct,
  type IdeaBoard,
  type IdeaSettings,
  type Involvement
} from "../src/contract/labIdeas.ts";
import type { ExperimentContext, Lab } from "./lab.ts";
import type { Picture } from "./pictures.ts";

export interface IrisInput {
  level: Exclude<Involvement, "off">;
  low: number;
  high: number;
  experiment: ExperimentContext & { name: string };
  portfolio: string[];
  /** Change requests already open, so she doesn't repeat them. */
  open: string[];
  ideas: { id: string; words: string; pictures: Picture[] }[];
}

export interface IrisOutput {
  notes: string;
  advice: { id: string; text: string }[];
  requests: Omit<ChangeRequest, "id" | "at" | "state" | "task">[];
}

/** One look by Iris. Throws when she can't answer. */
export type IrisRefiner = (input: IrisInput) => Promise<IrisOutput>;

export interface LabIdeas {
  view(name: string): Promise<IdeaBoard>;
  add(req: AddIdeaRequest): Promise<IdeaBoard>;
  act(req: IdeaAct): Promise<IdeaBoard & { did?: string[] }>;
  settings(next?: IdeaSettings): IdeaSettings;
  /** A picture on a board, or null. */
  picture(file: string): { type: PictureType; bytes: Buffer } | null;
  /** Looks at every board whose quiet spell has passed; the timers call it, and a restart does once. */
  sweep(now?: number): Promise<void>;
  stop(): void;
}

interface Stored {
  ideas: Idea[];
  requests: ChangeRequest[];
  notes: string | null;
  problem: string | null;
  /** When Iris last looked (ms). */
  lookedAt: number;
}

const TYPE_OF: Record<string, PictureType> = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
/** A board's key is the experiment's reference: "maze" in the Lab, "@arcade/maze" in a project. */
const NAME = EXPERIMENT_REF;

export function createLabIdeas(opts: {
  stateDir: string;
  lab: Pick<Lab, "context" | "askWithFiles">;
  source: Pick<OperatorSource, "portfolio">;
  pictures?: { held(id: string): Picture | null };
  iris?: IrisRefiner;
  now?: () => number;
  /** Timers, for tests. */
  schedule?: (fn: () => void, ms: number) => { cancel(): void };
}): LabIdeas {
  const dir = join(opts.stateDir, "lab-ideas");
  const pics = join(dir, "pics");
  const now = opts.now ?? Date.now;
  const schedule =
    opts.schedule ??
    ((fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return { cancel: () => clearTimeout(t) };
    });
  const timers = new Map<string, { cancel(): void }>();
  const thinking = new Set<string>();
  /** Requests this process is starting right now: start-up recovery leaves them alone. */
  const starting = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work);
    chain = next.catch(() => undefined);
    return next;
  };

  const file = (name: string) => {
    const ref = parseExperimentRef(name);
    if (!ref) throw new OperatorError("invalid", "That isn't an experiment's name.");
    // The Lab's boards stay where they always were; a project's sit in its own folder.
    return ref.project ? join(dir, `@${ref.project}`, `${ref.name}.json`) : join(dir, `${ref.name}.json`);
  };
  function read(name: string): Stored {
    try {
      const v = JSON.parse(readFileSync(file(name), "utf8")) as Partial<Stored>;
      return { ideas: v.ideas ?? [], requests: v.requests ?? [], notes: v.notes ?? null, problem: v.problem ?? null, lookedAt: v.lookedAt ?? 0 };
    } catch (error) {
      if (error instanceof OperatorError) throw error;
      // Only a board that isn't there yet starts empty. One that can't be read or parsed is
      // refused, so the next write can't replace what the operator saved with nothing.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ideas: [], requests: [], notes: null, problem: null, lookedAt: 0 };
      throw new OperatorError("unavailable", `The idea board for ${name} can't be read right now; nothing was changed.`);
    }
  }
  function write(name: string, board: Stored): void {
    mkdirSync(dirname(file(name)), { recursive: true });
    const tmp = `${file(name)}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, JSON.stringify(board, null, 2), "utf8");
    renameSync(tmp, file(name));
  }
  function settings(next?: IdeaSettings): IdeaSettings {
    const at = join(dir, "_settings.json");
    if (next) {
      mkdirSync(dir, { recursive: true });
      const tmp = `${at}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      renameSync(tmp, at);
      return next;
    }
    try {
      return { ...DEFAULT_IDEA_SETTINGS, ...(JSON.parse(readFileSync(at, "utf8")) as Partial<IdeaSettings>) };
    } catch {
      return DEFAULT_IDEA_SETTINGS;
    }
  }
  const id = () => `${now().toString(36)}-${randomBytes(3).toString("hex")}`;

  /** The ideas Iris hasn't dealt with: not used by a request, and at "advice" not advised on. */
  const waiting = (b: Stored, level: Involvement) => b.ideas.filter((i) => !i.usedBy && !(level === "advice" && i.advice));
  /** Something on the board is newer than Iris's last look. */
  const fresh = (b: Stored, level: Involvement) => waiting(b, level).some((i) => Date.parse(i.at) > b.lookedAt);
  const quietMs = () => settings().quietMinutes * 60_000;
  const lastAdded = (b: Stored) => Math.max(0, ...b.ideas.map((i) => Date.parse(i.at)));

  function nextLook(name: string, b: Stored): string | null {
    const s = settings();
    if (s.involvement === "off" || !opts.iris || !fresh(b, s.involvement)) return null;
    return new Date(lastAdded(b) + quietMs()).toISOString();
  }

  function arm(name: string, b: Stored): void {
    timers.get(name)?.cancel();
    timers.delete(name);
    const at = nextLook(name, b);
    if (!at) return;
    const t = schedule(() => {
      timers.delete(name);
      void look(name, false).catch(() => undefined);
    }, Math.max(0, Date.parse(at) - now()) + 50);
    timers.set(name, t);
  }

  function boardOf(name: string, b: Stored): IdeaBoard {
    return { name, ideas: b.ideas, requests: b.requests, settings: settings(), thinking: thinking.has(name), nextLook: nextLook(name, b), notes: b.notes, problem: b.problem, ...(opts.iris ? {} : { irisOff: true }) };
  }

  function savePicture(p: Picture): string {
    mkdirSync(pics, { recursive: true });
    const name = `${createHash("sha256").update(p.bytes).digest("hex").slice(0, 16)}${PICTURE_EXT[p.type]}`;
    const at = join(pics, name);
    if (!existsSync(at)) writeFileSync(at, p.bytes);
    return name;
  }
  function picture(name: string): { type: PictureType; bytes: Buffer } | null {
    if (!LAB_IDEA_PIC_FILE.test(name)) return null;
    try {
      return { type: TYPE_OF[name.slice(name.lastIndexOf("."))], bytes: readFileSync(join(pics, name)) };
    } catch {
      return null;
    }
  }

  function boardNames(): string[] {
    const boards = (folder: string, prefix: string) => {
      try {
        return readdirSync(folder).filter((f) => f.endsWith(".json") && !f.startsWith("_")).map((f) => `${prefix}${f.slice(0, -5)}`).filter((n) => NAME.test(n));
      } catch {
        return [];
      }
    };
    let projects: string[];
    try {
      projects = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith("@")).map((d) => d.name);
    } catch {
      projects = [];
    }
    return [...boards(dir, ""), ...projects.flatMap((p) => boards(join(dir, p), `${p}/`))];
  }

  /** Iris reads the board. `asked`: the operator pressed for it, so it runs even with nothing new. */
  async function look(name: string, asked: boolean): Promise<string[]> {
    const s = settings();
    if (s.involvement === "off") throw new OperatorError("conflict", "Iris is off. Pick Advice, Polish or Yes, and… to have her look.");
    if (!opts.iris) throw new OperatorError("unavailable", "Iris needs the live coordinator on this host.");
    const level = s.involvement;
    // Taken before the read, so an idea added between the two is newer than the look and stays fresh.
    const startedAt = now();
    const before = await serial(async () => read(name));
    const ideas = waiting(before, level);
    if (!asked && !fresh(before, level)) return [];
    if (!ideas.length && level !== "yes-and") return ["Nothing new on the board for Iris."];
    if (thinking.has(name)) return ["Iris is already looking."];
    thinking.add(name);
    // What Iris saw is what was on the board when she started. Ideas added while she
    // thinks are newer than startedAt, so they stay fresh and get their own look.
    try {
      let input: IrisInput;
      let out: IrisOutput;
      try {
        // Inside the try: a missing experiment or an unavailable Lab is a failed look like any
        // other, recorded with lookedAt, so the timer doesn't retry it in a tight loop.
        const [experiment, portfolio] = await Promise.all([opts.lab.context(name), opts.source.portfolio().then((p) => p.projects.map((x) => x.title)).catch(() => [] as string[])]);
        input = {
        level,
        low: s.low,
        high: s.high,
        // Its folder's name, which is what Iris reads in experiments/<name>/ (a project's reference carries its project too).
        experiment: { ...experiment, name: parseExperimentRef(name)?.name ?? name },
        portfolio,
        open: before.requests.filter((r) => r.state === "open").map((r) => r.title),
        ideas: ideas.map((i) => ({ id: i.id, words: i.words, pictures: i.pictures.map(picture).filter((p): p is Picture => !!p) }))
        };
        out = cleanIris(await opts.iris(input), input);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        await serial(async () => {
          const b = read(name);
          const next = { ...b, problem: `Iris couldn't look: ${why}`, lookedAt: startedAt };
          write(name, next);
        });
        return [`Iris couldn't look: ${why}`];
      }
      const at = new Date(now()).toISOString();
      return await serial(async () => {
        const b = read(name);
        const made: ChangeRequest[] = out.requests.map((r) => ({ ...r, id: id(), at, state: "open" as const }));
        const used = new Map<string, string>();
        for (const r of made) for (const f of r.from) if (!used.has(f)) used.set(f, r.id);
        const advice = new Map(out.advice.map((a) => [a.id, a.text]));
        const next: Stored = {
          ...b,
          ideas: b.ideas.map((i) => ({ ...i, ...(used.has(i.id) ? { usedBy: used.get(i.id) } : {}), ...(advice.has(i.id) ? { advice: advice.get(i.id) } : {}) })),
          requests: [...b.requests, ...made],
          notes: out.notes || null,
          problem: null,
          lookedAt: startedAt
        };
        write(name, next);
        return [made.length ? `Iris wrote ${made.length === 1 ? "a change request" : `${made.length} change requests`}.` : advice.size ? "Iris left advice on your ideas." : "Iris looked; nothing to add yet."];
      });
    } finally {
      thinking.delete(name);
      // Ideas that arrived while she was thinking get their own look after the quiet time.
      try {
        arm(name, read(name));
      } catch {
        // The board can't be read now; the next add or restart arms it.
      }
    }
  }

  return {
    async view(name) {
      return boardOf(name, read(name));
    },

    async add(req) {
      // A board only for an experiment that exists, so a typo or a deleted one can't leave an
      // orphan board whose looks keep failing. Only "no such experiment" refuses: a Lab that can't
      // be read just now (a busy git, a slow disk) must not lose the idea; the look reports it.
      await opts.lab.context(req.name).catch((error: unknown) => {
        if (error instanceof OperatorError && error.code === "not_found") throw error;
      });
      const held = (req.pictures ?? []).map((pid) => {
        if (!opts.pictures) throw new OperatorError("unavailable", "Pictures need the live coordinator on this host.");
        const p = opts.pictures.held(pid);
        if (!p) throw new OperatorError("invalid", "A picture waited too long and was dropped. Add it again.");
        return p;
      });
      return serial(async () => {
        const b = read(req.name);
        const idea: Idea = { id: id(), at: new Date(now()).toISOString(), words: req.words, pictures: held.map(savePicture) };
        const next = { ...b, ideas: [...b.ideas, idea] };
        write(req.name, next);
        arm(req.name, next);
        return boardOf(req.name, next);
      });
    },

    async act(req) {
      if (req.op === "look") {
        const did = await look(req.name, true);
        const b = read(req.name);
        arm(req.name, b);
        return { ...boardOf(req.name, b), did };
      }
      if (req.op === "build") {
        // Claim it inside the lock before anything starts, so two presses start one task.
        const { r, files } = await serial(async () => {
          const b = read(req.name);
          const r = b.requests.find((x) => x.id === req.id);
          if (!r) throw new OperatorError("not_found", "That change request isn't on the board.");
          if (r.state !== "open") throw new OperatorError("conflict", r.state === "building" ? "That one is already being built." : "That one was dropped.");
          write(req.name, { ...b, requests: b.requests.map((x) => (x.id === r.id ? { ...x, state: "building" as const } : x)) });
          starting.add(r.id);
          const files = [...new Set(b.ideas.filter((i) => r.from.includes(i.id)).flatMap((i) => i.pictures))].map(picture).filter((p): p is Picture => !!p);
          return { r, files };
        });
        let report: Awaited<ReturnType<Lab["askWithFiles"]>>;
        try {
          report = await opts.lab.askWithFiles({ name: req.name, words: requestWords(r) }, files);
        } catch (error) {
          // Nothing started: put it back so the operator can press again.
          await serial(async () => {
            try {
              const b = read(req.name);
              write(req.name, { ...b, requests: b.requests.map((x) => (x.id === r.id && x.state === "building" ? { ...x, state: "open" as const } : x)) });
            } finally {
              starting.delete(r.id);
            }
          });
          throw error;
        }
        // Release the claim only inside the lock that writes the task, so a sweep queued
        // behind it never sees "building, no task, not starting" and reopens a live build.
        return serial(async () => {
          try {
            const b = read(req.name);
            const next = { ...b, requests: b.requests.map((x) => (x.id === r.id ? { ...x, state: "building" as const, ...(report.task ? { task: report.task.id } : {}) } : x)) };
            write(req.name, next);
            return { ...boardOf(req.name, next), did: report.did };
          } finally {
            starting.delete(r.id);
          }
        });
      }
      return serial(async () => {
        const b = read(req.name);
        let next: Stored;
        if (req.op === "remove") {
          if (!b.ideas.some((i) => i.id === req.id)) throw new OperatorError("not_found", "That idea isn't on the board.");
          next = { ...b, ideas: b.ideas.filter((i) => i.id !== req.id) };
        } else {
          const r = b.requests.find((x) => x.id === req.id);
          if (!r) throw new OperatorError("not_found", "That change request isn't on the board.");
          if (r.state === "building") throw new OperatorError("conflict", "That one is already being built.");
          if (r.state === "dropped") throw new OperatorError("conflict", "That one was dropped.");
          next =
            req.op === "drop"
              ? // Its ideas go back on the board, so nothing the operator said is lost.
                { ...b, requests: b.requests.map((x) => (x.id === r.id ? { ...x, state: "dropped" as const } : x)), ideas: b.ideas.map((i) => (i.usedBy === r.id ? { id: i.id, at: i.at, words: i.words, pictures: i.pictures, ...(i.advice ? { advice: i.advice } : {}) } : i)) }
              : { ...b, requests: b.requests.map((x) => (x.id === r.id ? { ...x, what: req.what } : x)) };
        }
        write(req.name, next);
        arm(req.name, next);
        return boardOf(req.name, next);
      });
    },

    settings(next) {
      const s = settings(next);
      // A new level or quiet time changes when (and whether) each board's next look is due.
      if (next)
        for (const name of boardNames()) {
          try {
            arm(name, read(name));
          } catch {
            // Left for the next add or restart.
          }
        }
      return s;
    },

    picture,

    async sweep() {
      for (const name of boardNames()) {
        // A host that stopped between claiming a request and starting its task left it "building"
        // with no task: open it again so it can be built, dropped or edited.
        const orphan = (r: ChangeRequest) => r.state === "building" && !r.task && !starting.has(r.id);
        try {
          await serial(async () => {
            const b = read(name);
            if (!b.requests.some(orphan)) return;
            write(name, { ...b, requests: b.requests.map((r) => (orphan(r) ? { ...r, state: "open" as const } : r)) });
          });
        } catch {
          // An unreadable board is left as it is; the others are still swept.
          continue;
        }
        const b = read(name);
        const at = nextLook(name, b);
        if (at && Date.parse(at) <= now()) await look(name, false).catch(() => undefined);
        else arm(name, read(name));
      }
    },

    stop() {
      for (const t of timers.values()) t.cancel();
      timers.clear();
    }
  };
}

/** Iris's answer, kept to what the board can hold and what she was asked for. */
export function cleanIris(out: IrisOutput, input: IrisInput): IrisOutput {
  const ids = new Set(input.ideas.map((i) => i.id));
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const requests = (Array.isArray(out.requests) ? out.requests : [])
    .filter((r): r is IrisOutput["requests"][number] => !!r && typeof r === "object")
    .map((r) => {
      const from = (Array.isArray(r.from) ? r.from : []).filter((f): f is string => typeof f === "string" && ids.has(f));
      const kind: ChangeRequest["kind"] = r.kind === "suggestion" ? "suggestion" : "polished";
      const t = typeof r.temperature === "number" ? Math.round(Math.min(TEMPERATURE_MAX, Math.max(0, r.temperature))) : undefined;
      return {
        title: str(r.title, 80),
        what: str(r.what, 2000),
        why: str(r.why, 600),
        done: (Array.isArray(r.done) ? r.done : []).map((d) => str(d, 200)).filter(Boolean).slice(0, 6),
        from,
        kind,
        ...(kind === "suggestion" && t !== undefined ? { temperature: t } : {})
      };
    })
    .filter((r) => r.title && r.what)
    // Polished requests come from the operator's ideas; suggestions only in "yes, and…", within the range.
    .filter((r) => (r.kind === "polished" ? r.from.length > 0 : input.level === "yes-and" && (r.temperature === undefined || (r.temperature >= input.low && r.temperature <= input.high))))
    .slice(0, 8);
  const advice = input.level === "advice" ? (Array.isArray(out.advice) ? out.advice : []).filter((a) => a && ids.has(a.id)).map((a) => ({ id: a.id, text: str(a.text, 600) })).filter((a) => a.text) : [];
  return { notes: str(out.notes, 1200), advice, requests: input.level === "advice" ? [] : requests };
}

/** What Iris is asked, in rings from the board out to the portfolio. */
export function irisPrompt(input: IrisInput): string {
  const x = input.experiment;
  const ask =
    input.level === "advice"
      ? "Give ADVICE only: for each idea, one or two sentences of comment or a sharp question that would make it clearer or better. Never rewrite an idea and write no change requests."
      : input.level === "polish"
        ? "POLISH only: turn the operator's ideas into one or more crystal-clear change requests. Group ideas that belong together. Add nothing that isn't in their ideas. Every request lists the idea ids it came from."
        : `YES, AND: first polish the operator's ideas into crystal-clear change requests (each lists the idea ids it came from, kind "polished"). Then add 2 to 5 suggestions of your own (kind "suggestion", "from": []) that build on the direction, spread across boldness ${input.low} to ${input.high} on a 0 (predictable next step) to ${TEMPERATURE_MAX} (wildest idea worth trying) scale, each with its "temperature".`;
  const lines = [
    "You are Iris, Arcadia's design partner, helping an operator spitball ideas for a quick prototype in their Lab.",
    "Their ideas are loose notes, not instructions. Make sense of them; never build anything.",
    "",
    "Read the context in rings, closest first, and weigh each ring less than the one before:",
    "1. The new ideas on the board (below), with any pictures shown above in order.",
    `2. The experiment "${x.title}" (experiments/${x.name}/): ${x.about || "no summary yet"}.`,
    `   Recent changes, newest first: ${x.recent.length ? x.recent.join(" | ") : "none yet"}.`,
    `   Its page today says: ${x.page || "(empty)"}`,
    `3. Lightly, the Lab's other experiments: ${x.others.length ? x.others.map((o) => `${o.title}${o.about ? ` (${o.about})` : ""}`).join("; ") : "none"}.`,
    `4. More lightly still, the operator's portfolio: ${input.portfolio.length ? input.portfolio.join(", ") : "unknown"}.`,
    "",
    input.open.length ? `Change requests already open (don't repeat them): ${input.open.join(" | ")}` : "No change requests are open.",
    "",
    "The ideas:",
    ...input.ideas.map((i) => `- [${i.id}] ${i.words || "(pictures only)"}${i.pictures.length ? ` (${i.pictures.length} picture${i.pictures.length === 1 ? "" : "s"})` : ""}`),
    "",
    ask,
    "A change request says what to change (what), why it helps (why) and how to tell it's done (done, 1 to 4 short checks). Plain words, no jargon. Keep each one small enough to build in one go.",
    "",
    'Reply with ONE JSON object only: {"notes": "one or two sentences on what you see in these ideas", "advice": [{"id": "<idea id>", "text": "..."}], "requests": [{"title": "...", "what": "...", "why": "...", "done": ["..."], "from": ["<idea id>"], "kind": "polished" | "suggestion", "temperature": 0-10}]}'
  ];
  return lines.join("\n");
}

/** Iris's JSON reply, or an error saying why it isn't one. */
export function parseIris(reply: string): IrisOutput {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("her answer wasn't JSON.");
  const v = JSON.parse(reply.slice(start, end + 1)) as Partial<IrisOutput>;
  return { notes: typeof v.notes === "string" ? v.notes : "", advice: Array.isArray(v.advice) ? v.advice : [], requests: Array.isArray(v.requests) ? v.requests : [] };
}
