/** Demo data for the releases view (views/Releases.tsx): this week's releases, four weeks before, and finished work still waiting. */
import type { ReleasesView } from "../contract/operator.ts";

function shift(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function fixtureReleases(today: string): ReleasesView {
  const products = (trek: ReleasesView["weeks"][number]["products"][number]["releases"], ppn: ReleasesView["weeks"][number]["products"][number]["releases"] = []) => [
    { slug: "ppn", title: "Private Practice Now", releases: ppn },
    { slug: "trek", title: "Number Trek", releases: trek }
  ];
  const weeks = Array.from({ length: 5 }, (_, i) => ({ from: shift(today, -7 * i - 6), to: shift(today, -7 * i) }));
  return {
    timeZone: "America/Los_Angeles",
    weeks: [
      { ...weeks[0], count: 2, products: products(
        [{ version: "1.4", channel: "app-store:com.example.numbertrek", link: "https://apps.apple.com/app/id1", firstUsableAt: `${shift(today, -2)}T17:00:00Z`, changes: "Daily trek and calmer sounds." }],
        [{ version: "c41f9e", channel: "site:https://ppn.example.com/", link: "https://ppn.example.com/", firstUsableAt: `${shift(today, -4)}T19:30:00Z`, changes: "b7a2d0 → c41f9e" }]) },
      { ...weeks[1], count: 0, products: products([]) },
      { ...weeks[2], count: 1, products: products([{ version: "1.3", channel: "app-store:com.example.numbertrek", link: "https://apps.apple.com/app/id1", firstUsableAt: `${shift(today, -15)}T18:00:00Z`, changes: "Bug fixes." }]) },
      { ...weeks[3], count: 0, products: products([]) },
      { ...weeks[4], count: 0, products: products([]) }
    ],
    notTracked: [{ slug: "midi", title: "MIDI Opener" }],
    unread: [],
    waiting: [
      { project: "ppn", product: "Private Practice Now", title: "Intake form saves drafts", waitsOn: "operator", why: "Its deploy hasn't been launched.", since: `${shift(today, -1)}T22:10:00Z`, step: "DEPLOY-INTAKE", link: "https://github.com/example/ppn/pull/41" },
      { project: "trek", product: "Number Trek", title: "Version 1.5", waitsOn: "outside", why: "Sent to the App Store; Apple's public listing doesn't show it yet (in review).", since: `${shift(today, -1)}T16:00:00Z`, step: "DEPLOY-TREK15", link: null }
    ]
  };
}
