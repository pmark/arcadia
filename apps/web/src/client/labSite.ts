/** Browser side of Your site (src/contract/labSite.ts, server/labSite.ts). */
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LAB_SITE_PATH, LAB_SITE_PREVIEW_PATH, LAB_SITE_PUBLISH_PATH, LAYOUT_NAME, pageIdFrom, type BorrowableSite, type LabSiteView, type SiteChange, type SiteChangeReport, type SiteLook, type SitePage, type SitePiece, type SitePreview, type SitePublished, type SitePublishReview } from "../contract/labSite.ts";

export interface LabSiteClient {
  /** Opens Your site: a Lab made earlier is brought up to date first. */
  open(): Promise<LabSiteView>;
  change(change: SiteChange): Promise<SiteChangeReport>;
  /** Builds what Publish will send and gives its private address and what will change. */
  preview(): Promise<SitePreview>;
  reviewPublish?(address: string, preview?: string): Promise<SitePublishReview>;
  confirmPublish?(confirmation: string): Promise<SitePublished>;
}

export function httpLabSite(base = ""): LabSiteClient {
  const post = async <T,>(input: unknown, path = LAB_SITE_PATH): Promise<T> => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const json = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  };
  return {
    open: () => post<LabSiteView>({}),
    change: (c) => post<SiteChangeReport>(c),
    preview: () => post<SitePreview>({}, LAB_SITE_PREVIEW_PATH),
    reviewPublish: (address, preview) => post<SitePublishReview>({ op: "review", address, preview }, LAB_SITE_PUBLISH_PATH),
    confirmPublish: (confirmation) => post<SitePublished>({ op: "confirm", confirmation }, LAB_SITE_PUBLISH_PATH)
  };
}

const NEWSPRINT: SiteLook = { name: "newsprint", label: "Newsprint", scheme: "light", made: false, colors: { paper: "#fbf2e1", ink: "#1c1814", soft: "#4d4338", rule: "#1c1814", accent: "#1530d6", onAccent: "#ffffff", tile: "#fbf2e1", tileInk: "#1c1814", drawn: "#1c1814", drawnInk: "#fbf2e1" } };
const NIGHT: SiteLook = { name: "night", label: "Night", scheme: "dark", made: false, colors: { paper: "#1a1140", ink: "#ffffff", soft: "#d9d3f5", rule: "#3a2f78", accent: "#ffd84a", onAccent: "#1a1140", tile: "#2c2170", tileInk: "#ffffff", drawn: "#ffd84a", drawnInk: "#1a1140" } };
/** Another Arcadia site on fixtures, at OTHER.host; reading any other address finds a plain link. */
const OTHER: { host: string; site: BorrowableSite } = {
  host: "juniper.example",
  site: { address: "https://juniper.example/", name: "Juniper's Lab", maker: "Juniper", pieces: [{ id: "comet", kind: "experiment", type: "game", title: "Pocket Comet", line: "Catch it before it lands.", maker: "Juniper", page: "https://juniper.example/comet/", picture: null }] }
};
const piece = (p: Partial<SitePiece> & Pick<SitePiece, "id" | "title">): SitePiece => ({ kind: "experiment", shown: true, embed: true, status: "up", cover: null, line: null, date: null, address: null, words: null, ...p });

