/**
 * A link that leaves the Operator app: an experiment, a share link, a preview
 * or a project's running site. It opens in a new tab with rel="noopener", so
 * the app stays where it was, and its name says so for screen readers.
 * Links that move around inside the app (rooms, threads, Settings) are plain
 * anchors and keep the same tab.
 */
import type { ReactNode } from "react";

export const NEW_TAB_WORDS = "opens in a new tab";

/** An accessible name that says the link opens a new tab: "Share link for Tide clock, opens in a new tab". */
export const newTabLabel = (name: string) => `${name}, ${NEW_TAB_WORDS}`;

export function NewTabLink({ href, className, label, noReferrer = false, children }: { href: string; className?: string; label?: string; noReferrer?: boolean; children: ReactNode }) {
  return (
    <a className={className} href={href} target="_blank" rel={noReferrer ? "noopener noreferrer" : "noopener"} aria-label={label ? newTabLabel(label) : undefined}>
      {children}
      {!label && <span className="sr-only"> ({NEW_TAB_WORDS})</span>}
    </a>
  );
}
