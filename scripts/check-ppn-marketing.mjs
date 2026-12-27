import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const facts = JSON.parse(readFileSync(
  new URL("../docs/ppn-discoverability/marketing-facts.json", import.meta.url),
  "utf8",
));

export async function checkMarketing(origin, { fetchPage = fetch, now = new Date() } = {}) {
  const date = now.toISOString().slice(0, 10);
  const failures = [];
  if (date >= facts.reviewOn) failures.push(`Public facts need review (due ${facts.reviewOn})`);

  const results = await Promise.all(facts.pages.map(async ({ path, marker, links = [] }) => {
    const url = new URL(path, origin);
    try {
      const response = await fetchPage(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status !== 200 || !/^text\/html(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
        await response.body?.cancel();
        return `${path} expected 200 HTML, got HTTP ${response.status}`;
      }
      const html = await response.text();
      const targets = [...html.matchAll(/<a\b[^>]*?\s+href\s*=\s*["']([^"']+)["']/gi)]
        .map((match) => match[1]);
      const missing = links.filter((link) => !targets.includes(link));
      if (!html.includes(marker)) return `${path} missing page marker ${marker}`;
      if (missing.length) return `${path} missing link to ${missing.join(", ")}`;
      return null;
    } catch {
      return `${path} request or response read failed`;
    }
  }));
  failures.push(...results.filter(Boolean));

  return {
    checkedAt: now.toISOString(),
    paths: facts.pages.length,
    status: failures.length ? "alert" : "pass",
    failures,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = new URL(process.argv[2] ?? facts.origin);
  if (!["http:", "https:"].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error("Expected an HTTP(S) origin with no credentials, path, query or fragment");
  }
  const result = await checkMarketing(origin);
  console.log(JSON.stringify(result));
  process.exitCode = result.status === "pass" ? 0 : 1;
}
