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
import { fixtureLabSite } from "../client/labSite.ts";
import type { ProjectSiteLatest, ProjectSitePreview, ProjectSiteView } from "../contract/projectSite.ts";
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
  changes: { first: false, commits: ["0123456 Make the sky red"], more: 0, added: [], changed: ["site.css"], removed: [] }, missing: [], refused: [], tag: null, press: "press-1", ...over
});
const base: ProjectSiteView = {
  project: "rover", title: "Rover", settings: null, ownConfig: "wrangler.toml", live: null, preview: null, sending: false,
  counting: { choice: null, label: "Needs a choice", words: "Choose one: counted, counted elsewhere, or not counted with a reason. Publish waits for it.", report: null, step: null, guess: { config: null, siteTag: null, token: null, hosts: ["rover.example"] } },
  guess: { build: "npm ci && npm run build", out: "dist", worker: "rover", address: "https://rover.example/", notes: ["package.json has a build script."] }
};

it("opens Your site inside its project's Site page and leaves Publish on Site", async () => {
  const client = fake({ ...base, pieces: true, settings: { build: "", out: "public-site", address: "https://rover.example/", must: [] }, preview: preview() });
  const fixture = fixtureLabSite();
  client.pieces = async (project) => {
    expect(project).toBe("rover");
    return { ...await fixture.open(), draft: false };
  };
  client.changePieces = (project, change) => {
    expect(project).toBe("rover");
    return fixture.change(change);
  };
  client.resetPieces = (project) => client.pieces!(project);
  const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
  await render(<ProjectSite slug="rover" client={client} />);
  expect(button("Publish")).toBeTruthy();
  await act(async () => button("Your site").click());
  expect(document.querySelector("h1")!.textContent).toBe("Your site");
  expect(button("Publish")).toBeUndefined();
  expect(document.body.textContent).toContain("Plays this week");
  const toggle = document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Tide clock on your site"]')!;
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => button("Back to Site").click());
  expect(button("Publish")).toBeTruthy();
  expect(client.calls).toEqual([]);
});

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