/** A small site for the app on fixtures (no host). Changes stay in the page; Iris and reading addresses need the host. */
export function fixtureLabSite(): LabSiteClient {
  let view: LabSiteView = {
    pages: [
      { id: "front", title: "Front page", layout: "front", pieces: 2, places: [{ piece: "hello", size: "large" }, { piece: "kite-flyer", size: "small" }] },
      { id: "games", title: "Games", layout: "gallery", pieces: 1, places: [{ piece: "hello", size: "small" }] }
    ],
    pieces: [piece({ id: "hello", title: "Hello, Lab", status: "live" }), piece({ id: "kite-flyer", title: "Kite flyer", embed: false }), piece({ id: "tide-clock", title: "Tide clock", shown: false, status: "you" })],
    pending: 2,
    risk: null,
    did: [],
    hot: true,
    look: NEWSPRINT,
    looks: [NEWSPRINT, NIGHT].map(({ name, label }) => ({ name, label })),
    iris: false
  };
  const said = (line: string): SiteChangeReport => ({ did: [`${line} (on fixtures, only in this page)`], view });
  const page = (id: string, f: (p: SitePage) => SitePage) => (view = { ...view, pending: view.pending + 1, pages: view.pages.map((p) => (p.id === id ? f(p) : p)) });
  const pieces = (f: (list: SitePiece[]) => SitePiece[]) => (view = { ...view, pending: view.pending + 1, pieces: f(view.pieces) });
  return {
    open: async () => view,
    // No host builds on fixtures: the list only, from each piece's status.
    preview: async () => ({ href: null, files: 0, left: ["On fixtures nothing is built; the host makes the preview."], changes: { live: true, pages: [], up: view.pieces.filter((p) => p.status === "up").map((p) => p.title), down: view.pieces.filter((p) => p.status === "down").map((p) => p.title) } }),
    async change(c) {
      if (c.op === "show" || c.op === "embed")
        view = { ...view, pending: view.pending + 1, pieces: view.pieces.map((p) => (p.id !== c.piece ? p : c.op === "show" ? { ...p, shown: c.shown, status: c.shown ? "up" : "you" } : { ...p, embed: c.embed })) };
      else if (c.op === "hot") view = { ...view, pending: view.pending + 1, hot: c.hot };
      else if (c.op === "add-page") view = { ...view, pending: view.pending + 1, pages: [...view.pages, { id: pageIdFrom(c.title), title: c.title, layout: c.layout, pieces: 0, places: [] }] };
      else if (c.op === "rename-page") page(c.page, (p) => ({ ...p, title: c.title }));
      else if (c.op === "layout") page(c.page, (p) => ({ ...p, layout: c.layout }));
      else if (c.op === "remove-page") {
        const at = view.pages.findIndex((p) => p.id === c.page);
        const gone = view.pages[at];
        view = { ...view, pages: view.pages.filter((p) => p.id !== c.page) };
        return { ...said(`Took ${gone?.title} off.`), undo: { op: "restore-page", page: { ...gone }, at } };
      } else if (c.op === "restore-page") {
        const p = c.page as unknown as SitePage;
        view = { ...view, pages: [...view.pages.slice(0, c.at), p, ...view.pages.slice(c.at)] };
      } else if (c.op === "arrange") {
        const undo: SiteChange = { op: "arrange", ...(c.places !== undefined ? { page: c.page, places: view.pages.find((p) => p.id === c.page)?.places ?? null } : {}), ...(c.look !== undefined ? { look: view.look.name } : {}) };
        if (c.places !== undefined) page(c.page!, (p) => ({ ...p, places: c.places ?? [], pieces: c.places?.length ?? 0 }));
        if (c.look !== undefined) view = { ...view, look: c.look === "night" ? NIGHT : NEWSPRINT };
        return { ...said("Arranged it."), undo };
      } else if (c.op === "add-post" || c.op === "add-link") {
        const id = pageIdFrom(c.op === "add-post" ? (c.title ?? c.words.slice(0, 30)) : new URL(c.address).hostname);
        const p = c.op === "add-post" ? piece({ id, kind: "post", title: c.title ?? new Date().toISOString().slice(0, 10), date: new Date().toISOString().slice(0, 10), words: c.words }) : piece({ id, kind: "link", title: new URL(c.address).host, address: c.address });
        pieces((l) => [...l, p]);
        return { ...said(`Added ${p.title}.`), undo: { op: "remove-piece", piece: id } };
      } else if (c.op === "read-site") return { did: [], view, found: new URL(c.address).host === OTHER.host ? OTHER.site : null };
      else if (c.op === "borrow") {
        const p = OTHER.site.pieces.find((x) => x.id === c.piece);
        if (!p) throw new Error(`${c.piece} isn't offered.`);
        let id = p.id;
        for (let n = 2; view.pieces.some((x) => x.id === id); n++) id = `${p.id}-${n}`;
        pieces((l) => [...l, piece({ id, kind: "borrowed", title: p.title, line: p.line, address: p.page, maker: OTHER.site.maker })]);
        return { ...said(`Added ${p.title} by ${OTHER.site.maker}.`), undo: { op: "remove-piece", piece: id } };
      } else if (c.op === "edit-post" || c.op === "edit-piece") pieces((l) => l.map((p) => (p.id !== c.piece ? p : c.op === "edit-post" ? { ...p, words: c.words } : { ...p, title: c.title, line: c.line || null })));
      else if (c.op === "remove-piece") pieces((l) => l.filter((p) => p.id !== c.piece));
      else if (c.op === "ask") throw new Error("Iris needs the host; on fixtures your words are kept, and tapping still works.");
      return said(c.op === "layout" ? `Now a ${LAYOUT_NAME[c.layout].toLowerCase()}.` : "Saved.");
    }
  };
}
