import type { CloseoutCheck, LoopProposal, PlanCloseout, Status } from "../contract/operator.ts";
import { href } from "../client/router.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

/** How a check reads: met, partly, not met, or not checked by any worker (never drawn as met). */
const MET: Record<CloseoutCheck["met"], { status: Status; word: string }> = {
  yes: { status: "done", word: "Met" },
  partly: { status: "waiting", word: "Partly met" },
  no: { status: "failed", word: "Not met" },
  unchecked: { status: "unknown", word: "Not checked" }
};

function Checks({ checks, label }: { checks: CloseoutCheck[]; label: string }) {
  return (
    <ul className="closeout-checks" aria-label={label}>
      {checks.map((check, i) => (
        <li key={i} className="row">
          <StatusGlyph status={MET[check.met].status} size="sm" label={MET[check.met].word} />
          <span className="grow">
            {check.criterion}
            {check.evidence && <span className="t-small muted"> · {check.evidence}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="stack" aria-label={title}>
      <h4 className="t-label" style={{ margin: 0 }}>
        {title}
      </h4>
      <ul className="plan-checks">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A finished plan's planned-against-actual record (src/loop/closeout.ts):
 * the plan's checks as the workers found them, then only what differs from
 * the plan (concerns, unmet step checks, deviations), decisions, and ideas
 * saved as proposals. A step that went as written takes no room.
 */
export function Closeout({ slug, closeout, proposals }: { slug: string; closeout: PlanCloseout; proposals: LoopProposal[] }) {
  const offPlan = closeout.steps.filter((step) => step.deviations.length > 0 || step.checks.some((check) => check.met === "partly" || check.met === "no"));
  const saved = closeout.proposalIds.map((id) => proposals.find((p) => p.id === id)).filter((p): p is LoopProposal => p !== undefined);
  return (
    <section className="stack closeout" aria-label="How it went">
      <h3 className="t-label" style={{ margin: 0 }}>
        How it went
      </h3>
      <p style={{ margin: 0 }}>{closeout.headline}</p>
      <List title="Asked for, not built" items={closeout.notBuilt ?? []} />
      {closeout.checks.length > 0 && <Checks checks={closeout.checks} label="Done when, as checked" />}
      {/* Unmet checks show under their step below; here only the workers' own doubts, so nothing is said twice. */}
      <List title="Concerns" items={closeout.steps.flatMap((step) => step.concerns.map((concern) => `${step.title}: ${concern}`))} />
      {offPlan.map((step) => (
        <section key={step.taskId} className="stack" aria-label={`Off plan: ${step.title}`}>
          <h4 className="t-label" style={{ margin: 0 }}>
            {step.title}
          </h4>
          <Checks checks={step.checks.filter((check) => check.met === "partly" || check.met === "no")} label={`${step.title}: not fully met`} />
          {step.deviations.length > 0 && (
            <ul className="plan-checks">
              {step.deviations.map((line, i) => (
                <li key={i}>Did differently: {line}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <List title="Decisions" items={closeout.decisions} />
      <List title="Skills learned" items={(closeout.skills ?? []).map((skill) => `${skill.name} (${skill.action})${skill.summary ? `: ${skill.summary}` : ""}`)} />
      {saved.length > 0 && (
        <section className="stack" aria-label="Saved for later">
          <h4 className="t-label" style={{ margin: 0 }}>
            Saved for later
          </h4>
          {saved.map((proposal) => (
            <a key={proposal.id} className="node" data-kind="proposal" href={href({ name: "project", slug, tab: "map", sheet: { kind: "proposal", id: proposal.id } })}>
              <span className="grow">{proposal.title}</span>
            </a>
          ))}
        </section>
      )}
    </section>
  );
}
