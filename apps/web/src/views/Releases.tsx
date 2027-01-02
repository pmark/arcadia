/**
 * Releases (#/releases): the North Star's measure, as facts. This week's
 * releases that reached customers, by product, each with a link where a
 * customer finds it; then finished work that hasn't reached customers yet,
 * with who it waits on and since when; then the four weeks before. A product
 * or a week opens into what each release brought (design/releases.ts). It
 * informs and asks nothing: no streak, score, comparison, reminder or ping.
 * The record behind it (src/loop/releases.ts) is the same one any other
 * view, the room display or a future theme, reads.
 */
import { useId, type ReactNode } from "react";
import type { ProjectSummary, ReleasesView } from "../contract/operator.ts";
import { OperatorError } from "../contract/operator.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { ProjectName } from "../components/ProjectGroups.tsx";
import { Scope } from "../components/Scope.tsx";
import { TapFold, TapRow } from "../components/TapRow.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { SiteCounting } from "./Usage.tsx";
import { plainTitle } from "./one.ts";
import { WAITS_ON_WORDS, channelWords, momentWords, releaseFacts, releaseName, releasesSentence, unreadWords, waitingGroups, weekName } from "../design/releases.ts";

const OFF = "This host can't show releases yet.";

/** Imported deploys that can't be judged: listed, never counted. */
const unknownWords = (n: number) => `${n} ${n === 1 ? "deploy" : "deploys"} that week can't be judged, so ${n === 1 ? "it isn't" : "they aren't"} counted (unknown).`;

export function ReleasesPage() {
  const read = useRead("releases", (s) => (s.releases ? s.releases() : Promise.reject(new OperatorError("unavailable", OFF))));
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  return (
    <div className="releases-page stack">
      {!read.data ? (
        <>
          <header className="panel"><h1 className="t-title">Releases</h1></header>
          {read.state === "error" ? <Failed error={read.error} /> : <Reading what="releases" />}
        </>
      ) : (
        <>
          <Stale read={read} />
          <ReleasesBody view={read.data} projects={portfolio.data?.projects} />
        </>
      )}
      <SiteCounting />
    </div>
  );
}

type Product = ReleasesView["weeks"][number]["products"][number];
type Projects = Pick<ProjectSummary, "slug" | "title" | "brand">[];

