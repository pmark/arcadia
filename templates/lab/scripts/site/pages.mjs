// The public site's pages, drawn from site/site.json by scripts/build-site.mjs:
// four layouts (front page, feed, wall, gallery), a page per own piece, the
// feed as Atom (/feed.xml) and the look's stylesheet. Every page is plain HTML
// that reads without JavaScript, with relative links only. A look is data
// (scripts/site/looks/<name>.json): it sets type, colour and shape, and never a
// piece, its size, its place or its words. Operator text is always escaped.
import { readFileSync } from "node:fs";

export const LAYOUTS = ["front", "feed", "wall", "gallery"];
export const SIZES = ["small", "medium", "large"];
export const LOOKS = ["newsprint", "night"];
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TYPE_LABEL = { game: "Games", puzzle: "Puzzles", music: "Music", art: "Art", tool: "Tools", other: "Other" };
const LAYOUT_TITLE = { front: "Front page", feed: "Feed", wall: "Wall", gallery: "Gallery" };

export function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const host = (address) => new URL(address).host;
const here = (href) => href || "./";

/** A shipped look by name, or a look made from words ({ label, base, scheme, colors }) on a shipped look's shape; anything else is newsprint, named. */
export function readLook(name) {
  if (name && typeof name === "object" && !Array.isArray(name)) {
    const { look } = readLook(LOOKS.includes(name.base) ? name.base : "newsprint");
    const colors = { ...look.colors };
    for (const [k, v] of Object.entries(name.colors ?? {})) if (k in colors && COLOR.test(v)) colors[k] = v;
    return { look: { ...look, label: text(name.label) ?? "Made from words", scheme: name.scheme === "dark" ? "dark" : "light", colors, types: undefined } };
  }
  const known = LOOKS.includes(name);
  const look = JSON.parse(readFileSync(new URL(`./looks/${known ? name : "newsprint"}.json`, import.meta.url), "utf8"));
  return { look, problem: name === undefined || known ? undefined : `look "${String(name).slice(0, 40)}" isn't one of ${LOOKS.join(", ")}; newsprint is used` };
}

