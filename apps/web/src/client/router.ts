/**
 * Places (DESIGN.md §6.2) as hash routes, so the app works from a file, the
 * host or a Capacitor shell with no server routing.
 *   #/                         portfolio
 *   #/p/:slug                  Project (conversation + map)
 *   #/p/:slug/:tab             map | docs | crew
 *   #/p/:slug/task/:id         task sheet over the Project
 *   #/p/:slug/plan/:id         plan sheet
 *   #/p/:slug/proposal/:id     proposal sheet
 *   #/p/:slug/doc/:path        doc sheet (path URI-encoded)
 *   #/remote                   the phone's remote for the big screen (voice preview)
 */
import { useEffect, useState } from "react";

export type Tab = "map" | "docs" | "crew";
export type Sheet = { kind: "task" | "plan" | "proposal" | "doc"; id: string } | null;
export type Place = { name: "portfolio" } | { name: "remote" } | { name: "project"; slug: string; tab: Tab; sheet: Sheet };

export function parse(hash: string): Place {
  let parts: string[];
  try {
    parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { name: "portfolio" };
  }
  if (parts[0] === "remote" && parts.length === 1) return { name: "remote" };
  if (parts[0] === "p" && parts[1]) {
    const slug = parts[1];
    const [a, b] = [parts[2], parts[3]];
    if ((a === "task" || a === "plan" || a === "proposal" || a === "doc") && b) {
      return { name: "project", slug, tab: a === "doc" ? "docs" : "map", sheet: { kind: a, id: b } };
    }
    const tab: Tab = a === "docs" || a === "crew" ? a : "map";
    return { name: "project", slug, tab, sheet: null };
  }
  return { name: "portfolio" };
}

export function href(place: Place): string {
  if (place.name === "portfolio") return "#/";
  if (place.name === "remote") return "#/remote";
  const base = `#/p/${encodeURIComponent(place.slug)}`;
  if (place.sheet) return `${base}/${place.sheet.kind}/${encodeURIComponent(place.sheet.id)}`;
  return place.tab === "map" ? base : `${base}/${place.tab}`;
}

export const go = (place: Place) => {
  window.location.hash = href(place).slice(1);
};

export function usePlace(): Place {
  const [place, setPlace] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setPlace(parse(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return place;
}
