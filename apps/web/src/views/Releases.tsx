/**
 * Releases (#/releases): the North Star's measure, as facts. This week's
 * releases that reached customers, by product, each with a link where a
 * customer finds it, then the four weeks before; then finished work that
 * hasn't reached customers yet, with who it waits on and since when. It
 * informs and asks nothing: no streak, score, comparison, reminder or ping.
 * The record behind it (src/loop/releases.ts) is the same one any other
 * view, the room display or a future theme, reads.
 */
import type { ReleasesView } from "../contract/operator.ts";
import { OperatorError } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { SiteCounting } from "./Usage.tsx";
import { WAITS_ON_WORDS, channelWords, countWords, momentWords, releasesSentence, waitWords, waitingGroups, weekName } from "../design/releases.ts";

const OFF = "This host can't show releases yet.";

/** Imported deploys that can't be judged: listed, never counted. */
const unknownWords = (n: number) => `${n} ${n === 1 ? "deploy" : "deploys"} that week can't be judged, so ${n === 1 ? "it isn't" : "they aren't"} counted (unknown).`;

export function ReleasesPage() {
  const read = useRead("releases", (s) => (s.releases ? s.releases() : Promise.reject(new OperatorError("unavailable", OFF))));
  return (
    <div className="releases-page stack">
      <header className="row panel">
        <h1 className="t-title grow">Releases</h1>
      </header>
      {!read.data ? (
        read.state === "error" ? <Failed error={read.error} /> : <Reading what="releases" />
      ) : (
        <>
          <Stale read={read} />
          <ReleasesBody view={read.data} />
        </>
      )}
      <SiteCounting />
    </div>
  );
}

export function ReleasesBody({ view }: { view: ReleasesView }) {
  return (
    <>
      <p className="panel t-small releases-sum">{releasesSentence(view)}</p>
      {view.unread.map((product) => (
        <p key={product.slug} className="panel t-small muted">
          {product.title} may be missing some: {product.channels.map(channelWords).join(", ")} wasn't read last time.
        </p>
      ))}
      {view.weeks.map((week, i) => (
        <section key={week.from} className="panel stack releases-week" aria-labelledby={`releases-week-${i}`}>
          <h2 id={`releases-week-${i}`} className="t-heading">
            {weekName(week, i)}
          </h2>
          <p className="t-small">{countWords(week.count)}.</p>
          {week.products.some((product) => product.releases.length > 0 || (product.unknown?.length ?? 0) > 0) && (
            <ul className="stack releases-products">
              {week.products.filter((product) => product.releases.length > 0 || (product.unknown?.length ?? 0) > 0).map((product) => (
                <li key={product.slug}>
                  <h3 className="t-label">{product.title}</h3>
                  <ul className="stack">
                    {product.releases.map((release) => (
                      <li key={`${release.channel} ${release.version}`} className="t-small">
                        {release.version} on {channelWords(release.channel)}, usable {momentWords(release.firstUsableAt, view.timeZone)}
                        {release.changes ? `: ${release.changes.split("\n")[0].slice(0, 140)}` : ""}
                        {release.addedLater ? " (added later)" : ""} · <ExtLink url={release.link} />
                        {release.health ? (
                          <div style={{ overflowWrap: "anywhere" }}>
                            <p>{release.health.failures.length ? "Release check found a problem" : "Release check passed"} · {momentWords(release.health.at, view.timeZone)}</p>
                            {release.health.failures.length > 0 && <ul>{release.health.failures.map(({ label, reason }) => (
                              <li key={label}>{label} · {reason}</li>
                            ))}</ul>}
                          </div>
                        ) : <p className="muted">No release check recorded.</p>}
                      </li>
                    ))}
                  </ul>
                  {(product.unknown?.length ?? 0) > 0 && (
                    <p className="t-small muted">
                      {unknownWords(product.unknown!.length)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {view.notTracked.length > 0 && (
        <p className="panel t-small muted">
          Not tracked, so not counted: {view.notTracked.map((product) => product.title).join(", ")}.
        </p>
      )}
      {view.customerPages && <details className="panel">
        <summary className="t-heading">Customer pages</summary>
        {view.customerPages.length ? <ul className="stack" style={{ overflowWrap: "anywhere" }}>
          {view.customerPages.map(({ slug, title, pages }) => <li key={slug}>
            <h3 className="t-label">{title}</h3>
            <ul className="stack">{pages.map(({ label, url, text, link, last }) => <li key={url} className="t-small">
              {label} · <ExtLink url={url} />
              {text && <p>Expected text “{text}”</p>}
              {link && <p>Expected link <ExtLink url={link} /></p>}
              <p>{last ? `${last.problem ?? "Passed"} · ${momentWords(last.at, view.timeZone)}` : "Waiting for the first check."}</p>
            </li>)}</ul>
          </li>)}
        </ul> : <p className="t-small">No customer pages are configured on this host.</p>}
      </details>}
      <section className="panel stack releases-waiting" aria-labelledby="releases-waiting">
        <h2 id="releases-waiting" className="t-heading">
          Finished, not yet with customers
        </h2>
        {view.waiting.length === 0 ? (
          <p className="t-small">Nothing finished is waiting.</p>
        ) : (
          waitingGroups(view.waiting).map((group) => (
            <div key={group.waitsOn} className="stack">
              <h3 className="t-label">Waits on: {WAITS_ON_WORDS[group.waitsOn]}</h3>
              <ul className="stack">
                {group.items.map((item) => (
                  <li key={`${item.step} ${item.title}`} className="t-small">
                    <a href={href({ name: "board", step: item.step })}>
                      {item.product}: {item.title}
                    </a>
                    . {item.why} {waitWords(item, view.timeZone)}
                    {item.link && (
                      <>
                        {" "}
                        <ExtLink url={item.link} />
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </>
  );
}

/** The portfolio home's one row: "Releases · 2 reached customers this week ›". Absent when the host has no releases view. */
export function ReleasesHomeRow() {
  const read = useRead("releases", (s) => (s.releases ? s.releases() : Promise.reject(new OperatorError("unavailable", OFF))));
  if (!read.data) return null;
  const week = read.data.weeks[0];
  const words = week && week.products.length > 0 ? `${week.count} reached customers this week` : "not tracked yet";
  return (
    <a className="panel row velocity-home" href={href({ name: "releases" })} aria-label={`Releases: ${words}. Open releases.`}>
      <span className="t-heading" aria-hidden="true">Releases</span>
      <span className="grow t-small velocity-was" aria-hidden="true">
        · {words}
      </span>
      <span className="chevron" aria-hidden="true" />
    </a>
  );
}
