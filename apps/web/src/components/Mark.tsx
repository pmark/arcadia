import { createContext, useContext, useState, type ReactNode } from "react";
import type { Brand } from "../contract/operator.ts";
import type { GlyphSize } from "./StatusGlyph.tsx";

/**
 * Each Project's own app icon address by slug (ProjectSummary.icon), read
 * once from the portfolio for every Mark on the page. ProjectIcons in App.tsx
 * provides it.
 */
export const ProjectIconContext = createContext<ReadonlyMap<string, string>>(new Map());

export function ProjectIconProvider({ icons, children }: { icons: ReadonlyMap<string, string>; children: ReactNode }) {
  return <ProjectIconContext.Provider value={icons}>{children}</ProjectIconContext.Provider>;
}

/**
 * A portfolio's or Project's brand mark (DESIGN.md §4): reads in one colour.
 * With the Project's own app icon (`icon`, or the one known for `project`),
 * the icon shows in the same box once it has loaded; until then, and for
 * good if it fails to load, the drawn mark stays, so there is never a broken
 * image or a change of size.
 */
export function Mark({
  brand,
  size = "lg",
  fallback,
  decorative = false,
  project,
  icon
}: {
  brand: Brand | null;
  size?: GlyphSize;
  fallback: string;
  decorative?: boolean;
  /** The Project's slug, to find its icon; omit for a portfolio's mark. */
  project?: string | null;
  /** The icon's address itself, when the caller has it (null: none). Wins over `project`. */
  icon?: string | null;
}) {
  const known = useContext(ProjectIconContext);
  const src = icon !== undefined ? icon : project ? (known.get(project) ?? null) : null;
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const name = brand?.name || fallback;
  // Beside the project's name already spoken, the mark is for the eye only.
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": name };
  const tryIcon = !!src && failed !== src;
  const state = tryIcon ? (loaded === src ? "shown" : "loading") : undefined;
  const drawn = !brand ? (
    fallback.slice(0, 1).toUpperCase()
  ) : brand.mark.kind === "emoji" ? (
    brand.mark.value
  ) : (
    <svg viewBox="0 0 24 24" width="70%" height="70%" aria-hidden="true">
      <path d={brand.mark.d} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
  return (
    <span className={`mark sz-${size}`} data-icon={state} {...a11y}>
      {tryIcon ? <span className="mark-drawn">{drawn}</span> : drawn}
      {tryIcon && (
        // The span carries the name; the picture itself says nothing more.
        <img
          key={src}
          className="mark-icon"
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
        />
      )}
    </span>
  );
}
