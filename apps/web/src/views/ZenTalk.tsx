import { useState } from "react";
import { AskBox } from "../components/AskBox.tsx";
import { priorityRequests } from "../components/WorkPriority.tsx";
import { backTarget, goBack, useTrail } from "../client/back.ts";
import { catchUpProject } from "../client/catchUp.ts";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { hasKeptMessage } from "../client/keptWords.ts";
import { homeReadsLive } from "../client/network.ts";
import { go } from "../client/router.ts";
import { isAskCard } from "../contract/operator.ts";
import { threadKey } from "../contract/threads.ts";
import { useLater, useOneFacts } from "./oneFacts.ts";
import { zenTopics, type ZenTopic } from "./zenTopics.ts";

const TOPIC_KEY = "arcadia.zen-talk.topic";

function resumeTopic(): ZenTopic | null {
  try {
    const topic = JSON.parse(sessionStorage.getItem(TOPIC_KEY) ?? "null") as Partial<ZenTopic> | null;
    const about = topic?.subject?.about;
    if (typeof topic?.key !== "string" || typeof topic.title !== "string" || typeof topic.label !== "string" ||
      typeof topic.subject?.slug !== "string" || !about) return null;
    if (!(about.kind === "step" && typeof about.code === "string") &&
      !((about.kind === "card" || about.kind === "task") && typeof about.id === "string")) return null;
    const draftKey = `zen:talk:${topic.subject.slug}:${threadKey(about)}`;
    if (!hasKeptMessage(draftKey)) return null;
    // Only a fresh projection supplies a link or authorizes a send about this topic.
    return { key: topic.key, title: topic.title, label: topic.label, subject: topic.subject, href: "" };
  } catch {
    return null;
  }
}

export function ZenTalk() {
  const facts = useOneFacts();
  const [later] = useLater(facts);
  const coordinator = useCoordinatorStatus(facts.overHttp);
  const [chosen, setChosen] = useState(resumeTopic);
  const [selectionNotice, setSelectionNotice] = useState("");
  const trail = useTrail();
  function choose(topic: ZenTopic | null) {
    setSelectionNotice("");
    setChosen(topic);
    try {
      if (topic) sessionStorage.setItem(TOPIC_KEY, JSON.stringify(topic));
      else sessionStorage.removeItem(TOPIC_KEY);
    } catch {
      // The choice still lasts while the page is open.
    }
  }
  const { portfolio, cards, connected, flow, flowAnswer, live, ready, priority } = facts;
  const projects = portfolio.data?.projects ?? [];
  const usable = ready && live && portfolio.state === "ready" && cards.state === "ready" && priority.state === "ready";
  const legacyFlowWarning = flow.on && !flow.unreadRepos && flow.problems.length > 0;
  const flowChecked = flowAnswer === "ready" && (!flow.on || (!!flow.sweptAt && !legacyFlowWarning));
  const prsUnchecked = flowAnswer === "failed" || (flowAnswer === "ready" && (legacyFlowWarning || !!flow.unreadRepos?.length));
  const extraAsks = priorityRequests(cards.data ?? [], priority.data).eligible.filter(isAskCard);
  const currentTopics = usable
    ? zenTopics(facts.fronts, extraAsks, projects, priority.data ?? null, later, flowChecked ? flow : null, Date.now())
    : [];
  const topics = currentTopics.slice(0, 3);
  const incomplete = facts.unchecked || projects.some(({ unavailable }) => unavailable);
  const checked = usable && !incomplete && flowChecked;
  const status = !connected && facts.overHttp ? "Arcadia can’t check what needs you right now."
    : prsUnchecked ? "Some pull requests couldn’t be checked."
      : incomplete || portfolio.state === "error" || cards.state === "error" || priority.state === "error" ? "Some work couldn’t be checked."
        : checked ? (topics.length ? "" : "Nothing is ready to bring forward right now.") : "Checking what needs you…";

  const subject = chosen?.subject;
  const available = projects.filter(({ unavailable }) => !unavailable);
  const projectChoices = !subject && !coordinator.route && available.length > 1 ? available : undefined;
  const slug = subject?.slug ?? (coordinator.route || projectChoices ? null : catchUpProject(null, available));
  const titleOf = (project: string) => projects.find(({ slug }) => slug === project)?.title ?? project;
  const selected = chosen && subject && currentTopics.find((topic) =>
    topic.key === chosen.key && topic.subject?.slug === subject.slug &&
    topic.subject.revision === subject.revision && threadKey(topic.subject.about) === threadKey(subject.about),
  );
  const canUseTopics = () => {
    if (usable && (!facts.overHttp || homeReadsLive())) return true;
    setSelectionNotice("Arcadia is checking for current work. Your draft is kept.");
    return false;
  };
  const close = () => {
    if (trail.length > 1) goBack(backTarget(trail));
    else go({ name: "board", step: null, home: "zen" });
  };

  return (
    <AskBox
      key={chosen?.key ?? "open"}
      name="Arcadia"
      slug={slug}
      about={subject?.about}
      aboutLabel={chosen?.title}
      projectTitle={slug ? titleOf(slug) : undefined}
      projectChoices={projectChoices}
      titleOf={titleOf}
      draftKey={subject ? `zen:talk:${subject.slug}:${threadKey(subject.about)}` : "zen:talk"}
      zenPage={{
        onClose: close,
        beforeSend: () => chosen && (!selected || !canUseTopics())
          ? "Arcadia can’t verify this topic now. Your draft is kept."
          : null,
        topicsToRead: chosen
          ? `About ${chosen.title}. ${chosen.label}.`
          : [status, ...topics.map(({ label, title }) => `${label}. ${title}`)].filter(Boolean).join(" "),
        opening: (
          <section className="zen-topics stack" aria-label={chosen ? "Selected topic" : "Conversation topics"}>
            {chosen ? (
              <>
                <h1>{chosen.title}</h1>
                {!selected ? <p role="status">Arcadia can’t verify this topic now. Your draft is kept.</p> : (
                  <a href={selected.href} className="btn btn-quiet" onClick={(event) => {
                    if (!canUseTopics()) event.preventDefault();
                  }}>Open this item</a>
                )}
                <button type="button" className="btn btn-quiet" onClick={() => choose(null)}>Back to topics</button>
              </>
            ) : (
              <>
                <h1>{topics.length ? "Here’s what needs you" : "Talk with Arcadia"}</h1>
                {(status || selectionNotice) && <p className="t-small" role="status">{status || selectionNotice}</p>}
                {topics.length > 0 && (
                  <ul className="zen-topic-list stack">
                    {topics.map((topic) => (
                      <li key={topic.key}>
                        {topic.subject ? (
                          <button type="button" className="btn btn-quiet zen-topic" onClick={() => {
                            if (canUseTopics()) choose(topic);
                          }}>
                            <span className="t-small">{topic.label}</span><span>{topic.title}</span>
                          </button>
                        ) : (
                          <a className="btn btn-quiet zen-topic" href={topic.href} onClick={(event) => {
                            if (!canUseTopics()) event.preventDefault();
                          }}>
                            <span className="t-small">{topic.label}</span><span>{topic.title}</span>
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        ),
      }}
    />
  );
}
