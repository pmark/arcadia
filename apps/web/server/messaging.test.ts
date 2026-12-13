import { describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { chatReplyText, createCoordinatorChat, createEchoRuntime } from "./coordinator.ts";
import { chunks, cleanTranscript, plainLinks, splitCommand, isYes, commandTranscriber, createFrontDoor, frontDoorFromEnv, telegramAdapter, type ChatAdapter, type FrontDoorHost, type Inbound } from "./messaging.ts";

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
  // One poll, then wait for the Rowan turns it started (they run off the poll loop).
  const run = async () => {
    await d.once(never);
    await d.settled();
  };
  return { d, run, sent, asked, logged, file };
}

describe("messaging front door", () => {
  it("talks to the chosen Project's Rowan, and remembers where it is", async () => {
    const { run, sent, asked, file } = door([message(1, "Hi"), message(2, "/use ppn"), message(3, "How is billing?"), message(4, "/where")]);
    await run();
    expect(sent[0]).toBe("Which Project? Send /use <project> first (/projects lists them).");
    expect(sent[1]).toBe("Now talking to Rowan on Private Practice Now.");
    expect(asked).toEqual([["ppn", "How is billing?"]]);
    // Rowan's reply and the /where answer may arrive in either order: commands don't wait for a turn.
    expect(sent.slice(2).sort()).toEqual(["Rowan on ppn: ok", "Talking to Rowan on Private Practice Now (ppn)."]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ offset: 5, project: "ppn" });
    // Nothing is handled twice.
    await run();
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
    const { run, sent, asked } = door(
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
    await run();
    expect(heard).toEqual(["audio:f1", "audio:f2", "audio:f3"]);
    expect(sent[1]).toBe("Heard: “Start the billing plan”\nSay or type yes to send it to Rowan on Arcadia, or send it again.");
    expect(sent).toContain("Rowan on arcadia: ok");
    expect(asked).toEqual([["arcadia", "Start the billing plan"]]);
    // A third memo waits again; a different message drops it.
    expect(sent.some((line) => line.startsWith("Heard: “Don't start the billing plan”"))).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("never answers a group chat, even with the allowed id", async () => {
    const { d, sent, logged } = door([message(1, "/use ppn", { private: false })]);
    await d.once(never);
    expect(sent).toEqual([]);
    expect(logged[0]).toMatch(/ignored a message from group chat/);
  });

  it("answers commands at once while Rowan is still on a long turn, and keeps turns in order", async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const asked: string[] = [];
    const { d, sent } = door([message(1, "/use ppn"), message(2, "First"), message(3, "/where"), message(4, "Second")], {
      ask: async (_slug, text) => {
        asked.push(text);
        if (text === "First") await gate;
        return { reply: `re: ${text}` };
      }
    });
    await d.once(never);
    expect(sent).toContain("Talking to Rowan on Private Practice Now (ppn).");
    expect(asked).toEqual(["First"]);
    release();
    await d.settled();
    expect(asked).toEqual(["First", "Second"]);
    expect(sent.filter((line) => line.startsWith("re:"))).toEqual(["re: First", "re: Second"]);
    expect(sent).toContain("Rowan is still on your last message; this one is next in line (1 ahead).");
  });

  it("keeps a memo waiting through a /command, and says so when another message drops it", async () => {
    const words = ["Start the billing plan"];
    const { run, sent, asked } = door(
      [message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "/where"), message(4, "Something else")],
      {},
      async () => words.shift()!
    );
    await run();
    expect(sent).toContain("Dropped the memo you didn't confirm (“Start the billing plan”).");
    expect(asked).toEqual([["ppn", "Something else"]]);
  });

  it("never lets a yes send a memo whose read-back didn't arrive", async () => {
    const { adapter, sent } = fakeAdapter([message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "yes")]);
    const asked: string[] = [];
    const d = createFrontDoor({
      adapter: { ...adapter, send: async (chat, text) => (text.startsWith("Heard:") ? Promise.reject(new Error("network")) : adapter.send(chat, text)) },
      chatId: CHAT,
      file: join(mkdtempSync(join(tmpdir(), "door-")), "messaging.json"),
      transcribe: async () => "Start the billing plan",
      host: { projects: async () => [{ slug: "ppn", title: "Private Practice Now" }], ask: async (_s, text) => (asked.push(text), { reply: "ok" }) }
    });
    await d.once(never);
    await d.settled();
    expect(asked).toEqual(["yes"]);
    expect(sent).not.toContain("Rowan on ppn: Start the billing plan");
  });

  it("lets a memo go stale after half an hour, and drops it on /use", async () => {
    let clock = new Date("2026-12-13T10:00:00Z");
    const { adapter } = fakeAdapter([message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "ok")]);
    const asked: string[] = [];
    const d = createFrontDoor({
      adapter: { ...adapter, poll: async (offset) => [message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "ok")].filter((m) => m.updateId >= offset).slice(0, 1) },
      chatId: CHAT,
      file: join(mkdtempSync(join(tmpdir(), "door-")), "messaging.json"),
      now: () => clock,
      transcribe: async () => "Start the billing plan",
      host: { projects: async () => [{ slug: "ppn", title: "Private Practice Now" }], ask: async (_s, text) => (asked.push(text), { reply: "ok" }) }
    });
    await d.once(never);
    await d.once(never);
    clock = new Date("2026-12-13T11:00:00Z");
    await d.once(never);
    await d.settled();
    expect(asked).toEqual(["ok"]);
  });

  it("reads a multi-line message that starts with a command as that command", async () => {
    const { run, sent, asked } = door([message(1, "/use ppn\nthanks")]);
    await run();
    expect(asked).toEqual([]);
    expect(sent[0]).toMatch(/^No Project "ppn\nthanks"|^Now talking/);
  });

  it("doesn't turn a stray spoken yes into a memo", async () => {
    const { run, sent, asked } = door([message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } })], {}, async () => "Yes.");
    await run();
    expect(sent.at(-1)).toBe("There's no memo waiting for a yes. Say what you want Rowan to do.");
    expect(asked).toEqual([]);
  });

  it("tells the operator which messages a restart left unanswered", async () => {
    const { adapter, sent } = fakeAdapter([]);
    const file = join(mkdtempSync(join(tmpdir(), "door-")), "messaging.json");
    writeFileSync(`${file}.inflight.json`, JSON.stringify(["How is billing?"]));
    const d = createFrontDoor({ adapter: { ...adapter, poll: () => new Promise(() => undefined) }, chatId: CHAT, file, host: { projects: async () => [], ask: async () => ({ reply: "ok" }) } });
    const handle = d.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.stop();
    expect(sent).toEqual(["The Arcadia host restarted before Rowan answered “How is billing?”. Send it again if it still matters."]);
    expect(JSON.parse(readFileSync(`${file}.inflight.json`, "utf8"))).toEqual([]);
  });

  it("knows a yes", () => {
    for (const yes of ["yes", "Yes.", "yep, send it", "OK", "go ahead"]) expect(isYes(yes)).toBe(true);
    for (const no of ["no", "yes but change the title", "start it"]) expect(isYes(no)).toBe(false);
  });

  it("explains a memo it can't take, and a busy Rowan", async () => {
    const { run, sent } = door([message(1, "/use ppn"), message(2, null, { audio: { fileId: "f", ext: "ogg" } }), message(3, "Hello")], { ask: async () => ({ busy: true }) });
    await run();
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

  it("retries only the piece of a long reply that failed", async () => {
    const texts: string[] = [];
    let failNext = true;
    const tg = telegramAdapter("T", (async (_url: string, init: RequestInit) => {
      const text = String((JSON.parse(String(init.body)) as { text: string }).text);
      if (text.startsWith("b") && failNext) {
        failNext = false;
        return Response.json({ ok: false, description: "Too Many Requests" }, { status: 429 });
      }
      texts.push(text[0]);
      return Response.json({ ok: true, result: {} });
    }) as typeof fetch, 1, 0);
    await tg.send("4242", `${"a".repeat(4000)}\n${"b".repeat(200)}`);
    expect(texts).toEqual(["a", "b"]);
  });

  it("stops a download past the size cap even when Telegram gave no size", async () => {
    const big = new Uint8Array(21 * 1024 * 1024);
    const tg = telegramAdapter("T", (async (url: string) =>
      url.endsWith("/getFile") ? Response.json({ ok: true, result: { file_path: "voice/1.oga" } }) : new Response(new ReadableStream({ start(c) { c.enqueue(big); c.close(); } }))) as typeof fetch);
    await expect(tg.download("v1")).rejects.toThrow("too long");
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
    expect(ran[1][1].at(-1)).toMatch(/converted\.wav$/);
    expect(() => commandTranscriber("whisper-cli -m model.bin")).toThrow(/\{wav\} or \{audio\}/);
    expect(cleanTranscript("hello\n\n  world ")).toBe("hello world");
    expect(splitCommand(`whisper-cli -m "/Users/me/My Models/base.bin" -f {wav}`)).toEqual(["whisper-cli", "-m", "/Users/me/My Models/base.bin", "-f", "{wav}"]);
    expect(cleanTranscript("[00:00:00.000 --> 00:00:03.000]  [BLANK_AUDIO]\n(silence)")).toBe("");
    expect(cleanTranscript("Rename [old] to new [MUSIC]")).toBe("Rename [old] to new");
    expect(plainLinks("See [the plan](#/plans/p1) and [docs](https://x.dev/a).")).toBe("See the plan and [docs](https://x.dev/a).");
    expect(plainLinks("[Mail me](mailto:a@b.c)")).toBe("[Mail me](mailto:a@b.c)");
    expect(chunks("abc", 10)).toEqual(["abc"]);
    expect(chunks(`abc${"😀"}`, 4)).toEqual(["abc", "😀"]);
    expect(chunks("😀", 1)).toHaveLength(2);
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
    expect(frontDoorFromEnv({ ...base, env: { ARCADIA_TELEGRAM: "1", ARCADIA_SECRETS_FILE: secrets, ARCADIA_TELEGRAM_CHAT: CHAT }, coordinator })).toHaveProperty("door");    const logged: string[] = [];
    frontDoorFromEnv({ ...base, log: (line: string) => void logged.push(line), env: { ARCADIA_TELEGRAM: "1", ARCADIA_SECRETS_FILE: secrets, ARCADIA_TELEGRAM_CHAT: "@me" }, coordinator });
    expect(logged.join("\n")).toMatch(/ARCADIA_TELEGRAM_CHAT is "@me", not a private chat id/);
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

  it("tells a chat app what the turn saved and raised, which it can't show as marks", () => {
    const text = chatReplyText({
      parts: [
        { kind: "text", text: "Noted." },
        { kind: "learned", marks: [{ id: "L1", change: "noted", text: "Invoices go out on Fridays", scope: "project:ppn" }, { id: "L2", change: "applied", text: "Old one", scope: "project:ppn" }] },
        { kind: "card", cardId: "card_1" }
      ]
    });
    expect(text).toBe("Noted.\n✦ Saved: Invoices go out on Fridays (undo in the app's Learned view)\nA new card is waiting for you in the Operator app.");
  });

  it("stops a turn from outside the app that runs too long", async () => {
    const source = createFixtureSource();
    const chat = createCoordinatorChat({ source, log: { append: () => {} }, runtime: createEchoRuntime({ delayMs: 200 }), askTimeoutMs: 50 });
    const started = Date.now();
    const answer = await chat.ask!("ppn", "Hello");
    expect(answer).toMatchObject({ failed: expect.stringMatching(/ran too long/) });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
