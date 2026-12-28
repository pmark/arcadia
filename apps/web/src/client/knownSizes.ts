/**
 * Each project's last measured code size, kept on this device
 * (docs/design/zen/rover-world.md, "The base").
 *
 * The host measures code in the background, so for a while after it starts
 * it knows no size, and every base fell back to its finished steps. The
 * 2026-12-28 check of the real projects found that estimate a stage or two
 * low for all seven, so each base jumped once the measure arrived. Kept here,
 * a base keeps its last measured look until the host measures it again. Only
 * file counts are kept; the next measure replaces them, and a project that
 * leaves the portfolio is forgotten.
 */
import type { ProjectSummary } from "../contract/operator.ts";

export const SIZES_KEY = "arcadia.world.sizes";

export interface SizeStore {
  get(): string | null;
  set(value: string): void;
}

const local: SizeStore = {
  get: () => {
    try {
      return localStorage.getItem(SIZES_KEY);
    } catch {
      return null;
    }
  },
  set: (value) => {
    try {
      localStorage.setItem(SIZES_KEY, value);
    } catch {
      // Storage off: the base goes by its steps until the host measures it.
    }
  }
};

const isParts = (parts: unknown): parts is number[] => Array.isArray(parts) && parts.every((files) => Number.isInteger(files) && files > 0);

function keptSizes(store: SizeStore): Record<string, number[]> {
  try {
    const kept: unknown = JSON.parse(store.get() ?? "{}");
    return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

/**
 * The projects with a size wherever this device saw one measured and the
 * host has none now. An older host, which never measures (`size` absent),
 * is left as it is.
 */
export function withKnownSizes<T extends Pick<ProjectSummary, "slug" | "size">>(projects: readonly T[], store: SizeStore = local): T[] {
  const kept = keptSizes(store);
  const next: Record<string, number[]> = {};
  const out = projects.map((project) => {
    if (project.size) {
      next[project.slug] = [...project.size.parts];
      return project;
    }
    const parts = kept[project.slug];
    if (!isParts(parts)) return project;
    next[project.slug] = parts;
    return project.size === null ? { ...project, size: { parts } } : project;
  });
  const value = JSON.stringify(next);
  if (value !== JSON.stringify(kept)) store.set(value);
  return out;
}
