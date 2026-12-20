/**
 * A messaging front door to Rowan (after Hermes Agent's gateway,
 * github.com/NousResearch/hermes-agent): the operator writes, or sends a voice
 * memo, to a private Telegram bot, and Rowan answers there. Each message is an
 * ordinary turn of the Project's conversation, so it shows in the Operator app
 * too and every verb keeps its gates.
 *
 * Off unless ARCADIA_TELEGRAM=1, a bot token (ARCADIA_TELEGRAM_TOKEN, in the
 * environment or ~/.config/arcadia/secrets.env, never in Arcadia's JSON) and
 * the one chat allowed to use it (ARCADIA_TELEGRAM_CHAT). Messages from any
 * other chat are dropped and only logged on the host, with the chat id, so the
 * operator can find their own. Long polling: the host opens no port.
 *
 * Voice memos are said back and wait for the operator's yes before Rowan
 * sees them. They are transcribed on the host by the command in
 * ARCADIA_TRANSCRIBE_CMD (for example whisper.cpp's whisper-cli), so audio
 * never leaves the Mac. "{wav}" in the command is a 16 kHz mono WAV made with
 * ffmpeg; "{audio}" is the file as it arrived.
 *
 * In the chat: plain words go to the current Project's Rowan. "/projects"
 * lists Projects, "/use <slug>" switches, "/where" says which is current.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { pushSecrets } from "../../../src/loop/push.ts";
import type { OperatorSource } from "../src/contract/operator.ts";
import type { CoordinatorChat } from "./coordinator.ts";
import { coordinatorName } from "../../../src/loop/personas.ts";

const run = promisify(execFile);

/** One message from the chat app, already reduced to what Arcadia uses. */
export interface Inbound {
  /** The app's update id: processed in order, each once. */
  updateId: number;
  chatId: string;
  /** A one-to-one chat with the bot. Group chats are never answered: anyone in them could speak as the operator. */
  private: boolean;
  text: string | null;
  /** A voice memo or audio file to transcribe, by the app's file id. */
  audio: { fileId: string; ext: string } | null;
}

/** The seam a chat app plugs into: Telegram now, Signal (signal-cli) later. */
export interface ChatAdapter {
  readonly name: string;
  /** New messages after `offset`, waiting up to the adapter's long-poll time. */
  poll(offset: number, signal: AbortSignal): Promise<Inbound[]>;
  send(chatId: string, text: string): Promise<void>;
  download(fileId: string): Promise<Buffer>;
}

type Fetch = typeof fetch;
const TELEGRAM_MAX = 4096;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

const TOO_LONG = "The voice memo is too long to transcribe here.";

