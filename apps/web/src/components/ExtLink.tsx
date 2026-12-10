import { linkLabel, safeHref } from "../design/links.ts";

/** A link a worker or record supplied: named, web-only, opened outside the app. */
export function ExtLink({ url, className }: { url: string; className?: string }) {
  const href = safeHref(url);
  if (!href) {
    return (
      <span className={className} title={url}>
        {linkLabel(url)}
      </span>
    );
  }
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      {linkLabel(url)}
    </a>
  );
}
