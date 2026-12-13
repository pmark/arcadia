/**
 * `arcadia bug`: a dedupe-first bug intake, first slice (Issue #2379).
 *
 * The caller says what happened; the intake decides how it is logged. Before
 * filing it searches the owning repository's open and closed Issues, then does
 * exactly one of:
 *   - created:    no match, so a new Issue is filed;
 *   - appended:   an open Issue matches, so the report is added to it as a comment;
 *   - regression: only a closed Issue matches, so a new Issue is filed that links it;
 *   - unchanged:  this exact report (text and evidence) is already on the match.
 *
 * Matching is deterministic: an exact bug key (the hash of the normalized text,
 * printed in every Issue and comment this intake writes), then word similarity
 * with the Issue's title or its recorded report. No model call. It only ever
 * creates Issues and comments: it never closes, reopens or labels one, and never
 * touches a Plan, Action, Decision or queue.
 */
import { createHash } from "node:crypto";
import { normalizeDefectSummary, normalizeEvidence, summaryTokens } from "../defect/signal.js";

export type BugOutcome = "created" | "appended" | "regression" | "unchanged";

export interface TrackedIssue {
  number: number;
  url: string;
  title: string;
  state: "open" | "closed";
  body: string;
}

/** What the intake needs from an issue tracker. The gh implementation lives in github.ts. */
export interface IssueTracker {
  /** Issues (open and closed, never pull requests) whose text contains this exact phrase. */
  searchPhrase(repo: string, phrase: string): Promise<TrackedIssue[]>;
  /** Issues (open and closed, never pull requests) mentioning any of these words. */
  searchWords(repo: string, words: string[]): Promise<TrackedIssue[]>;
  /** The bodies of an Issue's comments, oldest first. */
  comments(repo: string, issue: number): Promise<string[]>;
  createIssue(repo: string, title: string, body: string): Promise<{ number: number; url: string }>;
  comment(repo: string, issue: number, body: string): Promise<{ url: string }>;
}

export interface BugReport {
  repo: string;
  text: string;
  evidence?: string[];
  /** Plan only: search and decide, write nothing. */
  dryRun?: boolean;
}

export interface BugReceipt {
  outcome: BugOutcome;
  repo: string;
  /** The Issue the report now lives on (or would, on a dry run of a new Issue: null). */
  issue: { number: number; url: string; title: string } | null;
  /** The closed Issue a regression links, or the Issue an appended report matched. */
  matched: { number: number; url: string; title: string; state: "open" | "closed"; score: number; how: "key" | "words" } | null;
  /** Reports of this bug on the Issue, counting this one (1 for a new Issue). */
  recurrence: number;
  bugKey: string;
  reportKey: string;
  dryRun: boolean;
  /** The comment this run wrote, if it wrote one. */
  commentUrl: string | null;
}

/** Word similarity at or above this is the same bug. */
export const BUG_MATCH_THRESHOLD = 0.6;
const SEARCH_WORDS = 6;
const TITLE_LIMIT = 120;
const MARKER = "Arcadia bug report";

/** "crashes" and "crash", "files" and "file" are the same word for matching. */
function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && /(s|x|z|ch|sh)es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

export function bugTokens(text: string): Set<string> {
  return new Set([...summaryTokens(text)].map(stem));
}

export function bugSimilarity(left: string, right: string): number {
  const a = bugTokens(left);
  const b = bugTokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function hash12(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);
}

/** The bug's identity: its normalized words, whatever the evidence. */
export function bugKey(text: string): string {
  return hash12({ bug: normalizeDefectSummary(text) });
}

/** One report's identity: the text and its evidence, so an exact replay is recognized. */
export function reportKey(text: string, evidence: readonly string[]): string {
  return hash12({ bug: normalizeDefectSummary(text), evidence: [...normalizeEvidence(evidence)].sort() });
}

export function bugTitle(text: string): string {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ").trim();
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1)}…` : line;
}

/** The report as an Issue writes it down, so a later report can be matched against it. */
const REPORT_LINE = /^> (.*)$/m;

function recordedReport(body: string): string | null {
  if (!body.includes(MARKER)) return null;
  return REPORT_LINE.exec(body)?.[1] ?? null;
}

function keyLines(bug: string, report: string): string[] {
  return [`Bug key: \`bug-${bug}\``, `Report key: \`report-${report}\``];
}

function reportBlock(text: string, evidence: string[]): string[] {
  return [
    `> ${text.trim().replace(/\s+/g, " ")}`,
    "",
    ...(evidence.length > 0 ? ["Evidence:", ...evidence.map((item) => `- ${item}`), ""] : [])
  ];
}

export function newIssueBody(text: string, evidence: string[], keys: { bug: string; report: string }, regressionOf: TrackedIssue | null): string {
  return [
    `**${MARKER}** (filed by \`arcadia bug\`, which searched open and closed Issues first).`,
    "",
    ...reportBlock(text, evidence),
    ...(regressionOf ? [`Possible regression of #${regressionOf.number} (closed): ${regressionOf.title}`, ""] : []),
    ...keyLines(keys.bug, keys.report),
    ""
  ].join("\n");
}

export function appendCommentBody(text: string, evidence: string[], keys: { bug: string; report: string }, recurrence: number): string {
  return [
    `**${MARKER}**: reported again (recurrence ${recurrence}).`,
    "",
    ...reportBlock(text, evidence),
    ...keyLines(keys.bug, keys.report),
    ""
  ].join("\n");
}

