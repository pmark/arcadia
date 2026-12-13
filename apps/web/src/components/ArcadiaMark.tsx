/**
 * Arcadia's own mark: an orange dot over an open blue ring (the logo, without
 * the wordmark). With `ping`, a signal goes out from the dot: the chrome's
 * sign that the app is talking to the host. Under reduced motion the signal
 * is one still arc. Colours are `color.mark.*`, never brand tokens, because this
 * is Arcadia's own mark wherever a portfolio sets none.
 */
export function ArcadiaMark({ ping = false, label }: { ping?: boolean; label?: string }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
  return (
    <svg className="arcadia-mark" viewBox="86 86 340 340" width="100%" height="100%" data-ping={ping || undefined} {...a11y}>
      <path className="arcadia-mark-ring" strokeWidth="40" d="M350.9 196.3A124 124 0 1 1 161.1 196.3" />
      <circle className="arcadia-mark-dot" cx="256" cy="152" r="60" />
      {ping && (
        <g className="arcadia-mark-ping" strokeWidth="22">
          <path d="M174 88A104 104 0 0 1 338 88" />
          <path d="M174 88A104 104 0 0 1 338 88" />
        </g>
      )}
    </svg>
  );
}
