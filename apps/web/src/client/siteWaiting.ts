/** Browser side of the sites with a newer version to look at and publish (src/contract/projectSite.ts SiteWaiting). */
import type { SiteWaiting } from "../contract/projectSite.ts";
import { useRead } from "./data.tsx";
import { href } from "./router.ts";

export type SitesRead = "reading" | "ready" | "failed";

/** Where one tap on a waiting site goes: its preview and Publish, side by side. */
export const siteHref = (slug: string) => href({ name: "project", slug, tab: "site", sheet: null });

const NONE: SiteWaiting[] = [];

/** The waiting sites, read with the home's other reads: no clock of its own. */
export function useSitesWaiting(): { sites: SiteWaiting[]; read: SitesRead } {
  const read = useRead<SiteWaiting[]>("sites:waiting", (s) => s.sitesWaiting?.() ?? Promise.resolve(NONE));
  return { sites: Array.isArray(read.data) ? read.data : NONE, read: read.state === "error" ? "failed" : read.state };
}
