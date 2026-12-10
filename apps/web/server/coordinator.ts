/**
 * Live conversation with a Project's coordinator (the Signal-to-Relay role),
 * streamed to the project room. Off unless the host passes a runtime, and the
 * host passes one only when ARCADIA_COORDINATOR_CHAT is set (see host.ts).
 *
 * The coordinator here can read the Project's repository and talk. It has no
 * write, shell or network tools, and nothing it says changes a record: plans,
 * tasks and cards still change only through the operator's own verbs.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OperatorError, type ConversationMessage, type OperatorSource, type PersonaId } from "../src/contract/operator.ts";
import type { CoordinatorEvent, CoordinatorStatus } from "../src/contract/coordinator.ts";

/** One turn of the coordinator, as the chat needs it. The Agent SDK adapter is one implementation. */
export interface CoordinatorRuntime {
  turn(input: CoordinatorTurnInput): AsyncIterable<RuntimeEvent>;
}

export interface CoordinatorTurnInput {
  slug: string;
  projectTitle: string;
  /** Where the coordinator may read. */
  cwd: string;
  text: string;
  /** Recent conversation, oldest first, for a fresh session. */
  history: ConversationMessage[];
  /** The runtime's own session id from an earlier turn, to resume. */
  resume?: string;
  signal: AbortSignal;
}

export type RuntimeEvent =
  | { kind: "session"; id: string }
  | { kind: "delta"; text: string }
  | { kind: "tool"; name: string }
  | { kind: "done"; text: string }
  | { kind: "error"; message: string };

/** Where both sides of the conversation are kept; the loop's ConversationStore fits. */
export interface ConversationLog {
  append(message: ConversationMessage): void | Promise<void>;
}

export interface CoordinatorChatOptions {
  source: OperatorSource;
  log: ConversationLog;
  runtime: CoordinatorRuntime;
  /** Where runtime session ids are kept, one small JSON file. Omit to keep them in memory. */
  stateDir?: string;
  /** Who speaks for the coordinator in the room. */
  persona?: PersonaId;
  /** How many earlier messages a fresh session sees. */
  historyLimit?: number;
  now?: () => Date;
}

export interface CoordinatorChat {
  status(): CoordinatorStatus;
  /** Streams one turn as server-sent events. */
  stream(slug: string, text: string, req: IncomingMessage, res: ServerResponse): Promise<void>;
}

export function createCoordinatorChat(opts: CoordinatorChatOptions): CoordinatorChat {
  const persona = opts.persona ?? "rowan";
  const now = opts.now ?? (() => new Date());
  const sessions = new SessionMap(opts.stateDir);
  const busy = new Set<string>();
  let seq = 0;
  const id = () => `msg-${now().getTime().toString(36)}-c${(seq += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  return {
    status: () => ({ live: true, persona }),

    async stream(slug, text, req, res) {
      // Validate before the stream opens, so a bad request is a plain JSON error.
      const project = await opts.source.project(slug);
      if (busy.has(slug)) throw new OperatorError("conflict", "The coordinator is still answering. Wait for that reply first.");
      busy.add(slug);
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableFinished) abort.abort();
      };
      res.on("close", onClose);
      try {
        const history = (await opts.source.conversation(slug, { limit: opts.historyLimit ?? 30 })).filter((m) => m.parts.some((p) => p.kind === "text"));
        const said: ConversationMessage = { id: id(), project: slug, at: now().toISOString(), from: { kind: "operator" }, parts: [{ kind: "text", text }] };
        await opts.log.append(said);

        res.statusCode = 200;
        res.setHeader("content-type", "text/event-stream; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.setHeader("x-accel-buffering", "no");
        res.flushHeaders?.();
        emit(res, { kind: "said", message: said });

        let final = "";
        let failed: string | null = null;
        const resume = sessions.get(slug);
        for await (const ev of opts.runtime.turn({ slug, projectTitle: project.title, cwd: project.repoPath, text, history, resume, signal: abort.signal })) {
          if (abort.signal.aborted) break;
          if (ev.kind === "session") sessions.set(slug, ev.id);
          else if (ev.kind === "delta") {
            final += ev.text;
            emit(res, { kind: "delta", text: ev.text });
          } else if (ev.kind === "tool") emit(res, { kind: "tool", name: ev.name });
          else if (ev.kind === "done") final = ev.text || final;
          else if (ev.kind === "error") failed = ev.message;
        }
        if (abort.signal.aborted && !final.trim()) return;
        if (failed && resume) sessions.delete(slug); // a lost session starts fresh next time

        const reply: ConversationMessage = {
          id: id(),
          project: slug,
          at: now().toISOString(),
          from: final.trim() ? { kind: "persona", persona } : { kind: "system" },
          parts: [{ kind: "text", text: final.trim() || `The coordinator couldn't answer: ${failed ?? "no reply"}. Try again.` }]
        };
        await opts.log.append(reply);
        if (!res.writableEnded) {
          emit(res, failed && !final.trim() ? { kind: "error", message: failed, reply } : { kind: "reply", message: reply });
          res.end();
        }
      } finally {
        busy.delete(slug);
        res.off("close", onClose);
      }
    }
  };
}

function emit(res: ServerResponse, ev: CoordinatorEvent): void {
  if (res.writableEnded) return;
  const { kind, ...data } = ev;
  res.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Project slug to the runtime's session id, so a conversation resumes across turns and restarts. */
class SessionMap {
  private readonly map = new Map<string, string>();
  private readonly file: string | null;

  constructor(dir?: string) {
    this.file = dir ? join(dir, "coordinator-sessions.json") : null;
    if (this.file && existsSync(this.file)) {
      try {
        for (const [k, v] of Object.entries(JSON.parse(readFileSync(this.file, "utf8")) as Record<string, unknown>)) {
          if (typeof v === "string") this.map.set(k, v);
        }
      } catch {
        // A damaged file only costs resumption; conversations start fresh.
      }
    }
  }

  get(slug: string): string | undefined {
    return this.map.get(slug);
  }
  set(slug: string, id: string): void {
    if (this.map.get(slug) === id) return;
    this.map.set(slug, id);
    this.save();
  }
  delete(slug: string): void {
    if (this.map.delete(slug)) this.save();
  }
  private save(): void {
    if (!this.file) return;
    const dir = join(this.file, "..");
    mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.map), null, 2));
    renameSync(tmp, this.file);
  }
}

/** A runtime with no model behind it: streams a canned reply. For dev and tests. */
export function createEchoRuntime(opts: { delayMs?: number } = {}): CoordinatorRuntime {
  const delay = opts.delayMs ?? 25;
  return {
    async *turn(input) {
      yield { kind: "session", id: `echo-${input.slug}` };
      yield { kind: "tool", name: "Read" };
      const reply = `Echo coordinator for ${input.projectTitle}. You said: "${input.text}". No model is connected in this mode, so nothing was read or changed.`;
      let sent = "";
      for (const word of reply.split(/(?<= )/)) {
        if (input.signal.aborted) return;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        sent += word;
        yield { kind: "delta", text: word };
      }
      yield { kind: "done", text: sent };
    }
  };
}