/** Reads a download, stopping as soon as it passes max bytes, whether or not Telegram said how big it was. */
async function readCapped(res: Response, max: number): Promise<Buffer> {
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new Error(TOO_LONG);
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(TOO_LONG);
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

export function telegramAdapter(token: string, fetchImpl: Fetch = fetch, pollSeconds = 30, retryMs = 3000): ChatAdapter {
  const api = `https://api.telegram.org/bot${token}`;
  const call = async <T>(method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const res = await fetchImpl(`${api}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    // The token is part of the URL: never echo the request, only Telegram's own words.
    if (!json?.ok) throw new Error(`Telegram ${method} failed: ${json?.description ?? `HTTP ${res.status}`}`);
    return json.result as T;
  };
  return {
    name: "telegram",
    async poll(offset, signal) {
      // Telegram holds the poll for pollSeconds; a socket stalled past that (plus slack) is dropped so the next poll can start.
      const deadline = AbortSignal.timeout((pollSeconds + 15) * 1000);
      const updates = await call<TelegramUpdate[]>("getUpdates", { offset, timeout: pollSeconds, allowed_updates: ["message"] }, signal ? AbortSignal.any([signal, deadline]) : deadline);
      return updates.map(fromTelegram);
    },
    async send(chatId, text) {
      // Each piece is tried twice on its own, so a failure partway never resends the pieces already delivered.
      for (const chunk of chunks(text, TELEGRAM_MAX)) {
        const body = { chat_id: chatId, text: chunk, link_preview_options: { is_disabled: true } };
        await call("sendMessage", body).catch(() => new Promise((resolve) => setTimeout(resolve, retryMs)).then(() => call("sendMessage", body)));
      }
    },
    async download(fileId) {
      const file = await call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
      if (!file.file_path) throw new Error("Telegram gave no file path for the voice memo.");
      if ((file.file_size ?? 0) > MAX_AUDIO_BYTES) throw new Error(TOO_LONG);
      const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      if (!res.ok) throw new Error(`Downloading the voice memo failed: HTTP ${res.status}`);
      return readCapped(res, MAX_AUDIO_BYTES);
    }
  };
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    chat?: { id?: number; type?: string };
    text?: string;
    caption?: string;
    voice?: { file_id: string };
    audio?: { file_id: string; mime_type?: string };
  };
}

function fromTelegram(update: TelegramUpdate): Inbound {
  const message = update.message;
  const audio = message?.voice ? { fileId: message.voice.file_id, ext: "ogg" } : message?.audio ? { fileId: message.audio.file_id, ext: extFor(message.audio.mime_type) } : null;
  return { updateId: update.update_id, chatId: String(message?.chat?.id ?? ""), private: message?.chat?.type === "private", text: message?.text ?? message?.caption ?? null, audio };
}

const extFor = (mime: string | undefined) => (mime?.includes("mpeg") ? "mp3" : mime?.includes("mp4") || mime?.includes("m4a") ? "m4a" : mime?.includes("wav") ? "wav" : "ogg");

/** Splits text into pieces of at most `max` characters, at a line break where it can. */
export function chunks(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = rest.lastIndexOf("\n", max);
    let at = cut > max / 2 ? cut : max;
    // Never split an emoji's surrogate pair across two messages.
    const code = rest.charCodeAt(at - 1);
    if (at === max && max > 1 && code >= 0xd800 && code <= 0xdbff) at -= 1;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n/, "");
  }
  if (rest) out.push(rest);
  return out;
}

/** Turns an audio file into words, on the host; null when transcription isn't set up. */
export type Transcriber = (audio: Buffer, ext: string) => Promise<string>;

/** Splits a command line into words like a shell would for quotes only: no variables, globs or escapes. */
export function splitCommand(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/**
 * The host's transcriber from ARCADIA_TRANSCRIBE_CMD, split into words (no
 * shell; "double" or 'single' quotes keep a path with spaces in one word). "{wav}" gets a 16 kHz mono WAV converted with ffmpeg first;
 * "{audio}" gets the file as it came. Its standard output is the transcript.
 */
export function commandTranscriber(command: string, runImpl: typeof run = run): Transcriber {
  const argv = splitCommand(command);
  if (argv.length === 0 || !argv[0]) throw new Error("ARCADIA_TRANSCRIBE_CMD is empty.");
  if (!argv.some((arg) => arg.includes("{wav}") || arg.includes("{audio}"))) throw new Error("ARCADIA_TRANSCRIBE_CMD must name the file as {wav} or {audio}.");
  return async (audio, ext) => {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-voice-"));
    try {
      const input = join(dir, `memo.${ext.replace(/[^a-z0-9]/g, "") || "ogg"}`);
      writeFileSync(input, audio, { mode: 0o600 });
      const wav = join(dir, "converted.wav"); // never the input's own name, even when the memo is a WAV
      if (argv.some((arg) => arg.includes("{wav}"))) await runImpl("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-ar", "16000", "-ac", "1", wav], { timeout: 60_000 });
      const args = argv.slice(1).map((arg) => arg.replaceAll("{wav}", wav).replaceAll("{audio}", input));
      const { stdout } = await runImpl(argv[0], args, { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
      return cleanTranscript(String(stdout));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** whisper.cpp's own non-speech markers, and only those: a dictated "[old]" stays. */
const NON_SPEECH = /[[(]\s*(?:BLANK_AUDIO|NO_SPEECH|SILENCE|MUSIC|NOISE|INAUDIBLE|APPLAUSE|LAUGHTER|LAUGHS|SOUND|BACKGROUND NOISE|blank audio|no speech)\s*[\])]/gi;

/**
 * whisper.cpp prints "[00:00:00.000 --> 00:00:04.000]  words" lines; keep only the words.
 * Its non-speech markers ("[BLANK_AUDIO]", "[MUSIC]", "(silence)") are not words, so a silent memo comes out empty.
 */
export function cleanTranscript(stdout: string): string {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\[[\d:.]+\s*-->\s*[\d:.]+\]\s*/, ""))
    .map((line) => line.replace(NON_SPEECH, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Rowan writes Markdown links for the Operator app; an in-app link ("#/plans/…") means nothing in a chat app, so keep only its words. */
export function plainLinks(text: string): string {
  // Only links with no scheme (an in-app "#/plans/…" or "plans/…") lose their target; https:, mailto:, tel: and the rest stay whole.
  return text.replace(/\[([^\]]+)\]\((?![a-z][a-z0-9+.-]*:)[^)\s]*\)/gi, "$1");
}

/** What the front door needs from the host: Projects, and one Rowan turn. */
export interface FrontDoorHost {
  projects(): Promise<{ slug: string; title: string }[]>;
  /** One turn of the Project's conversation; the reply's text, or why there is none. */
  ask(slug: string, text: string): Promise<{ reply: string } | { busy: true } | { failed: string }>;
}

export interface FrontDoorOptions {
  adapter: ChatAdapter;
  host: FrontDoorHost;
  /** The one chat allowed in. */
  chatId: string;
  /** Where the poll offset and the current Project are kept. */
  file: string;
  transcribe?: Transcriber | null;
  defaultProject?: string | null;
  log?: (line: string) => void;
  now?: () => Date;
}

/** A memo waits this long for its yes; an "ok" a day later is about something else. */
const PENDING_MS = 30 * 60_000;

interface DoorState {
  offset: number;
  project: string | null;
  /** A transcribed memo waiting for the operator's yes, with the Project it was heard for. */
  pending?: { text: string; project: string; at?: string } | null;
}

/** A short yes, typed or said ("Yes.", "yep, send it"). */
export const isYes = (text: string): boolean => /^(yes|yeah|yep|y|ok|okay|send|send it|go|go ahead)\b[\s,.!]*((send|go)( it)?)?[\s.!]*$/i.test(text.trim());

export interface FrontDoor {
  /** One poll and everything it brought, in order. */
  once(signal: AbortSignal): Promise<void>;
  /** Resolves when every Rowan turn started so far has answered. */
  settled(): Promise<void>;
  /** First says which messages a restart left unanswered, then polls until stopped; a failed poll waits and tries again. */
  start(): { stop(): void };
}

export function createFrontDoor(opts: FrontDoorOptions): FrontDoor {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => undefined);
  const read = (): DoorState => {
    if (!existsSync(opts.file)) return { offset: 0, project: opts.defaultProject ?? null };
    try {
      const parsed = JSON.parse(readFileSync(opts.file, "utf8")) as Partial<DoorState>;
      const pending = parsed.pending && typeof parsed.pending.text === "string" && typeof parsed.pending.project === "string" ? parsed.pending : null;
      return { offset: typeof parsed.offset === "number" ? parsed.offset : 0, project: typeof parsed.project === "string" ? parsed.project : (opts.defaultProject ?? null), pending };
    } catch {
      return { offset: 0, project: opts.defaultProject ?? null };
    }
  };
  const write = (state: DoorState) => {
    mkdirSync(dirname(opts.file), { recursive: true });
    writeFileSync(`${opts.file}.tmp`, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    renameSync(`${opts.file}.tmp`, opts.file);
  };
  // The adapter retries each piece of a reply; what still fails is logged.
  /** Sends, and says whether all of it arrived; a failure is logged, never thrown. */
  const say = (text: string): Promise<boolean> =>
    opts.adapter.send(opts.chatId, text).then(
      () => true,
      (error: unknown) => (log(`${opts.adapter.name}: sending failed: ${error instanceof Error ? error.message : String(error)}`), false)
    );

  const current = async (state: DoorState): Promise<{ slug: string; title: string } | null> => {
    const projects = await opts.host.projects();
    return projects.find((p) => p.slug === state.project) ?? (projects.length === 1 ? projects[0] : null);
  };

  const handle = async (message: Inbound, state: DoorState) => {
    if (message.chatId !== opts.chatId || !message.private) {
      // Never answered: a stranger learns nothing, not even that the bot is Arcadia.
      log(`${opts.adapter.name}: ignored a message from ${message.private ? "chat" : "group chat"} ${message.chatId}; only the private chat ${opts.chatId || "(none set)"} is allowed (ARCADIA_TELEGRAM_CHAT).`);
      return;
    }
    const text = message.text?.trim() ?? "";
    let heard: string | null = null;
    if (message.audio) {
      if (!opts.transcribe) return void (await say("Voice memos need ARCADIA_TRANSCRIBE_CMD set on the Arcadia host. Type it for now."));
      try {
        heard = await opts.transcribe(await opts.adapter.download(message.audio.fileId), message.audio.ext);
      } catch (error) {
        log(`${opts.adapter.name}: transcribing failed: ${error instanceof Error ? error.message : String(error)}`);
        return void (await say("I couldn't transcribe that memo. Try again, or type it."));
      }
      if (!heard) return void (await say("I couldn't make out any words in that memo."));
    }
    // A memo waiting for its yes: a yes (typed or said) sends it; a /command leaves it waiting; anything else drops it, says so, and is read on its own.
    const stale = state.pending?.at !== undefined && now().getTime() - Date.parse(state.pending.at) > PENDING_MS;
    if (stale) {
      state.pending = null;
      write(state);
    }
    const pending = state.pending;
    if (pending && !(text.startsWith("/") && !message.audio)) {
      state.pending = null;
      write(state);
      const answer = (heard ?? text).trim();
      if (isYes(answer) && !(text && heard)) return turn(pending.project, pending.text);
      await say(`Dropped the memo you didn't confirm (“${pending.text}”).`);
    }
    if (heard && isYes(heard) && !text) return void (await say(`There's no memo waiting for a yes. Say what you want ${coordinatorName()} to do.`));
    if (heard) {
      const here = await current(state);
      if (!here) return void (await say("Which Project? Send /use <project> first (/projects lists them)."));
      // Never acted on as heard: a mishearing ("start" for "don't start") must be caught first.
      // Confirmable only once the operator has seen all of what was heard.
      if (await say(`Heard: “${heard}”\nSay or type yes to send it to ${coordinatorName()} on ${here.title}, or send it again.`)) {
        state.pending = { text: [text, heard].filter(Boolean).join("\n"), project: here.slug, at: now().toISOString() };
        write(state);
      }
      return;
    }
    if (!text) return;
    const command = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text);
    if (command) {
      const [, name, arg] = command;
      const projects = await opts.host.projects();
      if (name === "projects" || name === "start" || name === "help") {
        const here = await current(state);
        return void (await say([
          projects.length ? `Projects: ${projects.map((p) => `${p.slug}${p.slug === here?.slug ? " (current)" : ""}`).join(", ")}` : "No Projects yet.",
          `Write or send a voice memo to talk to ${coordinatorName()}. /use <project> switches; /where says which one.`
        ].join("\n")));
      }
      if (name === "where") {
        const here = await current(state);
        return void (await say(here ? `Talking to ${coordinatorName()} on ${here.title} (${here.slug}).` : "No Project chosen. Send /use <project>."));
      }
      if (name === "use") {
        const wanted = (arg ?? "").trim().toLowerCase();
        const found = projects.find((p) => p.slug === wanted) ?? projects.find((p) => p.title.toLowerCase() === wanted);
        if (!found) return void (await say(`No Project "${wanted}". Send /projects to see them.`));
        state.project = found.slug;
        state.pending = null; // a memo heard for the old Project is never sent to the new one
        write(state);
        return void (await say(`Now talking to ${coordinatorName()} on ${found.title}.`));
      }
      return void (await say("I know /projects, /use <project> and /where. Anything else, just say it."));
    }
    const here = await current(state);
    if (!here) return void (await say("Which Project? Send /use <project> first (/projects lists them)."));
    turn(here.slug, text);
  };

  // Messages handed to Rowan but not yet answered, kept on disk: a restart says which were lost instead of dropping them silently.
  const inflightFile = `${opts.file}.inflight.json`;
  const readInflight = (): string[] => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(inflightFile, "utf8"));
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  };
  const writeInflight = (items: string[]) => {
    mkdirSync(dirname(inflightFile), { recursive: true });
    writeFileSync(`${inflightFile}.tmp`, `${JSON.stringify(items)}\n`, "utf8");
    renameSync(`${inflightFile}.tmp`, inflightFile);
  };

  // Rowan's turns run one at a time, in order, off the poll loop, so /projects, /use and /where answer at once during a long turn.
  let turns: Promise<void> = Promise.resolve();
  let waiting = 0;
  const turn = (slug: string, text: string) => {
    try {
      writeInflight([...readInflight(), text]);
    } catch (error) {
      log(`${opts.adapter.name}: couldn't record a message for ${coordinatorName()}: ${error instanceof Error ? error.message : String(error)}`);
    }
    // Turns wait for each other; a message that has to wait says so, so a long turn never looks like a lost message.
    if (waiting > 0) void say(`${coordinatorName()} is still on your last message; this one is next in line (${waiting} ahead).`);
    waiting += 1;
    turns = turns.then(async () => {
      try {
        const answer = await opts.host.ask(slug, text);
        if ("reply" in answer) await say(plainLinks(answer.reply));
        else if ("busy" in answer) await say(`${coordinatorName()} is still answering another message on this Project. Send it again in a moment.`);
        else await say(`${coordinatorName()} couldn't answer: ${answer.failed}`);
      } catch (error) {
        log(`${opts.adapter.name}: a turn failed: ${error instanceof Error ? error.message : String(error)}`);
        await say("Something went wrong on the Arcadia host with that message. It's in the host's log.");
      } finally {
        // A failed cleanup is logged, never thrown: a rejected queue would swallow every later turn.
        try {
          const left = readInflight();
          const at = left.indexOf(text);
          if (at >= 0) left.splice(at, 1);
          writeInflight(left);
        } catch (error) {
          log(`${opts.adapter.name}: couldn't update the unanswered-messages record: ${error instanceof Error ? error.message : String(error)}`);
        }
        waiting -= 1; // counts the running turn too, until it has answered
      }
    });
  };

  const once = async (signal: AbortSignal) => {
    const state = read();
    const messages = await opts.adapter.poll(state.offset, signal);
    for (const message of messages.sort((a, b) => a.updateId - b.updateId)) {
      // The offset moves first: a message that breaks something is never replayed forever.
      state.offset = message.updateId + 1;
      write(state);
      try {
        await handle(message, state);
      } catch (error) {
        log(`${opts.adapter.name}: a message failed: ${error instanceof Error ? error.message : String(error)}`);
        await say("Something went wrong on the Arcadia host with that message. It's in the host's log.");
      }
    }
  };

  return {
    once,
    settled: () => turns,
    start() {
      const abort = new AbortController();
      void (async () => {
        const lost = readInflight();
        if (lost.length > 0) {
          // Cleared only once the notice arrived, and only the entries it named (one each), so a repeat message queued since stays.
          if (await say(`The Arcadia host restarted before ${coordinatorName()} answered ${lost.map((text) => `“${text}”`).join(", ")}. Send it again if it still matters.`)) {
            const left = readInflight();
            for (const text of lost) {
              const at = left.indexOf(text);
              if (at >= 0) left.splice(at, 1);
            }
            writeInflight(left);
          }
        }
        while (!abort.signal.aborted) {
          try {
            await once(abort.signal);
          } catch (error) {
            if (abort.signal.aborted) break;
            log(`${opts.adapter.name}: polling failed: ${error instanceof Error ? error.message : String(error)}`);
            await new Promise((resolve) => setTimeout(resolve, 15_000));
          }
        }
      })();
      return { stop: () => abort.abort() };
    }
  };
}

