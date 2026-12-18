import { useEffect, useRef, useState } from "react";
import { useWrite } from "../client/data.tsx";
import type { DecisionCard, DeploymentApproval } from "../contract/operator.ts";
import { needsYouNow } from "../design/attention.ts";
import { safeHref } from "../design/links.ts";
import { ExtLink } from "./ExtLink.tsx";
import { StatusPair } from "./StatusGlyph.tsx";

type Result = NonNullable<DeploymentApproval["result"]>;

const stateText: Record<Result["state"], string> = {
  waiting: "Awaiting approval",
  approved: "Approval recorded. Waiting to deploy.",
  deploying: "Deploying",
  verifying: "Verifying the live release",
  finished: "Release complete",
  rejected: "Rejected",
  deferred: "Deferred. Resuming needs a fresh approval.",
  closed: "Approval request closed"
};

const checkStatus = {
  passed: { glyph: "done", text: "Passed" },
  failed: { glyph: "failed", text: "Failed" },
  pending: { glyph: "waiting", text: "Pending" },
  unknown: { glyph: "unknown", text: "Unconfirmed" }
} as const;

export function DeploymentMenuCard({ card, projectTitle, disabled }: { card: DecisionCard; projectTitle: string; disabled: boolean }) {
  const { run, busy, error } = useWrite();
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const confirmation = useRef<HTMLButtonElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => { if (confirming) confirmation.current?.focus(); }, [confirming]);

  const approval = card.deployment!;
  const choice = card.answer?.optionId ?? saved;
  const result = approval.result;
  const state = choice && (!result || result.state === "waiting")
    ? choice === "allow" ? "approved" : choice === "defer" ? "deferred" : "rejected"
    : result?.state ?? "waiting";
  const liveUrl = result?.live === "yes" && result.liveUrl ? safeHref(result.liveUrl) : null;
  const resultTitle = state === "finished" && result?.verification !== "passed"
    ? result?.live === "yes" ? "Release is live" : "Release attempt ended"
    : stateText[state];
  const signal = state === "waiting" ? (needsYouNow(card) ? "attention" : "waiting") : state === "finished" && result?.verification === "failed" ? "failed"
    : state === "finished" && result?.verification === "passed" ? "done"
    : state === "finished" ? "unknown"
    : state === "approved" || state === "deploying" || state === "verifying" ? "working" : "idle";
  const answer = async (optionId: string) => {
    const response = await run((source) => source.answerCard(card.id, { optionId }));
    if (!response) return;
    setSaved(optionId);
    setConfirming(false);
    status.current?.focus();
  };
  const id = `deployment-${card.id}`;
  const allow = card.options.find((option) => option.id === "allow");
  return (
    <article className="panel deployment-menu-card" id={id} tabIndex={-1} aria-labelledby={`${id}-title`}>
      <header className="deployment-heading">
        {!card.plain?.deployment && <p className="t-small">{projectTitle}</p>}
        <h3 className="t-title" id={`${id}-title`}>{card.plain?.deployment ? `Deploy ${projectTitle}?` : card.title}</h3>
        <div className="deployment-state" role="status" ref={status} tabIndex={-1}>
          <StatusPair status={signal} size="sm" word={resultTitle} />
          {(state === "finished" || state === "verifying") && result && (
            <dl className="deployment-verdict">
              <div><dt>Live</dt><dd>{result.live === "yes" ? "Yes" : result.live === "no" ? "No" : "Unconfirmed"}</dd></div>
              <div><dt>Verification</dt><dd>{result.verification === "passed" ? "Passed" : result.verification === "failed" ? "Failed" : state === "verifying" ? "In progress" : "Unconfirmed"}</dd></div>
            </dl>
          )}
        </div>
        {liveUrl && (
          <a className="deployment-live-link" href={liveUrl} target="_blank" rel="noreferrer">
            <span><strong>Open live site</strong><small>{liveUrl}</small></span>
            <span aria-hidden="true">↗</span>
          </a>
        )}
        {result?.live === "yes" && !liveUrl && (
          <p className="t-small">{result.liveUrlStatus === "mismatch"
            ? "This deployment targeted a different URL from the Project’s Live link."
            : result.liveUrlStatus === "unconfirmed"
              ? "This deployment did not confirm the Project’s Live URL."
              : "No live URL in Project settings."}</p>
        )}
      </header>
      <div className="deployment-facts">
        {approval.changes.length > 0 && (
          <section className="deployment-fact">
            <h4 className="t-heading">What ships</h4>
            <ul className="deployment-rows">
              {approval.changes.map((change, index) => (
                <li key={index}>
                  <span>{change.title}</span>
                  {change.prs.length > 0 && <span className="deployment-prs">{change.prs.map((url, i) => <span key={url}>{i > 0 && ", "}<ExtLink url={url} /></span>)}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="deployment-fact">
          <h4 className="t-heading">Pre-deploy checks</h4>
          {approval.checks.length === 0 ? <p className="t-small">No check receipts available.</p> : (
            <ul className="deployment-rows">
              {approval.checks.map((check, index) => (
                <li key={index} className="deployment-check">
                  <span className="deployment-check-name">{check.title}</span>
                  <StatusPair status={checkStatus[check.status].glyph} size="sm" word={checkStatus[check.status].text} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <details className="deployment-details" open={confirming || undefined}>
        <summary>{state === "waiting" ? "Exact request and check receipts" : "Deployment record"}</summary>
        {card.plain?.request && <p>{card.plain.happens}.</p>}
        <pre>{card.plain?.request ?? card.body}</pre>
        {approval.checks.some((check) => check.evidence) && (
          <ul>
            {approval.checks.filter((check) => check.evidence).map((check, index) => (
              <li key={index}><strong>{check.title}</strong><p className="t-small">{check.evidence}</p></li>
            ))}
          </ul>
        )}
        {result?.detail && <p className="deployment-evidence">{result.source === "worker" ? "Release worker reported\n" : ""}{result.detail}</p>}
      </details>
      {state === "waiting" && (confirming && allow ? (
        <div className="deployment-confirm stack">
          <p>{allow.consequence}</p>
          <div className="row wrap">
            <button className="btn btn-wrap deployment-approve" type="button" ref={confirmation} disabled={disabled || busy} onClick={() => void answer(allow.id)}>Confirm approval</button>
            <button className="btn" type="button" disabled={busy} onClick={() => { setConfirming(false); requestAnimationFrame(() => approveButton.current?.focus()); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <ul className="deployment-choices">
          {card.options.map((option) => (
            <li key={option.id}>
              <button className={option.id === "allow" ? "btn deployment-approve" : "btn"} type="button" ref={option.id === "allow" ? approveButton : undefined} disabled={disabled || busy} aria-describedby={`${id}-${option.id}-consequence`} onClick={() => option.id === "allow" ? setConfirming(true) : void answer(option.id)}>{option.label}</button>
              <span id={`${id}-${option.id}-consequence`} className="t-small">{option.consequence}</span>
            </li>
          ))}
        </ul>
      ))}
      {error && <p role="alert">{error.message}</p>}
    </article>
  );
}
