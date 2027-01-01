import { useRef, useState } from "react";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { backTarget, useTrail } from "../client/back.ts";
import { useAskAgain, useOverHttp, useRead } from "../client/data.tsx";
import { useHomeReadRetry, useHomeReadsLive } from "../client/network.ts";
import { go, href, type Place } from "../client/router.ts";
import { useLong } from "../client/useLong.ts";
import type { DecisionCard } from "../contract/operator.ts";
import { askedPlainly } from "./one.ts";
import { putOff } from "./oneFacts.ts";
import type { ZenChoice } from "./zen.ts";
import { ZenAsk, ZenRefused } from "./Zen.tsx";

const HOME: Place = { name: "board", step: null };
const NEXT: Place = { name: "next" };

/** After an answer: back to the list it was opened from, which has moved on, or to the next step. */
export const onwards = (from: Place): Place => (from.name === "todo" || from.name === "brief" || from.name === "everything" || from.name === "project" ? from : NEXT);

/**
 * One request by itself (#/ask/:id): what is asked, the suggested answer and
 * another, and nothing else. The whole request, with its pictures, every
 * choice's consequence and a reply in words, opens in the same place.
 */
export function AskPage({ id }: { id: string }) {
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const overHttp = useOverHttp();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useAskAgain());
  const trail = useTrail();
  const [whole, setWhole] = useState(false);
  const [sent, setSent] = useState(false);
  const [refused, setRefused] = useState<{ card: DecisionCard; choice: ZenChoice } | null>(null);
  const listed = cards.data?.find((card) => card.id === id) ?? null;
  // An answered request leaves the open list: its result stays here until the operator goes on.
  const last = useRef<DecisionCard | null>(null);
  if (listed) last.current = listed;
  const card = listed ?? (sent && !whole ? last.current : null);
  const live = !overHttp || (fresh && cards.state === "ready" && portfolio.state === "ready");
  const waiting = !live || cards.state === "reading" || portfolio.state === "reading";
  const long = useLong(waiting);
  const projects = portfolio.data?.projects ?? [];
  const project = projects.find(({ slug }) => slug === card?.project) ?? null;
  const leave = () => go(trail.length > 1 ? backTarget(trail) : HOME);
  const notNow = () => {
    putOff(`card:${id}`);
    leave();
  };
  const onward = <a className="btn btn-large" href={href(onwards(backTarget(trail)))}>What's next</a>;

  if (refused) return <div className="ask-page stack"><ZenRefused card={refused.card} choice={refused.choice} project={project} projects={projects} onDone={leave} /></div>;
  if (!card || !portfolio.data) {
    const reading = waiting && cards.state !== "error";
    return (
      <section className="zen ask-page" aria-busy={reading}>
        {(!reading || long) && (
          <div className="panel zen-panel stack">
            <h1 className="t-title zen-sentence" role="status">{reading ? "One moment." : cards.state === "error" ? "Arcadia can't be reached right now." : whole ? "That request is settled." : "That request is no longer open."}</h1>
            {!reading && cards.state !== "error" && onward}
          </div>
        )}
      </section>
    );
  }
  // A setup to fix has its own steps and no answer to pick.
  if (whole || card.kind === "fix-it") {
    return (
      <div className="ask-page stack">
        <DecisionCardView card={card} project={project ?? undefined} />
        {card.kind !== "fix-it" && <button type="button" className="btn ask-short" onClick={() => setWhole(false)}>Show the short version</button>}
      </div>
    );
  }
  return (
    <div className="ask-page stack">
      {long && <p className="panel t-small" role="status">This may have changed. Arcadia is checking.</p>}
      <ZenAsk
        key={`${card.id}:${card.selectionRevision ?? ""}`}
        card={askedPlainly(card)}
        left={0}
        project={project}
        projects={projects}
        later
        onBack={notNow}
        onRefused={(answered, choice) => setRefused({ card: answered, choice })}
        onSent={() => setSent(true)}
        onWhole={() => setWhole(true)}
      />
      {sent && onward}
    </div>
  );
}
