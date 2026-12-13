import { describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, createEchoRuntime } from "./coordinator.ts";
import { chunks, cleanTranscript, plainLinks, isYes, commandTranscriber, createFrontDoor, frontDoorFromEnv, telegramAdapter, type ChatAdapter, type FrontDoorHost, type Inbound } from "./messaging.ts";

const CHAT = "4242";
const never = new AbortController().signal;

function fakeAdapter(inbox: Inbound[]) {
  const sent: string[] = [];
  const adapter: ChatAdapter = {
    name: "fake",
    poll: async (offset) => inbox.filter((m) => m.updateId >= offset),
    send: async (_chat, text) => void sent.push(text),
    download: async (id) => Buffer.from(`audio:${id}`)
  };
  return { adapter, sent };
}

const message = (updateId: number, text: string | null, over: Partial<Inbound> = {}): Inbound => ({ updateId, chatId: CHAT, private: true, text, audio: null, ...over });

function door(inbox: Inbound[], host: Partial<FrontDoorHost> = {}, transcribe?: (audio: Buffer) => Promise<string>) {
  const { adapter, sent } = fakeAdapter(inbox);
  const asked: [string, string][] = [];
  const logged: string[] = [];
  const file = join(mkdtempSync(join(tmpdir(), "door-")), "messaging.json");
  const d = createFrontDoor({
    adapter,
    chatId: CHAT,
    file,
    transcribe: transcribe ?? null,
    log: (line) => void logged.push(line),
    host: {
      projects: async () => [{ slug: "ppn", title: "Private Practice Now" }, { slug: "arcadia", title: "Arcadia" }],
      ask: async (slug, text) => (asked.push([slug, text]), { reply: `Rowan on ${slug}: ok` }),
      ...host
    }
  });
  return { d, sent, asked, logged, file };
}

describe("messaging front door", () => {
  it("talks to the chosen Project's Rowan, and remembers where it is", async () => {
    const { d, sent, asked, file } = door([message(1, "Hi"), message(2, "/use ppn"), message(3, "How is billing?"), message(4, "/where")]);
    await d.once(never);
    expect(sent[0]).toBe("Which Project? Send /use <project> first (/projects lists them).");
    expect(sent[1]).toBe("Now talking to Rowan on Private Practice Now.");
    expect(asked).toEqual([["ppn", "How is billing?"]]);
    expect(sent[2]).toBe("Rowan on ppn: ok");
    expect(sent[3]).toBe("Talking to Rowan on Private Practice Now (ppn).");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ offset: 5, project: "ppn" });
    // Nothing is handled twice.
    await d.once(never);
    expect(sent).toHaveLength(4);
  });

  it("never answers another chat, and logs its id for set-up", async () => {
    const { d, sent, asked, logged } = door([message(1, "/use ppn", { chatId: "999" })]);
    await d.once(never);
    expect(sent).toEqual([]);
    expect(asked).toEqual([]);
    expect(logged[0]).toMatch(/ignored a message from chat 999/);
  });

  it("says back what it heard from a voice memo, and sends it to Rowan only on a yes", async () => {
    const heard: string[] = [];
    const words = ["Start the billing plan", "Yes.", "Don't start the billing plan"];
    const { d, sent, asked } = door(
      [
        message(1, "/use arcadia"),
        message(2, null, { audio: { fileId: "f1", ext: "ogg" } }),
        message(3, null, { audio: { fileId: "f2", ext: "ogg" } }),
        message(4, null, { audio: { fileId: "f3", ext: "ogg" } }),
        message(5, "/where")
      ],
      {},
      async (audio) => (heard.push(audio.toString()), words.shift()!)
    );
    await d.once(never);
    expect(heard).toEqual(["audio:f1", "audio:f2", "audio:f3"]);
    expect(sent[1]).toBe("Heard: “Start the billing plan”\nSay or type yes to send it to Rowan on Arcadia, or send it again.");
    expect(sent[2]).toBe("Rowan on arcadia: ok");
    expect(asked).toEqual([["arcadia", "Start the billing plan"]]);
    // A third memo waits again; a different message drops it.
    expect(sent[3]).toMatch(/^Heard: “Don't start the billing plan”/);
    expect(asked).toHaveLength(1);
  });

  it("never answers a group chat, even with the allowed id", async () => {
    const { d, sent, logged } = door([message(1, "/use ppn", { private: false })]);
    await d.once(never);
    expect(sent).toEqual([]);
    expect(logged[0]).toMatch(/ignored a message from group chat/);
  });

  it("knows a yes", () => {
    for (const yes of ["yes", "Yes.", "yep, send it", "OK", "go ahead"]) expect(isYes(yes)).toBe(true);
    for (const no of ["no", "yes but change the title", "start it"]) expect(isYes(no)).toBe(false);
  });

  it("explains a memo it can't take, and a busy Rowan", async () => {
    const { d, sent } = door([message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "Hello")], { ask: async () => ({ busy: true }) });
    await d.once(never);
    expect(sent[1]).toMatch(/ARCADIA_TRANSCRIBE_CMD/);
    expect(sent[2]).toMatch(/still answering/);
  });
});

