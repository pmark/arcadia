import { publicSiteProblem, type SiteReader } from "./releases.js";

export interface CustomerPage {
  label: string;
  url: string;
  text?: string;
  link?: string;
  /** The registered domain, only for sites this operator can renew. */
  domain?: string;
}

export function customerPagesProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > 10) return "Customer pages must be a list of at most ten pages.";
  const seen = new Set<string>();
  for (const page of value as CustomerPage[]) {
    if (!page || typeof page.label !== "string" || !page.label.trim() || page.label.length > 80
      || typeof page.url !== "string" || page.url.length > 500 || publicSiteProblem(page.url)) {
      return "Each customer page needs a short label and a public HTTPS address.";
    }
    if (page.text !== undefined && (typeof page.text !== "string" || !page.text.trim() || page.text.length > 200)) return "Expected page text must be 1 to 200 characters.";
    if (page.link !== undefined && (typeof page.link !== "string" || page.link.length > 500 || publicSiteProblem(page.link))) return "An expected link must be a public HTTPS address.";
    if (page.text === undefined && page.link === undefined) return "Each customer page needs expected text or a link.";
    if (page.domain !== undefined) {
      const host = new URL(page.url).hostname;
      if (typeof page.domain !== "string" || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(page.domain)
        || (host !== page.domain && !host.endsWith(`.${page.domain}`))) return "The renewal domain must be the page's registered domain.";
    }
    const url = new URL(page.url);
    url.hash = "";
    if (seen.has(url.href)) return `Customer page ${url.href} is listed twice.`;
    seen.add(url.href);
  }
  return null;
}

const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, key: string) => {
  if (!key.startsWith("#")) return entities[key] ?? whole;
  const point = key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
});
const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Check what the GET returned. Links are compared as data and never followed. */
export function customerPageProblem(page: CustomerPage, response: Awaited<ReturnType<SiteReader>>): string | null {
  const html = response.body.replace(/<!--[\s\S]*?-->|<(script|style|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (page.text && !normalize(decode(html.replace(/<[^>]*>/g, " "))).includes(normalize(page.text))) {
    return `Expected text is missing: ${page.text}`;
  }
  if (page.link) {
    const expected = new URL(page.link).href;
    for (const anchor of html.matchAll(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
      // Tokenize attributes so a data attribute or quoted value can't stand in for href.
      for (const [, name, quoted, single, bare] of anchor[0].slice(2, -1).matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) {
        if (name.toLowerCase() !== "href") continue;
        const href = quoted ?? single ?? bare;
        if (href !== undefined && URL.canParse(decode(href), response.url ?? page.url)
          && new URL(decode(href), response.url ?? page.url).href === expected) return null;
        break;
      }
    }
    return `Expected link is missing: ${page.link}`;
  }
  return null;
}
