/**
 * The coordinator runtime on the Claude Agent SDK (Claude Code as a library).
 *
 * The SDK is loaded when the first turn starts, not at import, so the app
 * builds and runs without it and the host only needs it when the flag is on:
 *   pnpm --filter arcadia-web add @anthropic-ai/claude-agent-sdk
 * It signs in the way Claude Code on the host does.
 *
 * The coordinator is read-only: Read, Grep and Glob inside the Project's
 * repository, nothing else. No settings files are loaded (so no hooks,
 * permission rules or MCP servers from the repo or the host user). Two guards
 * keep reads inside the repo: Claude Code's blockReadsOutsideWorkingDirectories
 * (no allow rule lifts it), and canReadInside for any use Claude Code asks
 * about, which also refuses absolute or `..` patterns.
 */
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { CoordinatorRuntime, CoordinatorTurnInput, RuntimeEvent } from "./coordinator.ts";

const SDK = "@anthropic-ai/claude-agent-sdk";
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];
/** A backstop: refused even if a future SDK default turned one on. */
const NEVER = ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"];
/** Which input field names a path, per tool. Grep and Glob default to cwd when it is absent. */
const PATH_FIELD: Record<string, string> = { Read: "file_path", Grep: "path", Glob: "path" };

type Permission = { behavior: "allow"; updatedInput: Record<string, unknown> } | { behavior: "deny"; message: string };

/** Allows only the read-only tools, and only on paths inside root (symlinks resolved). */
export function canReadInside(root: string) {
  // Resolve symlinks through the nearest existing ancestor, so a missing file under a link is judged by where the link goes.
  const real = (p: string): string => {
    const abs = resolve(p);
    try {
      return realpathSync(abs);
    } catch {
      const parent = dirname(abs);
      return parent === abs ? abs : join(real(parent), basename(abs));
    }
  };
  const base = real(root);
  return async (toolName: string, input: Record<string, unknown>): Promise<Permission> => {
    const field = PATH_FIELD[toolName];
    if (!field) return { behavior: "deny", message: `The coordinator can only read this Project (${toolName} is not allowed).` };
    for (const key of ["pattern", "glob"]) {
      const pat = toolName === "Grep" && key === "pattern" ? undefined : input[key];
      if (typeof pat === "string" && (isAbsolute(pat) || pat.startsWith("~") || pat.split(/[/\\]/).includes(".."))) {
        return { behavior: "deny", message: "Patterns must stay inside this Project's repository." };
      }
    }
    const raw = input[field];
    if (raw !== undefined && typeof raw !== "string") return { behavior: "deny", message: `${field} must be a path` };
    const target = real(resolve(base, raw ?? "."));
    const rel = relative(base, target);
    if (rel.startsWith("..") || isAbsolute(rel)) return { behavior: "deny", message: "The coordinator can only read inside this Project's repository." };
    return { behavior: "allow", updatedInput: input };
  };
}

/** The few SDK message fields this adapter reads, kept structural so the SDK stays optional. */
interface SdkMessage {
  type: string;
  subtype?: string;
  session_id?: string;
  parent_tool_use_id?: string | null;
  event?: {
    type: string;
    content_block?: { type: string; name?: string };
    delta?: { type: string; text?: string };
  };
  result?: string;
  errors?: string[];
  /** On a result: the turn ended on an API error, and result holds its text. */
  is_error?: boolean;
  /** On an assistant message: why the API call failed (authentication_failed, rate_limit, ...). */
  error?: string;
}

type QueryFn = (params: { prompt: string; options: Record<string, unknown> }) => AsyncIterable<SdkMessage>;

export interface AgentSdkRuntimeOptions {
  /** Model id; omit for the SDK's default. */
  model?: string;
  maxTurns?: number;
  /** For tests: stands in for the SDK's query(). */
  query?: QueryFn;
}

