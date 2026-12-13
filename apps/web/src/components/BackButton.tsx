import type { Portfolio } from "../contract/operator.ts";
import { usePlace, type Place } from "../client/router.ts";
import { useRead } from "../client/data.tsx";
import { backTarget, goBack, placeName, showsBack, useTrail } from "../client/back.ts";

/** "Back to <place>", for the button's name. Pure, for tests. */
export function backLabel(trail: readonly string[], portfolio: Portfolio | null): { target: Place; label: string } {
  const target = backTarget(trail);
  const titleOf = (slug: string) => portfolio?.projects.find((p) => p.slug === slug)?.title;
  return { target, label: `Back to ${placeName(target, titleOf)}` };
}

/**
 * The header's Back: always the first thing in the header, on every place
 * but the Portfolio. It returns to the place the operator came from, or to
 * the Portfolio when this tab has no earlier place. A real button (keyboard,
 * VoiceOver), at least 44 points square. A routed sheet draws it at its own
 * top-left too, because on a phone the sheet covers the header and, being
 * modal, hides it from VoiceOver.
 */
export function BackButton({ place, portfolio, trail: given }: { place: Place; portfolio: Portfolio | null; trail?: readonly string[] }) {
  const live = useTrail();
  if (!showsBack(place)) return null;
  const { target, label } = backLabel(given ?? live, portfolio);
  return (
    <button type="button" className="btn btn-quiet back-button" aria-label={label} title={label} onClick={() => goBack(target)}>
      <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="back-word" aria-hidden="true">
        Back
      </span>
    </button>
  );
}

/** Back for a routed sheet's top-left: the same button, reading the place and the Portfolio itself. */
export function SheetBack() {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  return <BackButton place={place} portfolio={portfolio.data ?? null} />;
}
