/**
 * A Project's Site view (views/ProjectSite.tsx): it opens from the project's own Views, sets the site up in
 * four guided steps, says plainly when Publish is refused, and publishes only on a real press of the exact
 * preview. The host's side is server/publishing/projectSite.test.ts.
 */
import "./dom.ts";
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import { SourceProvider } from "../client/data.tsx";
import { createFixtureSource } from "../fixtures/source.ts";
import type { ProjectSiteClient } from "../client/projectSite.ts";
import type { ProjectSitePreview, ProjectSiteView } from "../contract/projectSite.ts";
import { ProjectSite } from "../views/ProjectSite.tsx";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

async function render(node: React.ReactNode) {
  act(() => root?.unmount());
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root!.render(<SourceProvider source={createFixtureSource()} pollMs={0}>{node}</SourceProvider>);
  });
  for (let i = 0; i < 4; i++) await tick();
}

const SHA = "0123456789abcdef0123456789abcdef01234567";
const preview = (over: Partial<ProjectSitePreview> = {}): ProjectSitePreview => ({
  id: "abcdef012345", sha: SHA, builtAt: "2026-12-30T09:00:00Z", href: "/site-preview/rover/abcdef012345.t/", files: 3,
  changes: { first: false, commits: ["0123456 Make the sky red"], more: 0, added: [], changed: ["site.css"], removed: [] }, missing: [], press: "press-1", ...over
});
const base: ProjectSiteView = {
  project: "rover", title: "Rover", settings: null, ownConfig: "wrangler.toml", live: null, preview: null, sending: false,
  guess: { build: "npm ci && npm run build", out: "dist", worker: "rover", address: "https://rover.example/", notes: ["package.json has a build script."] }
};

function fake(view: ProjectSiteView): ProjectSiteClient & { calls: string[] } {
  let now = view;
  const calls: string[] = [];
  return {
    calls,
    open: async () => now,
    save: async (_p, settings) => (calls.push("save"), (now = { ...now, settings })),
    preview: async () => (calls.push("preview"), (now = { ...now, preview: preview() })),
    publish: async (_p, build, press) => {
      calls.push(`publish ${build} ${press}`);
      now = { ...now, live: { sha: SHA, address: "https://rover.example/", at: "2026-12-30T09:05:00Z", buildId: build }, preview: { ...now.preview!, press: null } };
      return { view: now, said: ["The new version (0123456) answers at https://rover.example/."] };
    }
  };
}

describe("a project's Site", () => {
  it("is one of the project's own Views, not a new main screen", async () => {
    await render(<App />);
    window.location.hash = "#/p/ppn";
    for (let i = 0; i < 6; i++) await tick();
    act(() => document.querySelector<HTMLButtonElement>("button.views-button")!.click());
    expect(document.querySelector('.views-panel a[href="#/p/ppn/site"]')?.textContent?.trim()).toBe("Site");
    window.location.hash = "#/p/ppn/site";
    for (let i = 0; i < 6; i++) await tick();
    expect(document.querySelector(".pane-map .project-site")).not.toBeNull();
  });

  it("sets the site up in four guided steps, filled in from the checkout, and keeps its own Cloudflare config", async () => {
    const client = fake(base);
    await render(<ProjectSite slug="rover" client={client} />);
    expect(document.querySelectorAll(".site-steps > li")).toHaveLength(4);
    expect(document.body.textContent).toContain("This site has its own Cloudflare config, wrangler.toml. Publish uses it as it is");
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".site-steps input")].map((i) => i.value);
    expect(inputs.slice(0, 3)).toEqual(["npm ci && npm run build", "dist", "https://rover.example/"]);
    act(() => [...document.querySelectorAll<HTMLButtonElement>(".site-offers button")].find((b) => b.textContent === "Add the feed")!.click());
    await act(async () => document.querySelector<HTMLFormElement>(".site-setup")!.requestSubmit());
    await tick();
    expect(client.calls).toEqual(["save"]);
    expect(document.querySelector(".site-settings")?.textContent).toContain("The feed");
  });

  it("refuses Publish and says what is missing", async () => {
    const view = { ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, preview: preview({ missing: ["Visitor counting: index.html doesn't contain “count.js”"], press: null }) };
    await render(<ProjectSite slug="rover" client={fake(view)} />);
    const alert = document.querySelector('.site-preview [role="alert"]');
    expect(alert?.textContent).toContain("Publish is refused");
    expect(alert?.textContent).toContain("Visitor counting: index.html doesn't contain “count.js”");
    expect(document.querySelector<HTMLButtonElement>(".site-preview .btn-primary")!.disabled).toBe(true);
  });

  it("shows what changed, and publishes only on a real press of that preview", async () => {
    const client = fake({ ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, preview: preview() });
    await render(<ProjectSite slug="rover" client={client} />);
    expect(document.querySelector(".site-preview")?.textContent).toContain("0123456 Make the sky red");
    const button = document.querySelector<HTMLButtonElement>(".site-preview .btn-primary")!;
    expect(button.textContent).toBe("Publish 0123456");
    // A script's click isn't the operator's press.
    act(() => button.click());
    await tick();
    expect(client.calls).toEqual([]);
    // A real press (isTrusted, which a page can't fake) sends that build with its own press.
    const props = Object.entries(button).find(([key]) => key.startsWith("__reactProps$"))![1] as { onClick: (e: unknown) => void };
    await act(async () => props.onClick({ nativeEvent: { isTrusted: true } }));
    await tick();
    expect(client.calls).toEqual(["publish abcdef012345 press-1"]);
    expect(document.body.textContent).toContain("The new version (0123456) answers at https://rover.example/.");
    expect(document.body.textContent).toContain("This preview's press was used.");
  });
});
