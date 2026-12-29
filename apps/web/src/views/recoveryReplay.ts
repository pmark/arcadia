/** Synthetic evidence for the four-Project rehearsal. Nothing comes from live accounts or customers. */
export const projects = ["Private Practice Now", "MIDI Opener", "Arcadia", "NumberTrek"] as const;
type Project = (typeof projects)[number];

export const intakeCases = [
  { id: "intake-retry", reproduction: "Retry a submission after the connection drops." },
  { id: "intake-refresh", reproduction: "Refresh the confirmation page after submitting." },
  { id: "intake-slow", reproduction: "Submit from a phone on a slow connection." },
];

export const testResults = [
  { id: "intake-retry", source: "09:30 · retry regression test", passed: true },
  { id: "intake-refresh", source: "09:30 · refresh regression test", passed: true },
  { id: "intake-slow", source: "09:30 · slow connection regression test", passed: true },
];

type Observation = {
  project: Project;
  permitted: boolean;
  kind: "customer-check" | "build-check";
  source: string;
} & ({ status: "confirmed" } | { status: "open"; owner: string; followUp: string });

// One record per case in the same sample follow-up window. Recaps cite the record ID.
export const observations: ReadonlyMap<string, Observation> = new Map<string, Observation>([
  ["intake-retry", { project: projects[0], permitted: true, kind: "customer-check", status: "confirmed", source: "14:00 · clinic A confirmed that a retried form arrived" }],
  ["intake-refresh", { project: projects[0], permitted: true, kind: "customer-check", status: "confirmed", source: "14:10 · clinic B confirmed that a refreshed submission arrived once" }],
  ["intake-slow", { project: projects[0], permitted: true, kind: "customer-check", status: "open", source: "15:00 · clinic C reported a form still missing on a slow phone connection",
    owner: "Private Practice Now release lead", followUp: "At tomorrow’s 09:00 support check, reproduce the missing form with a synthetic slow connection and request a fresh receipt through the existing support thread." }],
  ["midi-open", { project: projects[1], permitted: true, kind: "customer-check", status: "confirmed", source: "14:20 · a MIDI Opener customer confirmed a previously failing file opened" }],
  ["arcadia-build", { project: projects[2], permitted: true, kind: "build-check", status: "confirmed", source: "14:30 · Arcadia build check" }],
]);

export const intakeRefs = intakeCases.map(({ id }) => id);
export const portfolioRefs = [...intakeRefs, "midi-open", "arcadia-build", "intake-retry"];

export function customerChecks(records: ReadonlyMap<string, Observation>, refs: readonly string[]) {
  return [...new Set(refs)].flatMap((id) => {
    const record = records.get(id);
    return record?.permitted && record.kind === "customer-check" ? [{ id, ...record }] : [];
  });
}

export function portfolioRecovery(records: ReadonlyMap<string, Observation>, refs: readonly string[]) {
  const checks = customerChecks(records, refs);
  return projects.map((project) => ({ project, checks: checks.filter((check) => check.project === project) }));
}

export const tradeOffs = [
  { factor: "Existing income at risk", repair: "Missing forms may delay new appointments; exposure is unknown.", beta: "Tester interest is recorded; existing income exposure is unknown.", source: "Sample clinic support reports and beta tester list" },
  { factor: "Time to market", repair: "One review slot for the repair, subject to the slow-phone follow-up.", beta: "This week is a target; taking the review slot may move the repair to the next block.", source: "M4 sample day and release checklist; targets are estimates" },
  { factor: "Ongoing cost", repair: "The support check continues while the missing form is open; staff time is unmeasured.", beta: "Beta feedback needs triage; effort is unmeasured.", source: "Sample support rota and beta checklist" },
  { factor: "Future leverage", repair: "Retry and refresh checks could be reused on future intake changes.", beta: "The beta checklist could support later releases.", source: "Sample regression suite and release checklist; reuse is a hypothesis" },
];