describe("telegram adapter", () => {
  it("reads messages and voice memos, and sends long replies in pieces", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, body });
      if (url.endsWith("/getUpdates")) {
        return Response.json({ ok: true, result: [
          { update_id: 7, message: { chat: { id: 4242, type: "private" }, text: "hi" } },
          { update_id: 8, message: { chat: { id: -100, type: "group" }, voice: { file_id: "v1" } } }
        ] });
      }
      if (url.endsWith("/getFile")) return Response.json({ ok: true, result: { file_path: "voice/1.oga", file_size: 10 } });
      if (url.includes("/file/bot")) return new Response("OGG");
      return Response.json({ ok: true, result: {} });
    }) as typeof fetch;
    const tg = telegramAdapter("T0KEN", fakeFetch, 1);
    expect(await tg.poll(7, never)).toEqual([
      { updateId: 7, chatId: "4242", private: true, text: "hi", audio: null },
      { updateId: 8, chatId: "-100", private: false, text: null, audio: { fileId: "v1", ext: "ogg" } }
    ]);
    expect(calls[0].body).toMatchObject({ offset: 7, timeout: 1 });
    expect((await tg.download("v1")).toString()).toBe("OGG");
    await tg.send("4242", `${"a".repeat(4000)}\n${"b".repeat(200)}`);
    expect(calls.filter((c) => c.url.endsWith("/sendMessage")).map((c) => String(c.body.text).length)).toEqual([4000, 200]);
  });

  it("names Telegram's own error, never the URL with the token", async () => {
    const tg = telegramAdapter("SECRET", async () => Response.json({ ok: false, description: "Unauthorized" }, { status: 401 }));
    await expect(tg.poll(0, never)).rejects.toThrow("Telegram getUpdates failed: Unauthorized");
    await expect(tg.poll(0, never)).rejects.not.toThrow(/SECRET/);
  });
});

describe("transcription", () => {
  it("converts to WAV with ffmpeg when asked, runs the command without a shell, and keeps only the words", async () => {
    const ran: [string, string[]][] = [];
    const fakeRun = (async (file: string, args: string[]) => {
      ran.push([file, args]);
      return { stdout: file === "ffmpeg" ? "" : "[00:00:00.000 --> 00:00:02.000]  Start the\n[00:00:02.000 --> 00:00:03.000]  billing plan.\n", stderr: "" };
    }) as never;
    const transcribe = commandTranscriber("whisper-cli -m model.bin -nt -f {wav}", fakeRun);
    expect(await transcribe(Buffer.from("x"), "ogg")).toBe("Start the billing plan.");
    expect(ran[0][0]).toBe("ffmpeg");
    expect(ran[1][0]).toBe("whisper-cli");
    expect(ran[1][1].at(-1)).toMatch(/memo\.wav$/);
    expect(() => commandTranscriber("whisper-cli -m model.bin")).toThrow(/\{wav\} or \{audio\}/);
    expect(cleanTranscript("hello\n\n  world ")).toBe("hello world");
    expect(cleanTranscript("[00:00:00.000 --> 00:00:03.000]  [BLANK_AUDIO]\n(silence)")).toBe("");
    expect(plainLinks("See [the plan](#/plans/p1) and [docs](https://x.dev/a).")).toBe("See the plan and [docs](https://x.dev/a).");
    expect(chunks("abc", 10)).toEqual(["abc"]);
    expect(chunks(`abc${"😀"}`, 4)).toEqual(["abc", "😀"]);
  });
});

describe("turning it on", () => {
  it("stays off without the flag, Rowan's conversation, or a token, and takes the token from the secrets file", () => {
    const source = createFixtureSource();
    const coordinator = createCoordinatorChat({ source, log: { append: () => {} }, runtime: createEchoRuntime({ delayMs: 0 }) });
    const dir = mkdtempSync(join(tmpdir(), "door-env-"));
    const secrets = join(dir, "secrets.env");
    const base = { source, file: join(dir, "m.json"), log: () => {} };
    expect(frontDoorFromEnv({ ...base, env: {}, coordinator })).toEqual({ off: "ARCADIA_TELEGRAM is not 1" });
    expect(frontDoorFromEnv({ ...base, env: { ARCADIA_TELEGRAM: "1" }, coordinator: undefined })).toMatchObject({ off: expect.stringMatching(/live conversation is off/) });
    expect(frontDoorFromEnv({ ...base, env: { ARCADIA_TELEGRAM: "1", ARCADIA_SECRETS_FILE: secrets }, coordinator })).toMatchObject({ off: expect.stringMatching(/no ARCADIA_TELEGRAM_TOKEN/) });
    writeFileSync(secrets, "ARCADIA_TELEGRAM_TOKEN=abc\n");
    chmodSync(secrets, 0o600);
    expect(frontDoorFromEnv({ ...base, env: { ARCADIA_TELEGRAM: "1", ARCADIA_SECRETS_FILE: secrets, ARCADIA_TELEGRAM_CHAT: CHAT }, coordinator })).toHaveProperty("door");
  });
});

describe("one turn from outside the app", () => {
  it("runs the same turn as the app and hands back the reply's text", async () => {
    let append: (m: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (fn) => (append = fn) });
    const chat = createCoordinatorChat({ source, log: { append: (m) => append(m) }, runtime: createEchoRuntime({ delayMs: 0 }) });
    const before = (await source.conversation("ppn")).length;
    const answer = await chat.ask!("ppn", "How is billing going?");
    expect(answer).toHaveProperty("reply");
    const after = await source.conversation("ppn");
    expect(after.length).toBe(before + 2);
    expect(after.at(-2)!.from).toEqual({ kind: "operator" });
    expect((answer as { reply: string }).reply).toBe((after.at(-1)!.parts[0] as { text: string }).text);
  });
});
