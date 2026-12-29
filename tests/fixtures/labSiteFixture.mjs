// A made-up Lab whose site uses all four layouts and every kind of piece, with
// markup in a title, a post and a link to prove operator text never runs.
// Shared by tests/lab-site-pages.test.ts and tests/e2e/lab-site-pages.spec.ts.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export { WEB_TYPES, listFiles } from "../../templates/lab/scripts/build-site.mjs";

export const MARKUP = `<img src=x onerror="window.__ran=1"><script>window.__ran=1</script>`;
// A 1x1 PNG, for a cover and the maker's picture.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPpfDwAE/gH+7hS2zQAAAABJRU5ErkJggg==", "base64");

export function labSiteFixture({ look = "newsprint", frontLayout = "front" } = {}) {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), "lab-pages-")), "lab");
  const put = (file, body) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  const places = [
    { piece: "rush", size: "large" },
    { piece: "rebus", size: "medium" },
    { piece: "trainer", size: "small" },
    { piece: "words", size: "small" },
    { piece: "shop", size: "small" },
    { piece: "secret", size: "small" },
    { piece: "tide", size: "small" }
  ];
  put(
    "site/site.json",
    JSON.stringify({
      version: 1,
      name: "Juniper's <b>Lab</b>",
      address: "https://lab.example/",
      look,
      pages: [
        { id: "front", layout: frontLayout, title: "Front page", places },
        { id: "feed", layout: "feed" },
        { id: "wall", layout: "wall" },
        { id: "games", layout: "gallery", title: "Games", type: "game" },
        { id: "rebus", layout: "wall", title: "Taken name" }
      ],
      pieces: [
        { id: "rush", shown: true, type: "game", date: "2026-12-10" },
        { id: "rebus", shown: true, type: "puzzle", title: `Rebus ${MARKUP}` },
        { id: "trainer", shown: true, type: "music" },
        { id: "words", kind: "post", shown: true },
        { id: "shop", kind: "link", shown: true, type: "tool", address: "https://shop.example/a?b=1&c=2", title: `My shop ${MARKUP}`, line: `Line ${MARKUP}` },
        { id: "secret", shown: false, type: "game" },
        { id: "tide", kind: "borrowed", shown: true, type: "game", address: "https://maker.example/tide/", site: "https://maker.example/", from: "tide", title: "Tide Clock", maker: "Juniper", picture: "https://maker.example/tide.png" },
        { id: "comet", shown: true, type: "game" }
      ]
    })
  );
  put("site/posts/words.md", `---\ntitle: A post ${MARKUP}\ndate: 2026-12-20\n---\nOnly words, ${MARKUP}.\n\nA second paragraph.\n`);
  put("site/covers/rush.png", PNG);
  for (const [id, title] of [["rush", "Water Level Rush"], ["rebus", "Rebuster"], ["trainer", "Guitar Trainer"], ["secret", "Secret"], ["comet", "Pocket Comet"]]) {
    put(`experiments/${id}/experiment.json`, JSON.stringify({ title, about: `About ${title}.` }));
    put(`experiments/${id}/index.html`, `<!doctype html><title>${title}</title><p>${title}</p>`);
  }
  return dir;
}
