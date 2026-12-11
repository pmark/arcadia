/**
 * Invented pictures for the fixture cards: three made-up site icons, drawn
 * here so the fixture needs no files. Nothing here is a real project's mark.
 */
export const FIXTURE_ARTIFACTS: Record<string, string> = {
  "harbor.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1d3557"/><circle cx="32" cy="28" r="12" fill="#f4a261"/><path d="M10 44c7-5 15 5 22 0s15 5 22 0" fill="none" stroke="#a8dadc" stroke-width="5" stroke-linecap="round"/></svg>',
  "meadow.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#f6f1e7"/><path d="M32 52V26" stroke="#3d5a40" stroke-width="5" stroke-linecap="round"/><path d="M32 34c-10 0-15-6-15-14 9 0 15 5 15 14z" fill="#3d5a40"/><path d="M32 28c0-8 6-13 14-13 0 8-5 13-14 13z" fill="#7aa874"/></svg>',
  "lantern.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3b2a2a"/><path d="M22 18h20l-4 30H26z" fill="#ffd166"/><rect x="26" y="12" width="12" height="6" rx="2" fill="#f6e7d7"/><rect x="24" y="48" width="16" height="5" rx="2" fill="#f6e7d7"/></svg>'
};

export function fixtureArtifactDataUrl(file: string): string | null {
  const svg = FIXTURE_ARTIFACTS[file];
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
}
