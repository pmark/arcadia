/**
 * Pictures on the Lab's boxes (components/PictureTray.tsx): offered only when
 * the host holds pictures; a picture added is held and its id is ready to
 * send; a refused one says so and isn't sent; Remove and clear empty the tray.
 */
import "./dom.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const state = vi.hoisted(() => ({ pictures: true, held: 0 }));
vi.mock("../client/data.tsx", () => ({ useOverHttp: () => true, useSource: () => ({ portfolio: () => Promise.resolve({ projects: [] }) }) }));
vi.mock("../client/coordinator.ts", () => ({ useCoordinatorStatus: () => ({ live: true, pictures: state.pictures, known: true }) }));
vi.mock("../client/ask.ts", async (real) => ({
  ...(await real<typeof import("../client/ask.ts")>()),
  holdPicture: async () => ({ id: String(++state.held).padStart(32, "0") })
}));

const { PictureTray, usePictures } = await import("../components/PictureTray.tsx");
type Pictures = ReturnType<typeof usePictures>;

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let p: Pictures | null = null;
function Form() {
  p = usePictures();
  return (
    <form>
      <PictureTray pictures={p} />
    </form>
  );
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

beforeEach(() => {
  state.pictures = true;
  state.held = 0;
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

const png = (name: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: "image/png" });

describe("the Lab's picture tray", () => {
  it("adds, holds, removes and clears pictures, with a name for each control", async () => {
    act(() => root!.render(<Form />));
    expect(document.querySelector("button")?.textContent).toBe("Add a picture");
    act(() => p!.add([png("sketch.png"), new File(["x"], "notes.txt", { type: "text/plain" })]));
    await settle();
    expect(p!.ready).toEqual(["1".padStart(32, "0")]);
    expect(p!.adding).toBe(false);
    const items = [...document.querySelectorAll(".ask-pic")];
    expect(items.map((li) => li.getAttribute("data-state"))).toEqual(["ready", "failed"]);
    expect(items[0].querySelector("img")?.getAttribute("alt")).toBe("Picture 1 of 2: sketch.png");
    expect(items[1].textContent).toContain("Not added");
    act(() => (items[1].querySelector("button") as HTMLButtonElement).click());
    expect(document.querySelectorAll(".ask-pic")).toHaveLength(1);
    act(() => p!.clear());
    expect(document.querySelectorAll(".ask-pic")).toHaveLength(0);
    expect(p!.ready).toEqual([]);
  });

  it("after a send takes out only the pictures that went, keeping one added meanwhile", async () => {
    act(() => root!.render(<Form />));
    act(() => p!.add([png("first.png")]));
    await settle();
    const sent = p!.ready;
    act(() => p!.add([png("meanwhile.png")]));
    await settle();
    act(() => p!.clear(sent));
    expect(p!.tray.map((x) => x.name)).toEqual(["meanwhile.png"]);
  });

  it("takes no more than four at a time", async () => {
    act(() => root!.render(<Form />));
    act(() => p!.add([1, 2, 3, 4, 5].map((n) => png(`${n}.png`))));
    await settle();
    expect(p!.ready).toHaveLength(4);
  });

  it("offers nothing when the host doesn't hold pictures", () => {
    state.pictures = false;
    act(() => root!.render(<Form />));
    expect(document.querySelector(".picture-tray")).toBeNull();
    act(() => p!.add([png("a.png")]));
    expect(p!.tray).toHaveLength(0);
  });
});
