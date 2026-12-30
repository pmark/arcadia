/** Demo data for a Project's Customers section (views/Usage.tsx). Every number and name is made up. */
import type { ProductUsageView } from "../contract/operator.ts";

function shift(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function fixtureUsage(slug: string, title: string, today: string): ProductUsageView {
  const asOf = shift(today, -1);
  const weeks = (values: (number | null)[], count?: number[]) => values.map((value, i) => ({
    start: shift(today, -7 * (values.length - i)), end: shift(today, -7 * (values.length - i - 1)), value, ...(count ? { count: count[i] } : {})
  }));
  const noStore = { state: "not-connected" as const, why: "Arcadia can't read App Store Connect yet, so no key is asked for. Installs and sales stay unknown until that reader is built." };
  if (slug === "ppn") return { slug, title, live: true, lines: [
    { key: "visitors", label: "Visitors", metric: { state: "measured", source: "The Project's own saved weekly report", asOf, weeks: weeks([118, 131, null, 142]), stale: null, note: "Visits, not people." } },
    { key: "enquiries", label: "Enquiries", metric: { state: "measured", source: "The Project's own saved weekly report", asOf, weeks: weeks([3]), stale: null, note: "Requests the site accepted this week; not every one is a client." } },
    { key: "sales", label: "Sales", metric: { state: "not-connected", why: "None of this product's reports counts sales." } }
  ] };
  if (slug === "midi") return { slug, title, live: true, lines: [
    { key: "installs", label: "Installs", metric: noStore },
    { key: "sales", label: "Sales", metric: noStore },
    { key: "ratings", label: "App Store ratings", metric: { state: "measured", source: "The App Store's public listing", asOf: today, weeks: weeks([4.4, 4.5, 4.5, 4.6], [21, 23, 24, 26]), stale: null, note: "The average of all ratings, with how many there are. Weeks start when Arcadia first read it." } }
  ] };
  if (slug === "numbertrek") return { slug, title, live: true, lines: [
    { key: "visitors", label: "Visitors", metric: { state: "not-connected", why: "The daily site-analytics job hasn't written its report on this Mac yet.", setup: {
      page: "https://dash.cloudflare.com/profile/api-tokens", access: "Custom token, Account · Account Analytics · Read, for the one account",
      keyPlace: "the login Keychain item example.site-analytics", minutes: 5, command: "example-install-daily-report --config /path/sites.json" } } },
    { key: "enquiries", label: "Enquiries", metric: { state: "not-connected", why: "The daily site-analytics job hasn't written its report on this Mac yet." } },
    { key: "installs", label: "Installs", metric: noStore },
    { key: "sales", label: "Sales", metric: { state: "unavailable", source: "Events counted by the site, from the daily site-analytics report", asOf: shift(today, -9), why: "The last daily run failed: no token was available." } },
    { key: "ratings", label: "App Store ratings", metric: { state: "not-connected", why: "No public rating saved yet: the App Store listing shows none for this app, or the health check hasn't read it since this was set up." } }
  ] };
  return { slug, title, live: false, lines: [] };
}
