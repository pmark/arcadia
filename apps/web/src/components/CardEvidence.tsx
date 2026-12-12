import { useEffect, useRef, useState } from "react";
import type { CardArtifact, CardIcon } from "../contract/operator.ts";
import { useSource } from "../client/data.tsx";
import { safeHref } from "../design/links.ts";
import { usePhone } from "../client/ui.ts";

/**
 * What a card is about, shown before its options (DESIGN.md §5: show before
 * you say). Each picture is a figure with alt text, which is what a screen
 * reader or the voice read-back says. Pressing a picture opens it full size.
 */
export function CardEvidence({ cardId, artifacts }: { cardId: string; artifacts: CardArtifact[] }) {
  const source = useSource();
  const url = (file: string) => source.artifactUrl(cardId, file);
  const [open, setOpen] = useState<{ src: string; alt: string } | null>(null);
  return (
    <div className="evidence stack">
      {artifacts.map((artifact, i) => {
        switch (artifact.kind) {
          case "image":
            return (
              <figure key={i} className="evidence-figure">
                <Picture src={url(artifact.file)} alt={artifact.alt} onOpen={setOpen} />
                {artifact.caption && <figcaption className="t-small">{artifact.caption}</figcaption>}
              </figure>
            );
          case "compare":
            return (
              <figure key={i} className="evidence-figure" aria-label={artifact.alt}>
                <div className="evidence-compare">
                  <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
                    <span className="t-label">Before</span>
                    <Picture src={url(artifact.before)} alt={`Before. ${artifact.alt}`} onOpen={setOpen} />
                  </div>
                  <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
                    <span className="t-label">After</span>
                    <Picture src={url(artifact.after)} alt={`After. ${artifact.alt}`} onOpen={setOpen} />
                  </div>
                </div>
                {artifact.caption && <figcaption className="t-small">{artifact.caption}</figcaption>}
              </figure>
            );
          case "icons":
            return <Icons key={i} items={artifact.items} caption={artifact.caption} url={url} onOpen={setOpen} />;
          case "link": {
            const href = safeHref(artifact.url);
            if (!href) {
              return (
                <div key={i} className="evidence-link">
                  <span className="option-label">{artifact.title}</span>
                  {artifact.caption && <span className="t-small">{artifact.caption}</span>}
                </div>
              );
            }
            return (
              <a key={i} className="evidence-link" href={href} target="_blank" rel="noreferrer">
                <span className="option-label">{artifact.title}</span>
                {artifact.caption && <span className="t-small">{artifact.caption}</span>}
              </a>
            );
          }
        }
      })}
      <Viewer picture={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function Picture({ src, alt, onOpen }: { src: string; alt: string; onOpen: (p: { src: string; alt: string }) => void }) {
  return (
    <button type="button" className="evidence-picture" onClick={() => onOpen({ src, alt })} aria-label={`${alt} Open full size.`}>
      <img src={src} alt="" loading="lazy" />
    </button>
  );
}

/**
 * Site and app icons judged where they will live: a browser tab and a
 * bookmark at real size, and a phone home-screen tile, on light and dark.
 */
function Icons({ items, caption, url, onOpen }: { items: CardIcon[]; caption?: string; url: (file: string) => string; onOpen: (p: { src: string; alt: string }) => void }) {
  // A desk shows light and dark side by side; a phone shows one at a time, switched here.
  const [shown, setShown] = useState<"light" | "dark">("light");
  // Only a phone hides the other side; a desk shows (and reads) both, whatever was picked on a phone.
  const phone = usePhone();
  const hidden = (side: "light" | "dark") => phone && side !== shown;
  return (
    <figure className="evidence-figure">
      <span className="seg icon-side-switch" role="group" aria-label="Screen">
        {(["light", "dark"] as const).map((side) => (
          <button key={side} type="button" aria-pressed={shown === side} onClick={() => setShown(side)}>
            {side === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </span>
      <div className="evidence-icons">
        {(["light", "dark"] as const).map((side) => (
          <div key={side} className="icon-stage" data-side={side} data-shown={shown === side ? "" : undefined}>
            <span className="t-label">{side === "light" ? "Light" : "Dark"}</span>
            <div className="icon-tabs" aria-hidden="true">
              {items.map((item) => (
                <span key={item.file} className="icon-tab">
                  <img className="icon-at-tab" src={url(item.file)} alt="" />
                  <span className="icon-tab-label">{item.label}</span>
                </span>
              ))}
            </div>
            {/* Screen readers and the keyboard get one set of icons, the shown one; the other copy is for eyes only. */}
            <ul className="icon-tiles" aria-label={side === "light" ? "The icons on a light screen" : "The icons on a dark screen"} aria-hidden={hidden(side) ? true : undefined}>
              {items.map((item) => (
                <li key={item.file} className="icon-tile">
                  <button type="button" className="icon-open" tabIndex={hidden(side) ? -1 : undefined} onClick={() => onOpen({ src: url(item.file), alt: item.alt })} aria-label={`${item.alt} On a ${side} screen. Open full size.`}>
                    <img className="icon-at-tile" src={url(item.file)} alt="" />
                  </button>
                  <img className="icon-at-toolbar" src={url(item.file)} alt="" aria-hidden="true" />
                  <span className="icon-tile-label" aria-hidden="true">
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <figcaption className="t-small">
        {caption ?? "At real size, in a browser tab and on a phone."}
        <span className="sr-only"> Each icon is shown in a browser tab at 16 pixels, at 32 and at 60 pixels, on a light and a dark screen.</span>
      </figcaption>
    </figure>
  );
}

/** Full size, in a native modal dialog: Escape and Close return focus to the picture that opened it. */
function Viewer({ picture, onClose }: { picture: { src: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (picture && dialog && !dialog.open) dialog.showModal();
  }, [picture]);
  return (
    <dialog
      ref={ref}
      className="evidence-viewer"
      aria-label="Picture, full size"
      onClose={onClose}
      // Escape closes only the picture (the dialog's own default), not the sheet around it.
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      {picture && (
        <figure className="stack">
          <img src={picture.src} alt={picture.alt} />
          <figcaption className="t-small">{picture.alt}</figcaption>
        </figure>
      )}
      <form method="dialog" className="row" style={{ justifyContent: "flex-end" }}>
        <button type="submit" className="btn" autoFocus>
          Close
        </button>
      </form>
    </dialog>
  );
}
