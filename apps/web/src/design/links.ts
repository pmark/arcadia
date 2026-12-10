/** Names a URL the loop recorded, so a link reads as what it is: "PR 3402", not a URL. */
export function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const pr = /\/pull\/(\d+)/.exec(u.pathname);
    if (u.hostname === "github.com" && pr) return `PR ${pr[1]}`;
    const issue = /\/issues\/(\d+)/.exec(u.pathname);
    if (u.hostname === "github.com" && issue) return `Issue ${issue[1]}`;
    if (u.hostname.endsWith("claude.ai") && u.pathname.includes("/artifact/")) return "Artifact";
    const last = u.pathname.split("/").filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : u.hostname;
  } catch {
    return url.split("/").filter(Boolean).at(-1) ?? url;
  }
}

/** Only web links leave the app; anything else (data:, file:, app schemes) renders as text. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
