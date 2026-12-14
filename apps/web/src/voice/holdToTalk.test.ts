import { describe, expect, it } from "vitest";
import { HoldToTalk, TAP_MS, type TalkState } from "./holdToTalk.ts";
import type { Listening } from "./speech.ts";

/** A recognizer the test drives: what it hears, when it ends, whether it was stopped or aborted. */
function rig() {
  let clock = 0;
  const sent: string[] = [];
  const problems: string[] = [];
  const kept: string[] = [];
  const states: TalkState[] = [];
  let handlers: Parameters<ConstructorParameters<typeof HoldToTalk>[0]["listen"]>[0] | null = null;
  const mic = { opened: 0, stopped: 0, aborted: 0 };
  const ctl = new HoldToTalk({
    listen: (h) => {
      handlers = h;
      mic.opened += 1;
      const l: Listening = {
        stop: () => {
          mic.stopped += 1;
          h.onEnd();
        },
        abort: () => {
          mic.aborted += 1;
          h.onEnd();
        }
      };
      return l;
    },
    now: () => clock,
    onHeard: () => {},
    onState: (s) => states.push(s),
    onWords: (t) => sent.push(t),
    onProblem: (m) => problems.push(m),
    onKept: (t) => kept.push(t)
  });
  return {
    ctl,
    sent,
    kept,
    problems,
    states,
    mic,
    tick: (ms: number) => (clock += ms),
    hear: (t: string) => handlers!.onText(t, false),
    end: () => handlers!.onEnd(),
    fail: (m: string) => handlers!.onError(m)
  };
}

describe("push-to-talk", () => {
  it("holding records, letting go sends what was heard as one message", () => {
    const r = rig();
    r.ctl.press();
    expect(r.states.at(-1)).toBe("held");
    r.tick(400);
    r.hear("Is the");
    r.hear("Is the site live yet");
    r.tick(1500);
    r.ctl.release();
    expect(r.mic.stopped).toBe(1);
    expect(r.sent).toEqual(["Is the site live yet"]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("a pause while held doesn't send: the words wait for the release", () => {
    const r = rig();
    r.ctl.press();
    r.hear("Ship it on Monday");
    r.end(); // the browser closed the mic on its own while the button is still down
    expect(r.sent).toEqual([]);
    r.tick(2000);
    r.ctl.release();
    expect(r.sent).toEqual(["Ship it on Monday"]);
  });

  it("a tap (a screen reader's double tap, a key press) latches, and the next press sends", () => {
    const r = rig();
    r.ctl.press();
    r.tick(TAP_MS - 100);
    r.ctl.release();
    expect(r.states.at(-1)).toBe("latched");
    expect(r.mic.stopped).toBe(0);
    r.hear("What needs me today");
    r.ctl.press();
    expect(r.sent).toEqual(["What needs me today"]);
    r.ctl.release(); // the sending press's release does nothing
    expect(r.mic.opened).toBe(1);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("latched, a mic that closes by itself sends what it heard rather than seem to listen", () => {
    const r = rig();
    r.ctl.press();
    r.ctl.release();
    r.hear("Pause billing");
    r.end();
    expect(r.sent).toEqual(["Pause billing"]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("nothing heard sends nothing and says so", () => {
    const r = rig();
    r.ctl.press();
    r.tick(1000);
    r.ctl.release();
    expect(r.sent).toEqual([]);
    expect(r.problems).toEqual(["I didn't hear anything, so nothing was sent."]);
  });

  it("a refused mic says why once and sends nothing", () => {
    const r = rig();
    r.ctl.press();
    r.fail("The microphone is not allowed.");
    r.end();
    r.tick(1000);
    r.ctl.release();
    expect(r.sent).toEqual([]);
    expect(r.problems).toEqual(["The microphone is not allowed."]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("a mic that fails mid-turn keeps what was already heard for the field, and sends nothing", () => {
    const r = rig();
    r.ctl.press();
    r.tick(600);
    r.hear("Add a task for the invoices");
    r.fail("The network dropped.");
    r.end();
    expect(r.sent).toEqual([]);
    expect(r.kept).toEqual(["Add a task for the invoices"]);
    expect(r.problems).toEqual(["The network dropped."]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("a held press that loses its release (focus moved, capture lost) closes the mic and sends nothing", () => {
    const r = rig();
    r.ctl.press();
    r.tick(600);
    r.hear("Half a thought");
    r.ctl.lost();
    expect(r.mic.aborted).toBe(1);
    expect(r.sent).toEqual([]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("losing focus after a tap leaves the latched turn listening", () => {
    const r = rig();
    r.ctl.press();
    r.tick(100);
    r.ctl.release();
    r.ctl.lost();
    expect(r.states.at(-1)).toBe("latched");
    expect(r.mic.aborted).toBe(0);
    r.hear("Status please");
    r.ctl.press();
    r.ctl.release();
    expect(r.sent).toEqual(["Status please"]);
  });

  it("a press taken away (scroll, page hidden) drops the words", () => {
    const r = rig();
    r.ctl.press();
    r.hear("half a thought");
    r.ctl.cancel();
    expect(r.mic.aborted).toBe(1);
    expect(r.sent).toEqual([]);
    expect(r.problems).toEqual([]);
    expect(r.states.at(-1)).toBe("idle");
  });

  it("where the browser can't listen, it says so and nothing is held", () => {
    const problems: string[] = [];
    const ctl = new HoldToTalk({ listen: () => null, now: () => 0, onHeard: () => {}, onState: () => {}, onWords: () => {}, onProblem: (m) => problems.push(m), onKept: () => {} });
    ctl.press();
    ctl.release();
    expect(problems).toEqual(["Voice input isn't available in this browser. Type your message instead."]);
  });
});
