import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerSoon, answerStateOf, flushAnswers, sendNow, undoAnswer, UNDO_MS } from "./answerSoon.ts";

const pick = (cardId = "c1", optionId = "yes") => ({ cardId, optionId, label: "Yes", consequence: "It goes ahead." });

describe("one-tap answers with Undo", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    undoAnswer("c1");
    undoAnswer("c2");
    vi.useRealTimers();
  });

  it("waits the Undo window, then sends exactly once", async () => {
    const send = vi.fn(async () => {});
    answerSoon(pick(), send);
    expect(answerStateOf("c1")?.kind).toBe("waiting");
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(answerStateOf("c1")).toBeNull();
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("never sends after Undo", async () => {
    const send = vi.fn(async () => {});
    answerSoon(pick(), send);
    expect(undoAnswer("c1")).toBe(true);
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(send).not.toHaveBeenCalled();
    expect(answerStateOf("c1")).toBeNull();
  });

  it("a second tap replaces the first and restarts the window", async () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    answerSoon(pick("c1", "yes"), first);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 100);
    answerSoon(pick("c1", "no"), second);
    await vi.advanceTimersByTimeAsync(200);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed answer with its reason until tried again or cancelled", async () => {
    let fail = true;
    const send = vi.fn(async () => {
      if (fail) throw new Error("host away");
    });
    answerSoon(pick(), send);
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    const state = answerStateOf("c1");
    expect(state?.kind).toBe("failed");
    expect(state?.kind === "failed" && state.error.message).toBe("host away");
    fail = false;
    await sendNow("c1");
    expect(send).toHaveBeenCalledTimes(2);
    expect(answerStateOf("c1")).toBeNull();
  });

  it("can't undo an answer already on its way, and doesn't send it twice", async () => {
    let release!: () => void;
    const send = vi.fn(() => new Promise<void>((r) => (release = r)));
    answerSoon(pick(), send);
    void sendNow("c1");
    expect(answerStateOf("c1")?.kind).toBe("sending");
    expect(undoAnswer("c1")).toBe(false);
    void sendNow("c1");
    answerSoon(pick("c1", "no"), vi.fn(async () => {}));
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(answerStateOf("c1")).toBeNull();
  });

  it("keeps the group intact when a member tries to enqueue a second answer", async () => {
    let finish!: () => void;
    const sendGroup = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const sendSingle = vi.fn(async () => {});
    answerSoon({ ...pick("cause:bill"), members: ["c1", "c2"] }, sendGroup);
    expect(answerSoon(pick("c2"), sendSingle)).toBe(false);
    expect(answerStateOf("c2")?.kind).toBe("waiting");
    const sent = sendNow("c1");
    expect(answerStateOf("c2")?.kind).toBe("sending");
    expect(answerSoon(pick("c2"), sendSingle)).toBe(false);
    expect(undoAnswer("c2")).toBe(false);
    finish();
    await sent;
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(sendGroup).toHaveBeenCalledTimes(1);
    expect(sendSingle).not.toHaveBeenCalled();
    expect(answerStateOf("c1")).toBeNull();
    expect(answerStateOf("c2")).toBeNull();
  });

  it("leaving the page sends what is still waiting", async () => {
    const a = vi.fn(async () => {});
    const b = vi.fn(async () => {});
    answerSoon(pick("c1"), a);
    answerSoon(pick("c2"), b);
    undoAnswer("c2");
    flushAnswers();
    await vi.advanceTimersByTimeAsync(0);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
});
