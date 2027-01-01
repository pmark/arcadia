/**
 * "Catch me up" covers every Project by default; inside a Project one tap
 * narrows it to that one; the buttons and the recap say which they cover.
 * The recap and today's brief play in Arcadia's own voice on this device;
 * when that voice can't be reached the words show and the screen says so.
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OperatorSource } from "../contract/operator.ts";
import { CATCH_UP_ALL_WORDS, CATCH_UP_WORDS, VOICE_UNREACHABLE } from "../contract/speech.ts";
import { FIXTURE_NOW } from "../fixtures/data.ts";

vi.mock("../client/catchUp.ts", async (real) => ({ ...(await real<object>()), hostVoice: vi.fn(), unlockedPlayer: vi.fn() }));
let sent: [string, string][] = [];
const reply = "Across all your projects, since Sunday evening, three things moved.\n\nNeeds you: Merge PR 42 on Number Trek.";
vi.mock("../client/talk.tsx", async (real) => {
  const actual = await real<typeof import("../client/talk.tsx")>();
  return {
    ...actual,
    useTalk: () => ({
      ...actual.useTalk(),
      send: async (project: string, words: string) => {
        sent.push([project, words]);
        return { said: null, storedOnly: false, reply: { id: `recap-${sent.length}`, project, at: FIXTURE_NOW, from: { kind: "persona", persona: "clara" }, parts: [{ kind: "text", text: reply }] } };
      }
    })
  };
});

const { App } = await import("../App.tsx");
const { SourceProvider } = await import("../client/data.tsx");
const { createFixtureSource } = await import("../fixtures/source.ts");
const { hostVoice, unlockedPlayer } = await import("../client/catchUp.ts");

let root: Root | null = null;
const spoken: string[] = [];
const player = () => ({ play: vi.fn(async () => {}), pause: vi.fn(), onended: null as (() => void) | null, src: "" });
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function draw(source: OperatorSource, hash: string) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  window.location.hash = hash;
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(<SourceProvider source={source} pollMs={0}><App labs={false} /></SourceProvider>));
  for (let i = 0; i < 6; i++) await tick();
}
const fab = () => document.querySelector<HTMLButtonElement>(".catchup-fab")!;
const narrow = () => document.querySelector<HTMLButtonElement>(".catchup-narrow");

beforeEach(() => {
  sent = [];
  spoken.length = 0;
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel() {}, speak: (u: { text: string }) => spoken.push(u.text) } });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:recap", revokeObjectURL: () => {} }));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.mocked(hostVoice).mockReset();
  vi.mocked(unlockedPlayer).mockReset();
  delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  localStorage.clear();
});

describe("Catch me up's reach", () => {
  it("covers every project by default, and the button says so", async () => {
    const audio = player();
    vi.mocked(unlockedPlayer).mockReturnValue(audio as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockResolvedValue(new Blob(["voice"]));
    await draw(createFixtureSource({ latencyMs: 0 }), "#/");
    expect(fab().textContent).toContain("all projects");
    expect(fab().getAttribute("aria-label")).toMatch(/^Catch me up, all projects:/);
    // Outside a Project there is nothing to narrow to.
    expect(narrow()).toBeNull();
    await act(async () => fab().click());
    for (let i = 0; i < 3; i++) await tick();
    // Asked in Arcadia's own Project, in the words the host reads as every project.
    expect(sent).toEqual([["arcadia", CATCH_UP_ALL_WORDS]]);
    // Played here, in Arcadia's voice, not by the device's.
    expect(hostVoice).toHaveBeenCalledTimes(1);
    expect(audio.play).toHaveBeenCalled();
    expect(spoken).toEqual([]);
    expect(fab().dataset.phase).toBe("playing");
    expect(fab().getAttribute("aria-label")).toBe("Stop, all projects: the recap is playing");
  });

  it("inside a project, one tap narrows it to that project, and both buttons say which they cover", async () => {
    vi.mocked(unlockedPlayer).mockReturnValue(player() as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockResolvedValue(new Blob(["voice"]));
    const source = createFixtureSource({ latencyMs: 0 });
    const title = (await source.portfolio()).projects.find((p) => p.slug === "ppn")!.title;
    await draw(source, "#/p/ppn");
    expect(fab().textContent).toContain("all projects");
    expect(narrow()?.textContent).toBe(`Just ${title}`);
    await act(async () => narrow()!.click());
    for (let i = 0; i < 3; i++) await tick();
    expect(sent).toEqual([["ppn", CATCH_UP_WORDS]]);
    expect(fab().textContent).toContain(title);
    expect(fab().getAttribute("aria-label")).toBe(`Stop, ${title}: the recap is playing`);
  });

  it("shows the words and says so when Arcadia's voice can't be reached", async () => {
    vi.mocked(unlockedPlayer).mockReturnValue(player() as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockResolvedValue(null);
    await draw(createFixtureSource({ latencyMs: 0 }), "#/");
    await act(async () => fab().click());
    for (let i = 0; i < 3; i++) await tick();
    expect(document.querySelector(".catchup-note")?.textContent).toContain(VOICE_UNREACHABLE);
    const words = document.querySelector(".catchup-text");
    expect(words?.getAttribute("aria-label")).toBe("Recap of all projects");
    expect(words?.textContent).toContain("Needs you: Merge PR 42 on Number Trek.");
  });
});

describe("today's brief, heard", () => {
  it("plays in Arcadia's voice on this device, not the device's own", async () => {
    const audio = player();
    vi.mocked(unlockedPlayer).mockReturnValue(audio as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockResolvedValue(new Blob(["voice"]));
    const source = createFixtureSource({ latencyMs: 0, now: () => FIXTURE_NOW });
    const brief = await source.brief!();
    await draw(source, "#/brief");
    const hear = [...document.querySelectorAll<HTMLButtonElement>(".brief-actions button")].find((b) => b.textContent?.includes("Hear it"))!;
    await act(async () => hear.click());
    for (let i = 0; i < 3; i++) await tick();
    expect(vi.mocked(hostVoice).mock.calls[0][0]).toContain(brief.lines.join(" "));
    expect(audio.play).toHaveBeenCalled();
    expect(spoken).toEqual([]);
    expect(hear.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps its words on screen and says Arcadia's voice can't be reached, then the device reads it", async () => {
    vi.mocked(unlockedPlayer).mockReturnValue(player() as unknown as HTMLAudioElement);
    vi.mocked(hostVoice).mockRejectedValue(new Error("the speech route is down"));
    const source = createFixtureSource({ latencyMs: 0, now: () => FIXTURE_NOW });
    const brief = await source.brief!();
    await draw(source, "#/brief");
    const hear = [...document.querySelectorAll<HTMLButtonElement>(".brief-actions button")].find((b) => b.textContent?.includes("Hear it"))!;
    await act(async () => hear.click());
    for (let i = 0; i < 3; i++) await tick();
    expect(document.querySelector(".brief-voice-note")?.textContent).toContain(VOICE_UNREACHABLE);
    expect(document.querySelector(".brief-voice-note")?.textContent).toContain("the speech route is down");
    expect(document.querySelector(".brief-lines")?.textContent).toBe(brief.lines.join(""));
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toContain(brief.lines.join(" "));
  });
});