const COLOR = /^#[0-9a-f]{6}$/i;
const VALUE = /^[a-z0-9.%# -]{1,40}$/i;
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** site.css: the served font, the look's values as custom properties, then the layouts (which read only those properties; the phone app passes its own). */
export function siteCss(look, layouts = readFileSync(new URL("./site.css", import.meta.url), "utf8")) {
  const vars = [];
  for (const [k, v] of Object.entries(look.colors ?? {})) if (COLOR.test(v)) vars.push(`--c-${kebab(k)}: ${v};`);
  for (const [k, v] of Object.entries(look.shape ?? {})) if (VALUE.test(String(v))) vars.push(`--s-${kebab(k)}: ${v};`);
  const types = Object.entries(look.types ?? {})
    .filter(([t, [bg, ink] = []]) => TYPE_LABEL[t] && COLOR.test(bg) && COLOR.test(ink))
    .map(([t, [bg, ink]]) => `.type-${t} { --tile: ${bg}; --tile-ink: ${ink}; }`);
  const scheme = look.scheme === "dark" ? "dark" : "light";
  return `@font-face { font-family: "Public Sans"; src: url("fonts/public-sans.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
:root { color-scheme: ${scheme}; ${vars.join(" ")} }
${types.join("\n")}
${layouts}`;
}

/**
 * The pages in site.json, each with its address and its placed pieces. The first page is the site's front door at /;
 * the rest are /<page>/. A page never takes a name in `taken` (an experiment's, shown or hidden, a piece's or the
 * site's own): it moves to the next free address, named. Places name a piece and a size; a hidden piece keeps its
 * place and is simply not drawn. A page without places shows every shown piece (of its `type`, when it has one), small.
 */
export function readPages(site, shown, taken) {
  const problems = [];
  const byId = new Map(shown.map((p) => [p.id, p]));
  const raw = Array.isArray(site.pages) && site.pages.length ? site.pages : [{ id: "front", layout: "front" }];
  const pages = [];
  const used = new Set(taken);
  for (const [i, page] of raw.entries()) {
    const who = `site.json page ${i + 1}${typeof page?.id === "string" ? ` (${page.id.slice(0, 40)})` : ""}`;
    if (!page || typeof page !== "object" || typeof page.id !== "string" || !NAME.test(page.id)) {
      problems.push(`${who} has no id of small letters, numbers and dashes; skipped`);
      continue;
    }
    if (!LAYOUTS.includes(page.layout)) {
      problems.push(`${who} has layout "${String(page.layout).slice(0, 20)}", not ${LAYOUTS.join(", ")}; skipped`);
      continue;
    }
    // Its folder: the page itself, or for the first page (at /) only its wall filters or gallery stops.
    let id = page.id;
    for (let n = 2; used.has(id); n++) id = `${page.id}-${n}`;
    if (id !== page.id) problems.push(`${who}: "${page.id}" is already an experiment's, a piece's or the site's own name, so the page is at ${id}/`);
    used.add(id);
    const places = Array.isArray(page.places)
      ? page.places.map((p, place) => ({ piece: byId.get(p?.piece), size: SIZES.includes(p?.size) ? p.size : "small", place })).filter((p) => p.piece)
      : shown.filter((p) => !TYPE_LABEL[page.type] || p.type === page.type).map((piece, place) => ({ piece, size: "small", place }));
    pages.push({ id: page.id, layout: page.layout, title: text(page.title) ?? LAYOUT_TITLE[page.layout], path: pages.length ? `${id}/` : "", folder: `${id}/`, places });
  }
  if (pages.length === 0) {
    const fallback = readPages({}, shown, taken);
    return { pages: fallback.pages, problems: [...problems, ...fallback.problems] };
  }
  return { pages, problems };
}

function art(p, up) {
  if (p.cover) return `<img class="art" src="${up}${escape(p.cover)}" alt="" />`;
  if (p.picture) return `<img class="art" src="${escape(p.picture)}" alt="" />`;
  return `<div class="art drawn" aria-hidden="true"><span>${escape(p.title)}</span></div>`;
}
const own = (p, up) => (p.page ? `${up}${p.page}` : p.address);
function acts(p, up) {
  if (p.kind === "experiment") return `<a class="button play" href="${up}${p.play}">Play ${escape(p.title)}</a>`;
  if (p.kind === "link") return `<a class="button" href="${escape(p.address)}">Go to ${escape(host(p.address))}</a>`;
  if (p.kind === "borrowed" && p.site) return `<a class="button" href="${escape(p.address)}">See it on ${escape(host(p.address))}</a>`;
  if (p.kind === "borrowed") return `<a class="button play" href="${escape(p.address)}">Play on ${escape(host(p.address))}</a>`;
  return "";
}
const words = (p) => (p.words ? `<div class="words">${p.words.split(/\r?\n\s*\r?\n/).map((w) => `<p>${escape(w.trim())}</p>`).join("")}</div>` : "");

/**
 * A borrowed piece stays hidden until site.js has read its maker's /lab-site.json and found it still offered; then it
 * runs from the maker's own /embed/<piece>/<size>/ in the place of its picture. Taken down, embedding off or no answer,
 * and every element of it leaves the page, so no gap and no broken frame stays.
 */
const borrow = (p) => (p.kind === "borrowed" && p.site ? ` data-borrow="${escape(p.site)}lab-site.json" data-from="${escape(p.from)}" data-frame="${escape(`${p.site}embed/${p.from}/${p.show}/`)}" data-show="${p.show}" data-by="${escape(p.maker ?? host(p.site))}" hidden` : "");

/** One placed piece: the same card in every layout, carrying its size and place whatever the layout does with them. */
function card({ piece: p, size, place }, up, { long = false, more = "" } = {}) {
  const from = p.kind !== "borrowed" ? "" : p.site ? `<p class="from">From <a href="${escape(p.site)}">${escape(p.maker ?? host(p.site))}</a></p>` : `<p class="from">From ${escape(p.maker ?? host(p.address))}</p>`;
  const line = p.line ? `<p class="line">${escape(p.line)}</p>` : "";
  const act = acts(p, up) + more;
  return `      <article class="piece size-${size} type-${p.type} kind-${p.kind}" data-piece="${escape(p.id)}" data-size="${size}" data-place="${place}"${borrow(p)}>
        ${art(p, up)}
        ${from}<h2><a href="${escape(own(p, up))}">${escape(p.title)}</a></h2>
        ${line}${long ? words(p) : ""}${act ? `<p class="acts">${act}</p>` : ""}
      </article>`;
}

function document_({ site, pages, current, up, title, layout, body }) {
  const name = text(site.name) ?? "Lab";
  const nav = pages.map((p) => `<a href="${here(up + p.path)}"${p === current ? ' aria-current="page"' : ""}>${escape(p.title)}</a>`).join("\n        ");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(title === name ? name : `${title} · ${name}`)}</title>
    <link rel="stylesheet" href="${up}site.css" />
    <link rel="alternate" type="application/atom+xml" href="${up}feed.xml" title="${escape(name)}" />
    <script src="${up}site.js" defer></script>
  </head>
  <body data-layout="${layout}"${site.hot === false ? "" : ` data-hot="${up}hot.json"`}>
    <header class="top">
      <a class="masthead" href="${here(up)}">${escape(name)}</a>
      <nav class="pages" aria-label="Pages">
        ${nav}
      </nav>
    </header>
    <main id="main">
${body}
    </main>
    <footer class="foot">
      <span>Made in a Lab, with Arcadia</span>
      <a href="${up}feed.xml">Follow by feed reader: /feed.xml</a>
    </footer>
  </body>
</html>
`;
}

/** Newest first: dated pieces by date, then the undated in their places. */
export function feedOrder(places) {
  return [...places].sort((a, b) => (b.piece.date ?? "").localeCompare(a.piece.date ?? "") || a.place - b.place);
}

function layoutBody(page, places, up, extra = {}) {
  const heading = `      <h1 class="page-title">${escape(page.title)}</h1>`;
  if (page.layout === "front") return `      <h1 class="page-title hidden">${escape(page.title)}</h1>\n      <div class="front">\n${places.map((p) => card(p, up)).join("\n")}\n      </div>`;
  if (page.layout === "feed") return `${heading}\n      <div class="feed">\n${feedOrder(places).map((p) => card(p, up, { long: true })).join("\n")}\n      </div>`;
  if (page.layout === "wall") {
    const types = Object.keys(TYPE_LABEL).filter((t) => page.places.some((p) => p.piece.type === t));
    const at = `${up}${page.folder}`;
    const filters = [`<a href="${here(up + page.path)}"${extra.type ? "" : ' aria-current="page"'}>All</a>`, ...types.map((t) => `<a href="${at}${t}/"${extra.type === t ? ' aria-current="page"' : ""}>${TYPE_LABEL[t]}</a>`)];
    return `${heading}\n      <nav class="filters" aria-label="Show only">\n        ${filters.join("\n        ")}\n      </nav>\n      <div class="wall">\n${places.map((p) => card(p, up)).join("\n")}\n      </div>`;
  }
  // gallery: one large, then a strip to browse; each piece has its own stop at /<page>/<piece>/.
  const i = Math.max(0, places.findIndex((p) => p.piece.id === extra.piece));
  const stop = (p) => `${up}${page.folder}${p.piece.id}/`;
  const big = places[i];
  if (!big) return `${heading}\n      <p>Nothing here yet.</p>`;
  const steps = [i > 0 ? `<a class="quiet" href="${stop(places[i - 1])}">Previous</a>` : "", i < places.length - 1 ? `<a class="quiet" href="${stop(places[i + 1])}">Next</a>` : ""].join("");
  // Without its script the page keeps a borrowed piece hidden, so an open stop that is one still links to its maker.
  const plain = borrow(big.piece) ? `\n      <noscript><p><a href="${escape(big.piece.address)}">${escape(big.piece.title)}, on ${escape(host(big.piece.address))}</a></p></noscript>` : "";
  const strip = places.map((p, n) => `<a href="${stop(p)}"${n === i ? ' aria-current="true"' : ""}${borrow(p.piece)}>${art(p.piece, up)}<span>${escape(p.piece.title)}</span></a>`).join("\n        ");
  return `      <h1 class="page-title hidden">${escape(page.title)}</h1>\n      <div class="gallery">\n${card(big, up, { long: true, more: steps })}${plain}\n      </div>\n      <nav class="strip" aria-label="Browse ${escape(page.title)}">\n        ${strip}\n      </nav>`;
}

/** Every page of the site, as { path: html }: each layout page (and its wall filters or gallery stops), and each own piece's page. */
export function renderPages(site, shown, pages) {
  const files = {};
  const doc = (current, depth, title, layout, body) => document_({ site, pages, current, up: "../".repeat(depth), title, layout, body });
  for (const page of pages) {
    const depth = page.path ? 1 : 0;
    const up = "../".repeat(depth);
    files[`${page.path}index.html`] = doc(page, depth, page.title, page.layout, layoutBody(page, page.places, up));
    if (page.layout === "wall")
      for (const t of new Set(page.places.map((p) => p.piece.type)))
        files[`${page.folder}${t}/index.html`] = doc(page, 2, `${page.title}: ${TYPE_LABEL[t]}`, "wall", layoutBody(page, page.places.filter((p) => p.piece.type === t), "../../", { type: t }));
    if (page.layout === "gallery")
      for (const p of page.places) files[`${page.folder}${p.piece.id}/index.html`] = doc(page, 2, p.piece.title, "gallery", layoutBody(page, page.places, "../../", { piece: p.piece.id }));
  }
  for (const p of shown.filter((s) => s.page)) {
    const date = p.date ? `<p class="line"><time datetime="${p.date}">${p.date}</time></p>` : "";
    const act = p.kind === "experiment" ? "" : acts(p, "../");
    const body = `      <article class="own type-${p.type} kind-${p.kind}" data-piece="${escape(p.id)}">
        ${p.kind === "experiment" ? player(p, "../") : art(p, "../")}
        <div>
          <h1>${escape(p.title)}</h1>
          ${p.line && !p.words ? `<p class="line">${escape(p.line)}</p>` : ""}${date}${words(p)}${act ? `<p class="acts">${act}</p>` : ""}
        </div>
      </article>${p.embed ? `\n${putOnYourSite(site, p)}` : ""}`;
    files[`${p.page}index.html`] = doc(null, 1, p.title, "piece", body);
  }
  return files;
}

/** /feed.xml: the feed page's pieces (or every shown piece), newest first, as Atom. Addresses are absolute when site.json has the site's https: address. */
export function atomFeed(site, shown, pages) {
  const feed = pages.find((p) => p.layout === "feed");
  const places = feedOrder(feed ? feed.places : shown.map((piece, place) => ({ piece, size: "small", place })));
  const base = typeof site.address === "string" && /^https:\/\/[^/\s]+/.test(site.address) ? new URL("./", site.address).href : undefined;
  const name = text(site.name) ?? "Lab";
  const newest = places.map((p) => p.piece.date).filter(Boolean).sort().at(-1) ?? "1970-01-01";
  const id = (path) => (base ? new URL(path, base).href : `urn:lab-site:${encodeURIComponent(name.toLowerCase().replace(/\s+/g, "-"))}:${path || "site"}`);
  const entries = places.map(({ piece: p }) => {
    const href = p.page ?? p.address;
    const content = p.words ? `\n    <content type="text">${escape(p.words)}</content>` : p.line ? `\n    <summary type="text">${escape(p.line)}</summary>` : "";
    return `  <entry>
    <title type="text">${escape(p.title)}</title>
    <id>${escape(p.page ? id(p.page) : p.address)}</id>
    <updated>${p.date ?? newest}T00:00:00Z</updated>
    <link rel="alternate" type="text/html" href="${escape(base && p.page ? new URL(href, base).href : href)}" />${content}
  </entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">${escape(name)}</title>
  <id>${escape(id(""))}</id>
  <updated>${newest}T00:00:00Z</updated>
  <author><name>${escape(text(site.maker) ?? name)}</name></author>
  <link rel="self" type="application/atom+xml" href="${base ? `${base}feed.xml` : "feed.xml"}" />
  <link rel="alternate" type="text/html" href="${base ?? "./"}" />
${entries.join("\n")}
</feed>
`;
}

// ---- the four sizes: Play here, Card, Banner, Button ----

/**
 * How each size sits on another site's page, used by /embed.js and by the plain iframe offered beside it.
 * `css` is set on the frame (as !important, so the host page's styles can't change it); the card's and the
 * banner's heights and the button's width follow what the frame reports.
 */
export const EMBED_SIZES = {
  player: { label: "Play here", width: 640, height: 480, css: { display: "block", width: "100%", "max-width": "640px", height: "auto", "aspect-ratio": "4 / 3" } },
  card: { label: "Card", width: 320, height: 420, css: { display: "block", width: "100%", "max-width": "320px", height: "420px" } },
  banner: { label: "Banner", width: 728, height: 120, css: { display: "block", width: "100%", "max-width": "728px", height: "120px" } },
  button: { label: "Button", width: 240, height: 48, css: { display: "inline-block", width: "240px", "max-width": "100%", height: "48px", "vertical-align": "middle" } }
};
export const EMBED_SHOWS = Object.keys(EMBED_SIZES);
const maker = (site) => text(site.maker) ?? text(site.name) ?? "Lab";
const verb = (p) => (p.kind === "experiment" ? "Play" : p.kind === "link" ? "Visit" : "Read");

/** A piece that starts only when pressed: its picture and a Play link that, with JavaScript, puts the piece's shell in its place. */
function player(p, up) {
  return `<figure class="player" data-play="${up}${p.play}" data-title="${escape(p.title)}">
          ${art(p, up)}
          <a class="button play" href="${up}${p.play}" data-press>Play ${escape(p.title)}</a>
        </figure>`;
}

/** The line to paste for `show`, and the plain frame for places that refuse scripts. `base` is the site's https: address, or a stand-in site.js fills. */
export function embedLines(base, id, show) {
  const { width, height } = EMBED_SIZES[show];
  const style = show === "player" ? "width:100%;max-width:640px;height:auto;aspect-ratio:4/3;border:0" : show === "button" ? "max-width:100%;border:0;vertical-align:middle" : "width:100%;border:0";
  return {
    script: `<script src="${base}embed.js" data-piece="${id}" data-show="${show}" async></script>`,
    frame: `<iframe src="${base}embed/${id}/${show}/" title="${id}" width="${width}" height="${height}" style="${style}" allow="autoplay; fullscreen" loading="lazy"></iframe>`
  };
}
export const SITE_STAND_IN = "https://your-site.example/";
const siteBase = (site) => (typeof site.address === "string" && /^https:\/\/[^/\s]+/.test(site.address) ? new URL("./", site.address).href : undefined);

/** "Put it on your site" on a piece's own page: pick a size, see it, copy the line or the plain frame. */
function putOnYourSite(site, p) {
  const base = siteBase(site);
  const sizes = EMBED_SHOWS.map((show) => {
    const lines = embedLines(base ?? SITE_STAND_IN, p.id, show);
    const box = (kind, label) => `<p>${label}</p>
          <pre><code id="put-${show}-${kind}">${escape(lines[kind])}</code></pre>
          <button type="button" class="button" data-copy="put-${show}-${kind}">Copy the ${kind === "script" ? "line" : "iframe"}</button>`;
    return `        <div class="put-size" data-show="${show}">
          <div class="put-see">${embedLines("../", p.id, show).frame.replace(` title="${p.id}"`, ` title="${escape(p.title)}, as ${EMBED_SIZES[show].label.toLowerCase()}"`)}</div>
          ${box("script", "Paste this line where it should show:")}
          ${box("frame", "Or, where scripts aren't allowed, this frame:")}
        </div>`;
  });
  const radios = EMBED_SHOWS.map((show, i) => `<label><input type="radio" name="put-show" value="${show}"${i ? "" : " checked"} /> ${EMBED_SIZES[show].label}</label>`).join("\n          ");
  return `      <section class="put" aria-labelledby="put-title"${base ? "" : ` data-stand-in="${SITE_STAND_IN}"`}>
        <h2 id="put-title">Put it on your site</h2>
        <fieldset class="put-sizes">
          <legend>Size</legend>
          ${radios}
        </fieldset>
${sizes.join("\n")}
      </section>`;
}

/** /embed/<piece>/<show>/: one piece at one size, for a frame on any site. Links open on the maker's site, in a new tab. */
export function embedPage(site, p, show) {
  const up = "../../../";
  const by = `<p class="by">By <a href="${up}">${escape(maker(site))}</a></p>`;
  let body;
  if (show === "player") body = p.kind === "experiment" ? `${player(p, up)}\n        <p class="by"><a href="${up}${p.page}">${escape(p.title)}</a> by <a href="${up}">${escape(maker(site))}</a></p>` : `${card({ piece: p, size: "large", place: 0 }, up, { long: true })}\n        ${by}`;
  else if (show === "card") body = `${card({ piece: p, size: "small", place: 0 }, up)}\n        ${by}`;
  else if (show === "banner")
    body = `<article class="banner type-${p.type} kind-${p.kind}" data-piece="${escape(p.id)}">
          ${art(p, up)}
          <div><h2>${escape(p.title)}</h2>${by}</div>
          <a class="button${p.kind === "experiment" ? " play" : ""}" href="${escape(p.kind === "experiment" ? `${up}${p.play}` : p.kind === "link" ? p.address : `${up}${p.page}`)}" aria-label="${verb(p)} ${escape(p.title)}">${verb(p)}</a>
        </article>`;
  else body = `<a class="button${p.kind === "experiment" ? " play" : ""}" href="${up}${p.page}" title="${escape(p.title)} by ${escape(maker(site))}">${verb(p)} ${escape(p.title)}</a>`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(p.title)} · ${escape(maker(site))}</title>
    <base target="_blank" />
    <link rel="stylesheet" href="${up}site.css" />
    <script src="${up}site.js" defer></script>
  </head>
  <body data-layout="embed" data-show="${show}" data-title="${escape(p.title)}">
    <main class="embed embed-${show}">
        ${body}
    </main>
  </body>
</html>
`;
}
