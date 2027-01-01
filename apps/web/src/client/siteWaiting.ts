/** Browser side of the sites with a newer version to look at and publish (src/contract/projectSite.ts SiteWaiting). */
import { useEffect, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { PROJECT_SITES_WAITING_PATH, type SiteWaiting } from "../contract/projectSite.ts";
import { useOverHttp } from "./data.tsx";
import { href } from "./router.ts";

export type SitesRead = "reading" | "ready" | "failed";

/** Where one tap on a waiting site goes: its preview and Publish, side by side. */
export const siteHref = (slug: string) => href({ name: "project", slug, tab: "site", sheet: null });

async function readSites(): Promise<SiteWaiting[]> {
  const res = await fetch(`${OPERATOR_API_PREFIX}${PROJECT_SITES_WAITING_PATH}`);
  // An older host has no such list.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(res.statusText);
  const json = (await res.json()) as unknown;
  return Array.isArray(json) ? (json as SiteWaiting[]) : [];
}

let sample: SiteWaiting[] = [];
/** An in-browser preview, or a test, can bring sites of its own. */
export const previewSites = (sites: SiteWaiting[]) => void (sample = sites);

/** The waiting sites, read again every half minute while the page is visible. */
export function useSitesWaiting(pollMs = 30_000): { sites: SiteWaiting[]; read: SitesRead } {
  const overHttp = useOverHttp();
  const [sites, setSites] = useState<SiteWaiting[]>(overHttp ? [] : sample);
  const [answered, setAnswered] = useState<SitesRead>(overHttp ? "reading" : "ready");
  useEffect(() => {
    if (!overHttp) return;
    let live = true;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      readSites().then((next) => {
        if (!live) return;
        setSites(next);
        setAnswered("ready");
      }, () => live && setAnswered("failed"));
    };
    ask();
    const timer = setInterval(ask, pollMs);
    document.addEventListener("visibilitychange", ask);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [overHttp, pollMs]);
  return { sites, read: answered };
}