const publishButton = () => [...document.querySelectorAll<HTMLButtonElement>(".site-now button")].find((b) => b.textContent === "Publish");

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
    const counted = () => document.querySelector<HTMLInputElement>('.site-count-choice input[value="counted"]')!;
    await act(async () => counted().click());
    expect(counted().checked).toBe(true);
    window.location.hash = "#/p/arcadia/site";
    for (let i = 0; i < 6; i++) await tick();
    expect(counted().checked).toBe(false);
  });

  it("sets the site up in five guided steps, filled in from the checkout, and keeps its own Cloudflare config", async () => {
    const client = fake(base);
    await render(<ProjectSite slug="rover" client={client} />);
    expect(document.querySelectorAll(".site-steps > li")).toHaveLength(5);
    expect(document.body.textContent).toContain("This site has its own Cloudflare config, wrangler.toml. Publish uses it as it is");
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".site-steps input")].map((i) => i.value);
    expect(inputs.slice(0, 3)).toEqual(["npm ci && npm run build", "dist", "https://rover.example/"]);
    act(() => [...document.querySelectorAll<HTMLButtonElement>(".site-offers button")].find((b) => b.textContent === "Add the feed")!.click());
    act(() => document.querySelector<HTMLInputElement>('.site-count-choice input[value="counted"]')!.click());
    await tick();
    // Counted asks for the address filter, filled in from the address, and the public token and tag.
    expect(document.querySelector<HTMLInputElement>('input[placeholder="example.com www.example.com"]')!.value).toBe("rover.example");
    expect(document.body.textContent).toContain("Preview adds Cloudflare's tag with it");
    await act(async () => document.querySelector<HTMLFormElement>(".site-setup")!.requestSubmit());
    await tick();
    expect(client.calls).toEqual(["save"]);
    expect(document.querySelector(".site-setup-kept")?.textContent).toContain("The feed");
  });

  it("says on the site's page whether visits are counted, and shows the one step for a new domain's tag", async () => {
    const counting = { ...base.counting, choice: "counted" as const, label: "Visits are counted", words: "With Cloudflare Web Analytics.",
      report: { state: "waiting" as const, words: "rover goes in the daily report's config once its Web Analytics site tag is in its settings." },
      step: { page: "https://dash.cloudflare.com/x/web-analytics", access: "Add rover.example as a site, choose Enable with JS Snippet installation, then open Manage site", keyPlace: "the public token and the site tag go in this site's counting settings", minutes: 5 } };
    await render(<ProjectSite slug="rover" client={fake({ ...base, counting, settings: { build: "", out: ".", address: "https://rover.example/", must: [], counting: { choice: "counted", hosts: ["rover.example"] } } })} />);
    const said = document.querySelector(".site-counting")!.textContent;
    expect(said).toContain("Visits are counted. With Cloudflare Web Analytics.");
    expect(said).toContain("Add rover.example as a site");
    expect(document.querySelector<HTMLAnchorElement>(".site-tag-step a")!.href).toBe("https://dash.cloudflare.com/x/web-analytics");
  });

  it("refuses Publish when counting says so, and says why", async () => {
    const view = { ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, preview: preview({ refused: ["Choose whether this site's visits are counted, in its settings"], press: null }) };
    await render(<ProjectSite slug="rover" client={fake(view)} />);
    expect(document.querySelector('.site-now [role="alert"]')?.textContent).toContain("Choose whether this site's visits are counted");
    expect(document.querySelector(".site-now")!.textContent).toContain("The newest version can't be published yet");
    expect(publishButton()).toBeUndefined();
  });

  it("refuses Publish and says what is missing", async () => {
    const view = { ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, preview: preview({ missing: ["Visitor counting: index.html doesn't contain “count.js”"], press: null }) };
    await render(<ProjectSite slug="rover" client={fake(view)} />);
    const alert = document.querySelector('.site-now [role="alert"]');
    expect(alert?.textContent).toContain("Visitor counting: index.html doesn't contain “count.js”");
    expect(document.querySelector(".site-now")!.textContent).toContain("The newest version can't be published yet");
    expect(publishButton()).toBeUndefined();
  });

  it("shows what changed, and publishes only on a real press of that preview", async () => {
    const client = fake({ ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, preview: preview() });
    await render(<ProjectSite slug="rover" client={client} />);
    expect(document.querySelector(".site-changes")?.textContent).toContain("Make the sky red");
    const button = publishButton()!;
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
    expect(document.body.textContent).toContain("The newest version is live");
    expect(publishButton()).toBeUndefined();
  });

  const latest = (over: Partial<ProjectSiteLatest> = {}): ProjectSiteLatest => ({
    state: "ready", sha: SHA, at: "2026-12-30T09:00:00Z", checkedAt: "2026-12-30T09:01:00Z", liveSha: "f".repeat(40), liveElsewhere: false, liveBehind: 6, previewBehind: 0, why: null, problem: null, ...over
  });
  const set = { ...base, settings: { build: "", out: ".", address: "https://rover.example/", must: [] }, live: { sha: "f".repeat(40), address: "https://rover.example/", at: "2026-12-29T09:00:00Z", buildId: "aaaaaaaaaaaa" } };

  it("says how far behind the live site is, and keeps the settings folded away", async () => {
    await render(<ProjectSite slug="rover" client={fake({ ...set, counting: { ...base.counting, choice: "not-counted", label: "Not counted", words: "No tracking." }, preview: preview(), latest: latest() })} />);
    const card = document.querySelector(".site-now")!.textContent;
    expect(card).toContain("6 changes ready to publish");
    expect(card).toContain("6 changes behind (fffffff");
    expect(card).toContain("The newest (0123456");
    expect(document.querySelector<HTMLDetailsElement>(".site-setup-kept")!.open).toBe(false);
  });

  it("says so when the live site was published outside Operator", async () => {
    await render(<ProjectSite slug="rover" client={fake({ ...set, preview: preview({ changes: { first: false, unknown: true, commits: [], more: 0, added: [], changed: [], removed: [] } }), latest: latest({ liveElsewhere: true, liveSha: null, liveBehind: null }) })} />);
    const card = document.querySelector(".site-now")!.textContent;
    expect(card).toContain("The newest version is ready to publish");
    expect(card).toContain("Published outside Operator, so which version it is can't be told");
  });

  it("asks for a look at a newer version built since the last look, before Publish", async () => {
    const view = { ...set, preview: preview(), latest: latest() };
    const client = fake(view);
    await render(<ProjectSite slug="rover" client={client} />);
    const look = () => [...document.querySelectorAll<HTMLAnchorElement>(".site-now a")].find((a) => a.textContent === "Look at it")!;
    look().addEventListener("click", (event) => event.preventDefault());
    await act(async () => look().click());
    expect(publishButton()).toBeDefined();
    // The card comes back with another build, as it does on a later read or another screen.
    await render(<ProjectSite key="later" slug="rover" client={fake({ ...view, preview: preview({ id: "bbbbbbbbbbbb", press: "press-2" }) })} />);
    expect(document.querySelector(".site-now")!.textContent).toContain("A newer version was built since you looked");
    expect(publishButton()).toBeUndefined();
    look().addEventListener("click", (event) => event.preventDefault());
    await act(async () => look().click());
    expect(publishButton()).toBeDefined();
  });

  it("offers neither a look nor Publish for an older preview while the newest is being built", async () => {
    await render(<ProjectSite slug="rover" client={fake({ ...set, preview: preview(), latest: latest({ state: "building", previewBehind: 5 }) })} />);
    const card = document.querySelector(".site-now")!;
    expect(card.textContent).toContain("Building the newest version");
    expect(card.textContent).toContain("5 changes behind");
    expect(card.querySelector("a")).toBeNull();
    expect(publishButton()).toBeUndefined();
  });

  it("says why the newest version didn't build, and tries again on a press", async () => {
    const client = fake({ ...set, latest: latest({ state: "failed", why: "The site's build failed: no dist", previewBehind: null }) });
    await render(<ProjectSite slug="rover" client={client} />);
    expect(document.querySelector('.site-now [role="alert"]')!.textContent).toContain("no dist");
    await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
    expect(client.calls).toEqual(["preview"]);
  });
});
