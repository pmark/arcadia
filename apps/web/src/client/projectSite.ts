/** Browser side of a Project's Site view (src/contract/projectSite.ts, server/publishing/projectSite.ts). */
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { PROJECT_SITE_PATH, type ProjectSitePublished, type ProjectSiteSettings, type ProjectSiteView } from "../contract/projectSite.ts";

export interface ProjectSiteClient {
  open(project: string): Promise<ProjectSiteView>;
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
      guess: { build: "npm ci && npm run build", out: "dist", worker: project, address: "", notes: ["On sample data nothing is read from a checkout; the host fills this in."] }
    };
    views.set(project, made);
    return made;
  };
  const host = () => Promise.reject(new Error("Building and publishing a site need the host; on sample data only the setup works, in this page."));
  return {
    open: async (project) => of(project),
    async save(project, settings) {
      const next = { ...of(project), settings };
      views.set(project, next);
      return next;
    },
    preview: host,
    publish: host
  };
}
