/**
 * An invented home folder for the New project flow on fixtures. The names are
 * made up; nothing here is anyone's real disk.
 */
import type { FolderEntry, FolderFacts, FolderListing } from "../contract/operator.ts";

export const FIXTURE_HOME = "/Users/you";

export interface FixtureFolder {
  git?: boolean;
  github?: string;
  project?: string;
  theme?: FolderFacts["theme"];
  hasIndex?: boolean;
}

/** Every folder, by path. A folder's children are the paths one level below it. */
export function fixtureFolders(): Map<string, FixtureFolder> {
  return new Map<string, FixtureFolder>([
    [FIXTURE_HOME, {}],
    [`${FIXTURE_HOME}/Desktop`, {}],
    [`${FIXTURE_HOME}/Documents`, {}],
    [`${FIXTURE_HOME}/Sites`, {}],
    [`${FIXTURE_HOME}/Sites/harbor-cafe`, { git: true, github: "example/harbor-cafe" }],
    [`${FIXTURE_HOME}/Sites/garden-journal`, {}],
    [`${FIXTURE_HOME}/Sites/kite-club.org`, { git: true, hasIndex: true, theme: { accent: "#3a6fd8", mark: "🪁", name: "Kite Club" } }],
    [`${FIXTURE_HOME}/Code`, {}],
    [`${FIXTURE_HOME}/Code/tide-tables`, { git: true }],
    [`${FIXTURE_HOME}/Code/pixel-pets`, { git: true, github: "example/pixel-pets" }]
  ]);
}

function titleOf(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => (/[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

function slugOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63) || "project";
}

const shown = (p: string) => (p === FIXTURE_HOME ? "~" : p.startsWith(`${FIXTURE_HOME}/`) ? `~${p.slice(FIXTURE_HOME.length)}` : p);

export function fixtureResolve(folders: Map<string, FixtureFolder>, input?: string): string | null {
  const raw = (input ?? "").trim().replace(/\/+$/, "");
  if (!raw) return FIXTURE_HOME;
  const full = raw === "~" ? FIXTURE_HOME : raw.startsWith("~/") ? `${FIXTURE_HOME}/${raw.slice(2)}` : raw.startsWith("/") ? raw : `${FIXTURE_HOME}/${raw}`;
  return folders.has(full) ? full : null;
}

export function fixtureFacts(folders: Map<string, FixtureFolder>, full: string, projectTitle: (slug: string) => string): FolderFacts {
  const f = folders.get(full) ?? {};
  const name = full.split("/").pop() || full;
  return {
    path: full,
    shown: shown(full),
    name,
    git: { repo: !!f.git, github: f.github ?? null, remote: null },
    project: f.project ? { slug: f.project, title: projectTitle(f.project) } : null,
    theme: f.theme ?? null,
    hasIndex: !!f.hasIndex,
    suggestion: { title: titleOf(name), slug: slugOf(name) }
  };
}

export function fixtureListing(folders: Map<string, FixtureFolder>, full: string, projectTitle: (slug: string) => string): FolderListing {
  const children: FolderEntry[] = [...folders.entries()]
    .filter(([p]) => p.startsWith(`${full}/`) && !p.slice(full.length + 1).includes("/"))
    .map(([p, f]) => ({ name: p.slice(full.length + 1), path: p, git: !!f.git, project: f.project ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    root: FIXTURE_HOME,
    rootShown: "~",
    folder: fixtureFacts(folders, full, projectTitle),
    parent: full === FIXTURE_HOME ? null : full.slice(0, full.lastIndexOf("/")),
    folders: children,
    truncated: false
  };
}
