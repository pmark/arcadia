/** Browser side of Your site (src/contract/labSite.ts, server/labSite.ts). */
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LAB_SITE_PATH, LAYOUT_NAME, pageIdFrom, type LabSiteView, type SiteChange, type SiteChangeReport, type SitePage } from "../contract/labSite.ts";

export interface LabSiteClient {
  /** Opens Your site: a Lab made earlier is brought up to date first. */
  open(): Promise<LabSiteView>;
  change(change: SiteChange): Promise<SiteChangeReport>;
}

export function httpLabSite(base = ""): LabSiteClient {
  const post = async <T,>(input: unknown): Promise<T> => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${LAB_SITE_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const json = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  };
  return { open: () => post<LabSiteView>({}), change: (c) => post<SiteChangeReport>(c) };
}

/** A small site for the app on fixtures (no host). Changes stay in the page. */
export function fixtureLabSite(): LabSiteClient {
  let view: LabSiteView = {
    pages: [
      { id: "front", title: "Front page", layout: "front", pieces: 2 },
      { id: "games", title: "Games", layout: "gallery", pieces: 1 }
    ],
    pieces: [
      { id: "hello", kind: "experiment", title: "Hello, Lab", shown: true, embed: true, status: "live", cover: null },
      { id: "kite-flyer", kind: "experiment", title: "Kite flyer", shown: true, embed: false, status: "up", cover: null },
      { id: "tide-clock", kind: "experiment", title: "Tide clock", shown: false, embed: true, status: "you", cover: null }
    ],
    pending: 2,
    risk: null,
    did: []
  };
  const said = (line: string): SiteChangeReport => ({ did: [`${line} (on fixtures, only in this page)`], view });
  const page = (id: string, f: (p: SitePage) => SitePage) => (view = { ...view, pending: view.pending + 1, pages: view.pages.map((p) => (p.id === id ? f(p) : p)) });
  return {
    open: async () => view,
    async change(c) {
      if (c.op === "show" || c.op === "embed")
        view = { ...view, pending: view.pending + 1, pieces: view.pieces.map((p) => (p.id !== c.piece ? p : c.op === "show" ? { ...p, shown: c.shown, status: c.shown ? "up" : "you" } : { ...p, embed: c.embed })) };
      else if (c.op === "add-page") view = { ...view, pending: view.pending + 1, pages: [...view.pages, { id: pageIdFrom(c.title), title: c.title, layout: c.layout, pieces: 0 }] };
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
      }
      return said(c.op === "layout" ? `Now a ${LAYOUT_NAME[c.layout].toLowerCase()}.` : "Saved.");
    }
  };
}
