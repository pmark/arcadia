import { settingsFixFor } from "../design/settingsRows.ts";

/** "Change the daily cap ›": a link to the one Settings row that changes what a refusal names (design/settings §5.4). Nothing when it names none. */
export function SettingsFix({ slug, message }: { slug: string; message: string | null | undefined }) {
  const fix = settingsFixFor(slug, message);
  if (!fix) return null;
  return (
    <a className="ref t-small settings-fix" href={fix.href}>
      {fix.label} <span aria-hidden="true">›</span>
    </a>
  );
}