export function ReleasesBody({ view, projects = [] }: { view: ReleasesView; projects?: Projects }) {
  const named = ({ slug, title }: { slug: string; title: string }) => projects.find((project) => project.slug === slug) ?? { slug, title, brand: null };
  const [now, ...before] = view.weeks;
  const unread = unreadWords(view);
  const pages = view.customerPages?.flatMap((product) => product.pages) ?? [];
  const broken = pages.filter((page) => page.last?.problem).length;
  return (
    <>
      <header className="panel stack releases-head">
        <h1 className="t-title">Releases</h1>
        <p>{releasesSentence(view)}</p>
        {unread && <p className="t-small muted">{unread}</p>}
      </header>
      {now && shipped(now.products).length > 0 && (
        <Group title={weekName(now, 0)}>
          <ul className="tap-list">
            {shipped(now.products).map((product) => {
              const problem = product.releases.some((release) => release.health?.failures.length);
              return (
                <Scope key={product.slug} as="li" kind="project" brand={named(product).brand}>
                  <TapFold starts={problem} title={<><ProjectName project={named(product)} /><span className="t-small muted">{problem ? "needs a look" : product.releases.length || "not counted"}</span></>}>
                    <ProductReleases product={product} timeZone={view.timeZone} />
                  </TapFold>
                </Scope>
              );
            })}
          </ul>
        </Group>
      )}
      <Group title="Finished, not yet with customers">
        {view.waiting.length === 0 ? (
          <p>Nothing finished is waiting.</p>
        ) : (
          <ul className="tap-list">
            {waitingGroups(view.waiting).map((group) => (
              <li key={group.waitsOn}>
                <TapFold title={<><span className="grow">{WAITS_ON_WORDS[group.waitsOn]}</span>{" "}<span className="t-small muted">{group.items.length}</span></>}>
                  <ul className="tap-list">
                    {group.items.map((item) => (
                      <li key={`${item.step} ${item.title}`}>
                        <TapRow to={href({ name: "board", step: item.step })}>
                          <span>{plainTitle(item.title)}</span>{" "}
                          <span className="t-small muted">{item.product} · {item.since ? `since ${momentWords(item.since, view.timeZone)}` : "no record of since when"}. {item.why}</span>
                        </TapRow>
                        {item.link && <p className="t-small releases-link"><ExtLink url={item.link} /></p>}
                      </li>
                    ))}
                  </ul>
                </TapFold>
              </li>
            ))}
          </ul>
        )}
      </Group>
      {before.length > 0 && (
        <Group title="Earlier weeks">
          <ul className="tap-list">
            {before.map((week, i) => {
              const title = <><span className="grow">{weekName(week, i + 1)}</span>{" "}<span className="t-small muted">{week.count || (shipped(week.products).length ? "not counted" : "none")}</span></>;
              return (
                <li key={week.from}>
                  {shipped(week.products).length === 0 ? <p className="tap-row releases-none">{title}</p> : (
                    <TapFold title={title}>
                      {shipped(week.products).map((product) => (
                        <div key={product.slug} className="stack">
                          <ProjectName project={named(product)} />
                          <ProductReleases product={product} timeZone={view.timeZone} />
                        </div>
                      ))}
                    </TapFold>
                  )}
                </li>
              );
            })}
          </ul>
        </Group>
      )}
      {view.customerPages && (
        <div className="panel tap-rows">
          <TapFold title={<><span className="grow">Customer pages</span>{broken > 0 && <span className="t-small muted">{broken} of {pages.length} need a look</span>}</>}>
            {view.customerPages.length ? view.customerPages.map(({ slug, title, pages }) => (
              <div key={slug} className="stack">
                <ProjectName project={named({ slug, title })} />
                <ul className="releases-list">{pages.map(({ label, url, text, link, last }) => (
                  <li key={url}>
                    <p>{label} · <ExtLink url={url} /></p>
                    <p className="t-small muted">{last ? `${last.problem ?? "Passed"} · ${momentWords(last.at, view.timeZone)}` : "Waiting for the first check."}</p>
                    {/* What the page should hold matters once it doesn't. */}
                    {last?.problem && text && <p className="t-small">Expected text “{text}”</p>}
                    {last?.problem && link && <p className="t-small">Expected link <ExtLink url={link} /></p>}
                  </li>
                ))}</ul>
              </div>
            )) : <p>No customer pages are configured on this host.</p>}
          </TapFold>
        </div>
      )}
      {view.notTracked.length > 0 && (
        <p className="panel t-small muted">Not tracked, so not counted: {view.notTracked.map((product) => product.title).join(", ")}.</p>
      )}
    </>
  );
}

const shipped = (products: Product[]) => products.filter((product) => product.releases.length > 0 || (product.unknown?.length ?? 0) > 0);

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="panel stack releases-group" aria-labelledby={id}>
      <h2 className="t-heading" id={id}>{title}</h2>
      {children}
    </section>
  );
}

/** One product's releases in a week: where to find them once, then what each brought. */
function ProductReleases({ product, timeZone }: { product: Product; timeZone: string }) {
  const links = new Map(product.releases.map((release) => [release.link, channelWords(release.channel)]));
  return (
    <>
      {[...links].map(([link, where]) => <p key={link} className="t-small">{where === "App Store" ? "App Store · " : ""}<ExtLink url={link} /></p>)}
      <ul className="releases-list">
        {product.releases.map((release) => (
          <li key={`${release.channel} ${release.version}`}>
            <p>{releaseName(release)}</p>
            <p className="t-small muted">{releaseFacts(release, timeZone)}</p>
            {!!release.health?.failures.length && (
              <div className="t-small">
                <p>Release check found a problem</p>
                <ul>{release.health.failures.map(({ label, reason }) => <li key={label}>{label} · {reason}</li>)}</ul>
              </div>
            )}
          </li>
        ))}
      </ul>
      {(product.unknown?.length ?? 0) > 0 && <p className="t-small muted">{unknownWords(product.unknown!.length)}</p>}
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
    <TapRow to={href({ name: "releases" })}>
      <span>Releases</span> <span className="t-small home-row-fact">{words}</span>
    </TapRow>
  );
}
