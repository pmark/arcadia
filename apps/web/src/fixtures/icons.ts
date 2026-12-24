/**
 * The fixture Projects' own app icons (server/projectIcon.ts finds the real
 * ones in each checkout). Number Trek and MIDI Opener have icons, PPN's file
 * is broken (bytes that aren't the PNG they claim), and the rest have none,
 * so every way a room's mark can go is on screen.
 */
export interface FixtureIcon {
  path: string;
  type: string;
  body: string;
}

const NUMBER_TREK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d3f8f"/><stop offset="1" stop-color="#3a7bd5"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><circle cx="48" cy="16" r="5" fill="#ffd54a"/><path d="M8 50 L24 30 L34 42 L42 34 L56 50 Z" fill="#2fbf71"/><text x="22" y="30" font-family="Arial, sans-serif" font-weight="700" font-size="22" fill="#fff">7</text></svg>`;
const NUMBER_TREK_FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1d3f8f"/><text x="9" y="24" font-family="Arial, sans-serif" font-weight="700" font-size="20" fill="#ffd54a">7</text></svg>`;
const MIDI = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#20232b"/><rect x="10" y="16" width="44" height="32" rx="3" fill="#f4f4f4"/><g fill="#20232b"><rect x="18" y="16" width="5" height="19"/><rect x="28" y="16" width="5" height="19"/><rect x="41" y="16" width="5" height="19"/></g><g stroke="#20232b" stroke-width="1"><path d="M21 35 V48 M31 35 V48 M43 35 V48"/></g></svg>`;

export const FIXTURE_ICONS: Record<string, FixtureIcon[]> = {
  numbertrek: [
    { path: "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", type: "image/svg+xml", body: NUMBER_TREK },
    { path: "public/favicon.svg", type: "image/svg+xml", body: NUMBER_TREK_FAVICON }
  ],
  midi: [{ path: "MIDI Opener/Assets.xcassets/AppIcon.appiconset/512.png", type: "image/svg+xml", body: MIDI }],
  // A file that is there but isn't an image: the room keeps its mark.
  ppn: [{ path: "apps/marketing/public/apple-touch-icon.png", type: "image/png", body: "not an image" }]
};

/** A data: address for the icon, for a preview with no server. */
export function fixtureIconDataUrl(icon: FixtureIcon): string {
  return `data:${icon.type};base64,${btoa(icon.body)}`;
}