export function createAgentSdkRuntime(opts: AgentSdkRuntimeOptions = {}): CoordinatorRuntime {
  let loaded: Promise<QueryFn> | null = opts.query ? Promise.resolve(opts.query) : null;
  const load = () =>
    (loaded ??= (import(/* @vite-ignore */ SDK) as Promise<{ query: QueryFn }>).then(
      (m) => m.query,
      (error: unknown) => {
        loaded = null;
        throw new Error(`The Claude Agent SDK isn't installed on this host (${SDK}): ${error instanceof Error ? error.message : String(error)}`);
      }
    ));

  return {
    async *turn(input: CoordinatorTurnInput): AsyncGenerator<RuntimeEvent> {
      let query: QueryFn;
      try {
        query = await load();
      } catch (error) {
        yield { kind: "error", message: error instanceof Error ? error.message : String(error) };
        return;
      }
      const abortController = new AbortController();
      const onAbort = () => abortController.abort();
      input.signal.addEventListener("abort", onAbort, { once: true });
      const options: Record<string, unknown> = {
        cwd: input.cwd,
        includePartialMessages: true,
        abortController,
        tools: READ_ONLY_TOOLS,
        disallowedTools: NEVER,
        // Not allowedTools: a listed tool would skip canUseTool for reads Claude Code asks about.
        permissionMode: "default",
        settings: { permissions: { blockReadsOutsideWorkingDirectories: true } },
        canUseTool: canReadInside(input.cwd),
        settingSources: [],
        mcpServers: {},
        strictMcpConfig: true,
        maxTurns: opts.maxTurns ?? 12,
        systemPrompt: { type: "preset", preset: "claude_code", append: coordinatorBrief(input.projectTitle) },
        ...(opts.model ? { model: opts.model } : {}),
        ...(input.resume ? { resume: input.resume } : {})
      };
      const prompt = withContext(input.context, input.text, !!input.resume);

      let text = "";
      let blockHadText = false;
      let apiError: string | undefined;
      try {
        for await (const msg of query({ prompt, options })) {
          if (msg.session_id && msg.type === "system" && msg.subtype === "init") yield { kind: "session", id: msg.session_id };
          if (msg.type === "stream_event" && msg.event && !msg.parent_tool_use_id) {
            const ev = msg.event;
            if (ev.type === "message_start") blockHadText = false;
            if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use" && ev.content_block.name) {
              yield { kind: "tool", name: ev.content_block.name };
            }
            if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
              // Text from a later assistant message starts a new paragraph.
              const piece = !blockHadText && text ? `\n\n${ev.delta.text}` : ev.delta.text;
              blockHadText = true;
              text += piece;
              yield { kind: "delta", text: piece };
            }
          }
          if (msg.type === "assistant" && msg.error && !msg.parent_tool_use_id) apiError = msg.error;
          if (msg.type === "result") {
            if (msg.subtype === "success" && (msg.is_error || apiError)) {
              yield { kind: "error", message: [apiError, msg.result].filter(Boolean).join(": ") || "the turn failed" };
            } else if (msg.subtype === "success") {
              if (!text && msg.result) {
                text = msg.result;
                yield { kind: "delta", text };
              }
            } else {
              yield { kind: "error", message: (msg.errors ?? []).join("; ") || msg.subtype || "the turn failed" };
            }
          }
        }
      } catch (error) {
        if (input.signal.aborted) return;
        yield { kind: "error", message: error instanceof Error ? error.message : String(error) };
        return;
      } finally {
        input.signal.removeEventListener("abort", onAbort);
      }
      yield { kind: "done", text };
    }
  };
}

export function coordinatorBrief(projectTitle: string): string {
  return [
    `You are the coordinator for the Project "${projectTitle}" in Arcadia, talking with its operator in the Project's one conversation.`,
    "The operator reads you on a phone. Answer in a few short, plain sentences; lead with the answer or the decision they need to make.",
    "You can read this Project's repository (Read, Grep, Glob) to answer accurately; start from its CLAUDE.md or AGENTS.md and docs index when you need context. You cannot change files, run commands, approve plans, answer cards or start work.",
    "If the operator asks for a change, say what you would propose and that they can add it as a task or proposal in the app; don't claim you did it."
  ].join("\n");
}

/** The operator's words, after what the coordinator hasn't seen yet. */
export function withContext(context: string[], text: string, resumed: boolean): string {
  if (context.length === 0) return text;
  const heading = resumed ? "Since your last reply, this was added to the conversation:" : "Earlier in this conversation:";
  return `${heading}\n${context.join("\n")}\n\nThe operator now says:\n${text}`;
}
