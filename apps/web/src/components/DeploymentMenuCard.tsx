import { useEffect, useRef, useState } from "react";
import { useWrite } from "../client/data.tsx";
import type { DecisionCard, DeploymentApproval } from "../contract/operator.ts";
import { ExtLink } from "./ExtLink.tsx";

type Result = NonNullable<DeploymentApproval["result"]>;

const stateText: Record<Result["state"], string> = {
  waiting: "Awaiting approval",
  approved: "Approval recorded. Waiting for the release to start.",
  deploying: "Deploying",
  verifying: "Verifying the live release",
  finished: "Release attempt finished",
  rejected: "Rejected",
  deferred: "Deferred. Resuming needs a fresh approval.",
  closed: "Approval request closed"
};

export function DeploymentMenuCard({ card, projectTitle, disabled }: { card: DecisionCard; projectTitle: string; disabled: boolean }) {
  const { run, busy, error } = useWrite();
  const [confirming, setConfirming] = useState(false);
  const confirmation = useRef<HTMLButtonElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => { if (confirming) confirmation.current?.focus(); }, [confirming]);
  const [saved, setSaved] = useState<string | null>(null);
  const approval = card.deployment!;
  const choice = card.answer?.optionId ?? saved;
  const result = approval.result;
  const state = choice && (!result || result.state === "waiting")
    ? choice === "allow" ? "approved" : choice === "defer" ? "deferred" : "rejected"
    : result?.state ?? "waiting";
  const answer = async (optionId: string) => {
    const response = await run((source) => source.answerCard(card.id, { optionId }));
    if (response) {
      setSaved(optionId);
      setConfirming(false);
      status.current?.focus();
    }
  };
  const id = `deployment-${card.id}`;
  const allow = card.options.find((option) => option.id === "allow");
  return (
    <article className="panel stack deployment-menu-card" id={id} tabIndex={-1} aria-labelledby={`${id}-title`}>
      <div>
        <p className="t-small">{projectTitle}</p>
        <h3 className="t-heading" id={`${id}-title`}>{card.plain?.deployment ? `Deploy ${projectTitle}?` : card.title}</h3>
      </div>
      {approval.changes.length > 0 && (
        <div>
          <h4 className="t-label">What ships</h4>
          <ul>
            {approval.changes.map((change, index) => (
              <li key={index}>
                {change.title}
                {change.prs.length > 0 && <> · {change.prs.map((url, i) => <span key={url}>{i > 0 && ", "}<ExtLink url={url} /></span>)}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h4 className="t-label">Checks before deployment</h4>
        {approval.checks.length === 0 ? <p>No check receipts available.</p> : (
          <ul>
            {approval.checks.map((check, index) => (
              <li key={index}>
                <strong>{check.status === "unknown" ? "Unconfirmed" : check.status[0].toUpperCase() + check.status.slice(1)}</strong> · {check.title}
                {check.evidence && <p className="t-small">{check.evidence}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <details open={state === "waiting"}>
        <summary>Exact deployment request</summary>
        {card.plain?.request && <p>{card.plain.happens}.</p>}
        <pre>{card.plain?.request ?? card.body}</pre>
      </details>
      <div role="status" ref={status} tabIndex={-1}>
        <strong>{stateText[state]}</strong>
        {(state === "finished" || state === "verifying") && result && (
          <dl>
            <dt>Live</dt><dd>{result.live === "yes" ? "Yes" : result.live === "no" ? "No" : "Unconfirmed"}</dd>
            <dt>Verification</dt><dd>{result.verification === "passed" ? "Passed" : result.verification === "failed" ? "Failed" : state === "verifying" ? "In progress" : "Unconfirmed"}</dd>
          </dl>
        )}
        {result?.detail && <p className="deployment-evidence">{result.source === "worker" ? "Release worker reported\n" : ""}{result.detail}</p>}
      </div>
      {state === "waiting" && (confirming && allow ? (
        <div className="stack">
          <p>{allow.consequence}</p>
          <div className="row wrap">
            <button className="btn" type="button" ref={confirmation} disabled={disabled || busy} onClick={() => void answer(allow.id)}>Confirm approval</button>
            <button className="btn" type="button" disabled={busy} onClick={() => { setConfirming(false); requestAnimationFrame(() => approveButton.current?.focus()); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <ul className="deployment-choices">
          {card.options.map((option) => (
            <li key={option.id}>
              <button className="btn" type="button" ref={option.id === "allow" ? approveButton : undefined} disabled={disabled || busy} onClick={() => option.id === "allow" ? setConfirming(true) : void answer(option.id)}>{option.label}</button>
              <span>{option.consequence}</span>
            </li>
          ))}
        </ul>
      ))}
      {error && <p role="alert">{error.message}</p>}
    </article>
  );
}
