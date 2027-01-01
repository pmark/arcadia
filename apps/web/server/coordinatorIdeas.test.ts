import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LoopApi } from "../../../src/loop/api.ts";
import type { WorkerStartRequest } from "../../../src/loop/types.ts";
import { coordinatorStreamPath, readCoordinatorEvents, startIdeaPath } from "../src/contract/coordinator.ts";
import { createCoordinatorChat } from "./coordinator.ts";
import { operatorAppHandler } from "./host.ts";
import { ConversationStore, createLoopSource } from "./loopSource.ts";
import { createPictureStore } from "./pictures.ts";
import { threadsFile } from "./threads.ts";

it("offers Start only on the saved idea, keeps pictures and words, and shares the result across devices", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coordinator-ideas-"));
  const api = new LoopApi(dir);
  const slug = "studio";
  api.registerProject({ slug, title: "Studio", repoPath: dir });
  api.registerProject({ slug: "shop", title: "Shop", repoPath: dir });
  api.updateSettings(slug, { maxConcurrent: 3 });
  const conversationsDir = join(dir, "conversations");
  const log = new ConversationStore(conversationsDir);
  const launches: WorkerStartRequest[] = [];
  const source = createLoopSource(api, {
    conversationsDir, threadsFile: threadsFile(dir),
    start: (project, input) => api.startConversationTask(project, input, {
      provider: "claude", spendCheck: () => ({ ok: true }),
      launcher: { name: "test", start: async (request) => { launches.push(request); return { id: `w${launches.length}` }; }, poll: async () => null }
    })
  });
  const pictures = createPictureStore({ assetsDir: join(dir, "assets") });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const pic = pictures.hold("image/png", png);
  const coordinator = createCoordinatorChat({
    source, log, pictures,
    actions: (turn) => [{ name: "start_task", description: "Start requested work", params: {}, run: async () => {
      await source.startTask(slug, { title: turn.operatorWords, ask: turn.operatorWords, acceptance: ["The copy is updated."] });
      return "Started";
    } }],
    runtime: { async *turn(input) {
      const result = await input.actions?.[0]?.run({});
      yield { kind: "done", text: result ?? "I can see why that would help." };
    } }
  });
  const server = createServer(operatorAppHandler({ source, coordinator, distDir: "/nonexistent-dist" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  async function say(text: string, extra: object = {}) {
    const response = await fetch(`${base}${coordinatorStreamPath(slug)}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, ...extra })
    });
    expect(response.ok).toBe(true);
    for await (const event of readCoordinatorEvents(response.body!)) if (event.kind === "reply") return event.message;
    throw new Error("The coordinator did not reply.");
  }
  const press = (messageId: string, project = slug) => fetch(`${base}${startIdeaPath(project, messageId)}`, { method: "POST", headers: { "content-type": "application/json" } });
  try {
    const topic = await source.addThread!(slug, { title: "Ideas for the dashboard" });
    const inTopic = await say("Maybe make the summary graph taller", { about: topic.about });
    expect(inTopic.about).toEqual(topic.about);
    expect(inTopic.parts.some((part) => part.kind === "start-idea")).toBe(true);
    const text = "Maybe add a gallery for these drafts";
    const idea = await say(text, { pictures: [pic.id] });
    const offer = idea.parts.find((part) => part.kind === "start-idea")!;
    const operator = (await source.conversation(slug)).find((message) => message.id === offer.messageId)!;
    expect(idea.about).toEqual(operator.about);
    expect(idea.about).toMatchObject({ kind: "topic", id: expect.stringContaining("maybe-add-a-gallery") });
    const question = await say("What belongs in the gallery?");
    expect(question.parts.some((part) => part.kind === "start-idea")).toBe(false);
    expect(api.getProject(slug)).toMatchObject({ plans: [], tasks: [] });
    expect(launches).toHaveLength(0);
    expect((await press(offer.messageId, "shop")).status).toBe(404);
    const malformed = await fetch(`${base}/projects/${slug}/conversation/ideas/%ZZ/start`, { method: "POST", headers: { "content-type": "application/json" } });
    expect(malformed.status).toBe(400);
    const crossOrigin = await fetch(`${base}${startIdeaPath(slug, offer.messageId)}`, { method: "POST", headers: { "content-type": "application/json", origin: "https://other.test" } });
    expect(crossOrigin.status).toBe(403);
    expect((await press(question.id)).status).toBe(404);
    await say("yes", { about: idea.about });
    expect(launches).toHaveLength(0);
    api.turnOff("test rail");
    expect((await press(offer.messageId)).status).toBe(409);
    expect(api.getProject(slug)).toMatchObject({ plans: [], tasks: [] });
    api.turnOn();
    const detail = "Maybe give the drafts a quiet border too";
    await say(detail, { about: idea.about });
    const [first, second] = await Promise.all([press(offer.messageId), press(offer.messageId)]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const work = await first.json();
    expect(await second.json()).toEqual(work);
    expect(await (await press(offer.messageId)).json()).toEqual(work);
    expect(launches).toHaveLength(1);
    expect(api.getProject(slug).tasks).toHaveLength(1);
    expect(launches[0].brief).toContain(text);
    expect(launches[0].brief).toContain(detail);
    expect(launches[0].brief).toMatch(/asset:studio\/chat\/.*\.png/);
    expect((await say("Yes, please start it", { about: idea.about })).parts).toContainEqual({ kind: "ref", ref: { kind: "task", id: work.taskId } });
    expect(launches).toHaveLength(1);
    const verbal = await say("Maybe the thumbnails need captions");
    await say("Go ahead and do it", { about: verbal.about });
    expect(launches).toHaveLength(2);
    await say("Update the billing copy now");
    expect(launches).toHaveLength(3);
    expect(api.getProject("shop").tasks).toHaveLength(0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