type Candidate = { issue: TrackedIssue; score: number; how: "key" | "words" };

function score(issue: TrackedIssue, text: string, bug: string): Candidate | null {
  if (issue.body.includes(`bug-${bug}`)) return { issue, score: 1, how: "key" };
  const recorded = recordedReport(issue.body);
  const best = Math.max(bugSimilarity(text, issue.title), recorded ? bugSimilarity(text, recorded) : 0);
  return best >= BUG_MATCH_THRESHOLD ? { issue, score: best, how: "words" } : null;
}

/** The best match: exact key first, then open before closed, then the higher score, then the older Issue. */
function bestMatch(issues: TrackedIssue[], text: string, bug: string): Candidate | null {
  const seen = new Map<number, TrackedIssue>();
  for (const issue of issues) if (!seen.has(issue.number)) seen.set(issue.number, issue);
  const candidates = [...seen.values()].map((issue) => score(issue, text, bug)).filter((c): c is Candidate => c !== null);
  candidates.sort((a, b) =>
    (a.how === "key" ? 0 : 1) - (b.how === "key" ? 0 : 1) ||
    (a.issue.state === "open" ? 0 : 1) - (b.issue.state === "open" ? 0 : 1) ||
    b.score - a.score ||
    a.issue.number - b.issue.number);
  return candidates[0] ?? null;
}

/** The most specific words of a report, for the tracker's word search. */
export function searchWords(text: string): string[] {
  return [...summaryTokens(text)].sort((a, b) => b.length - a.length || a.localeCompare(b)).slice(0, SEARCH_WORDS);
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export async function fileBug(tracker: IssueTracker, report: BugReport): Promise<BugReceipt> {
  const repo = report.repo.trim();
  if (!REPO.test(repo) || repo.split("/").some((part) => part.startsWith("."))) throw new Error(`${repo} isn't owner/name.`);
  const text = report.text.trim();
  if (bugTokens(text).size === 0) throw new Error("Say what happened in a few words (the report has no words to match on).");
  const evidence = normalizeEvidence(report.evidence ?? []);
  const keys = { bug: bugKey(text), report: reportKey(text, evidence) };
  const dryRun = report.dryRun === true;
  const base = { repo, bugKey: keys.bug, reportKey: keys.report, dryRun };

  const words = searchWords(text);
  const found = [
    ...(await tracker.searchPhrase(repo, `bug-${keys.bug}`)),
    ...(words.length > 0 ? await tracker.searchWords(repo, words) : [])
  ];
  const match = bestMatch(found, text, keys.bug);
  const matched = match ? { number: match.issue.number, url: match.issue.url, title: match.issue.title, state: match.issue.state, score: Math.round(match.score * 100) / 100, how: match.how } : null;

  if (match && match.issue.state === "open") {
    const comments = await tracker.comments(repo, match.issue.number);
    const issueRef = { number: match.issue.number, url: match.issue.url, title: match.issue.title };
    const priorReports = comments.filter((body) => body.includes(MARKER)).length;
    const recurrence = 1 + priorReports + 1;
    const replayed = [match.issue.body, ...comments].some((body) => body.includes(`report-${keys.report}`));
    if (replayed) return { ...base, outcome: "unchanged", issue: issueRef, matched, recurrence: recurrence - 1, commentUrl: null };
    if (dryRun) return { ...base, outcome: "appended", issue: issueRef, matched, recurrence, commentUrl: null };
    const written = await tracker.comment(repo, match.issue.number, appendCommentBody(text, evidence, keys, recurrence));
    return { ...base, outcome: "appended", issue: issueRef, matched, recurrence, commentUrl: written.url };
  }

  const regressionOf = match && match.issue.state === "closed" ? match.issue : null;
  const outcome: BugOutcome = regressionOf ? "regression" : "created";
  const title = bugTitle(text);
  if (dryRun) return { ...base, outcome, issue: null, matched, recurrence: 1, commentUrl: null };
  const created = await tracker.createIssue(repo, title, newIssueBody(text, evidence, keys, regressionOf));
  return { ...base, outcome, issue: { number: created.number, url: created.url, title }, matched, recurrence: 1, commentUrl: null };
}

/** owner/name from a GitHub remote URL, or null. */
export function repoFromRemote(remote: string): string | null {
  const match = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

export function describeReceipt(receipt: BugReceipt): string[] {
  const would = receipt.dryRun ? "Would " : "";
  const issue = receipt.issue ? `#${receipt.issue.number} ${receipt.issue.url}` : "a new Issue";
  const lines: string[] = [];
  switch (receipt.outcome) {
    case "created":
      lines.push(`${receipt.dryRun ? "Would file" : "Filed"} ${issue}: no open or closed Issue matched.`);
      break;
    case "regression":
      lines.push(`${receipt.dryRun ? "Would file" : "Filed"} ${issue} as a possible regression of closed #${receipt.matched?.number} ${receipt.matched?.url}.`);
      break;
    case "appended":
      lines.push(`${would}${receipt.dryRun ? "add" : "Added"} the report to ${issue} (recurrence ${receipt.recurrence}).`);
      break;
    case "unchanged":
      lines.push(`Already recorded on ${issue}; nothing written.`);
      break;
  }
  if (receipt.matched) lines.push(`  Matched by ${receipt.matched.how === "key" ? "bug key" : `words (similarity ${receipt.matched.score})`}: "${receipt.matched.title}"`);
  lines.push(`  Receipt: bug-${receipt.bugKey} report-${receipt.reportKey}`);
  return lines;
}
