/** Browser side of a Project's Site view (src/contract/projectSite.ts, server/publishing/projectSite.ts). */
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { PROJECT_SITE_PATH, type ProjectPiecesView, type ProjectSitePublished, type ProjectSiteSettings, type ProjectSiteView } from "../contract/projectSite.ts";
import type { SiteChange, SiteChangeReport } from "../contract/labSite.ts";

export interface ProjectSiteClient {
  open(project: string): Promise<ProjectSiteView>;
  pieces?(project: string): Promise<ProjectPiecesView>;
  changePieces?(project: string, change: SiteChange): Promise<SiteChangeReport>;
  resetPieces?(project: string): Promise<ProjectPiecesView>;
  save(project: string, settings: ProjectSiteSettings): Promise<ProjectSiteView>;
  /** Builds merged main in a clean copy on the host and keeps it as the preview. */
  preview(project: string): Promise<ProjectSiteView>;
  /** Sends that exact preview: `press` is the one the preview carries. */
  publish(project: string, build: string, press: string): Promise<ProjectSitePublished>;
}

export function httpProjectSite(base = ""): ProjectSiteClient {
  const post = async <T,>(input: unknown): Promise<T> => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${PROJECT_SITE_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const json = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  };
  return {
    open: (project) => post<ProjectSiteView>({ op: "open", project }),
    pieces: (project) => post<ProjectPiecesView>({ op: "open-pieces", project }),
    changePieces: (project, change) => post<SiteChangeReport>({ op: "change-pieces", project, change }),
    resetPieces: (project) => post<ProjectPiecesView>({ op: "reset-pieces", project }),
    save: (project, settings) => post<ProjectSiteView>({ op: "save", project, settings }),
    preview: (project) => post<ProjectSiteView>({ op: "preview", project }),
    publish: (project, build, press) => post<ProjectSitePublished>({ op: "publish", project, build, press })
  };
}

/** On sample data (no host): the setup works in the page; building and publishing need the host. */
export function fixtureProjectSite(): ProjectSiteClient {
  const views = new Map<string, ProjectSiteView>();
  const of = (project: string): ProjectSiteView => {
    const kept = views.get(project);
    if (kept) return kept;
    const made: ProjectSiteView = {
      project, title: project, settings: null, ownConfig: null, live: null, preview: null, sending: false,
      counting: { choice: null, label: "Needs a choice", words: "Choose one: counted, counted elsewhere, or not counted with a reason. Publish waits for it.", report: null, step: null, guess: { config: null, siteTag: null, token: null, hosts: [] } },
      guess: { build: "npm ci && npm run build", out: "dist", worker: project, address: "", notes: ["On sample data nothing is read from a checkout; the host fills this in."] }
    };
    views.set(project, made);
    return made;
  };
  const host = () => Promise.reject(new Error("Building and publishing a site need the host; on sample data only the setup works, in this page."));
  return {
    open: async (project) => of(project),
    async save(project, settings) {
      const before = of(project);
      const c = settings.counting;
      // On sample data the page says what the host would: the choice, and for counted that the daily report counts it.
      const counting = !c ? before.counting : c.choice === "counted"
        ? { ...before.counting, choice: c.choice, label: "Visits are counted", words: "With Cloudflare Web Analytics. On sample data nothing is written to a daily report.", report: null, step: c.token && c.siteTag ? null : before.counting.step }
        : { ...before.counting, choice: c.choice, label: c.choice === "counted-elsewhere" ? "Counted elsewhere" : "Not counted", words: (c.where ?? c.reason ?? "").trim(), report: null };
      const next = { ...before, settings, counting };
      views.set(project, next);
      return next;
    },
    preview: host,
    publish: host
  };
}