/**
 * The front door from the environment, or null with the reason it stays shut.
 * Needs ARCADIA_TELEGRAM=1, the bot token, the allowed chat, and Rowan's
 * live conversation on this host.
 */
export function frontDoorFromEnv(input: {
  env: NodeJS.ProcessEnv;
  source: Pick<OperatorSource, "portfolio">;
  coordinator: CoordinatorChat | null | undefined;
  file: string;
  log: (line: string) => void;
  fetchImpl?: Fetch;
}): { door: FrontDoor } | { off: string } {
  const { env } = input;
  if (env.ARCADIA_TELEGRAM !== "1") return { off: "ARCADIA_TELEGRAM is not 1" };
  const coordinator = input.coordinator;
  if (!coordinator?.ask) return { off: `${coordinatorName()}'s live conversation is off on this host (ARCADIA_COORDINATOR_CHAT)` };
  let token: string | undefined;
  try {
    token = pushSecrets(env).ARCADIA_TELEGRAM_TOKEN;
  } catch (error) {
    return { off: error instanceof Error ? error.message : String(error) };
  }
  if (!token) return { off: "no ARCADIA_TELEGRAM_TOKEN in the environment or the secrets file" };
  const chatId = (env.ARCADIA_TELEGRAM_CHAT ?? "").trim();
  // A private chat's id is the person's own user id, a positive number; a group's is negative and is refused.
  if (!/^\d+$/.test(chatId))
    input.log(
      chatId
        ? `Telegram: ARCADIA_TELEGRAM_CHAT is "${chatId}", not a private chat id (digits only), so every message is ignored. Send the bot a message and read your chat id in this log.`
        : "Telegram: ARCADIA_TELEGRAM_CHAT is not set, so every message is ignored. Send the bot a message and read your chat id in this log."
    );
  let transcribe: Transcriber | null = null;
  if (env.ARCADIA_TRANSCRIBE_CMD?.trim()) {
    try {
      transcribe = commandTranscriber(env.ARCADIA_TRANSCRIBE_CMD);
    } catch (error) {
      input.log(`Telegram: voice memos are off: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const door = createFrontDoor({
    adapter: telegramAdapter(token, input.fetchImpl),
    chatId,
    file: input.file,
    transcribe,
    defaultProject: env.ARCADIA_TELEGRAM_PROJECT?.trim() || null,
    log: input.log,
    host: {
      projects: async () => (await input.source.portfolio()).projects.map((p) => ({ slug: p.slug, title: p.title })),
      ask: (slug, text) => coordinator.ask!(slug, text)
    }
  });
  return { door };
}
