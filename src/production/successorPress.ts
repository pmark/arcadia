import type { DayGrantPressKind } from "../operatorActions/startRunDayGrant.js";
import { CARD_NOT_DERIVED, DERIVED_CARD_MAX_ACTIONS, type DeriveResult, type DerivedCard, type FailedBatchClearance } from "../operatorActions/startRunDerive.js";
import type { ReplayCheck } from "../operatorActions/startRunReplayReceipt.js";

/**
 * The successor-press step of the host timer. While a standing grant is open it mints, checks and presses the next START card
 * after each clean batch, so no card waits unpressed and no agent turn is needed between batches. It is a pure decision over
 * injected ports (`src/commands/productionSuccessor.ts` holds the real ones): it adds no authority. The card is the one
 * `deriveStartCard` returns, the press is the delegated press the /actions runner already records, and every check the executor
 * runs at the press still runs. A refusal is final for the grant until its recorded cause is cleared.
 */
export const SUCCESSOR_STATE_SCHEMA = "arcadia-successor-press-state-v1";
/**
 * The slug of the step's own Off for the activation at policy revision `revision`: the CLI composes the request id
 * `rowan-off-<slug>`, which does not end a standing grant. A request id is recorded once and replays silently afterwards, so each
 * activation needs its own: the revision only grows, is the one the scope-complete reading is for, and is the same on a retry of
 * the same activation. Lowercase words joined by `-`, as `ROWAN_OFF_REQUEST` requires.
 */
export const successorOffSlug = (revision: number): string => `successor-press-scope-complete-rev-${revision}`;
/** Consecutive main-moved retirements the step tolerates; the next one ends the step with one ping. */
export const SUCCESSOR_MAIN_MOVED_RETRY_BOUND = 3;
/** Wall-clock limits of the two checks the step runs on a minted card; `src/commands/productionSuccessor.ts` passes them to the real runs. */
export const SUCCESSOR_REPLAY_TIMEOUT_MS = 30 * 60_000;
export const SUCCESSOR_PREFLIGHT_TIMEOUT_MS = 10 * 60_000;

/** Why the step pressed nothing and stays quiet: recorded on the run, never pinged. */
export type SuccessorSkip =
  | "GRANT_NOT_OPEN" | "PRODUCTION_NOT_OFF" | "BATCH_NOT_CLEAN" | "MAIN_CHECKS_NOT_GREEN" | "CARD_HELD" | "HOST_NOT_QUIET" | "NOTHING_READY" | "STEP_ENDED" | "ALREADY_PRESSED" | "MAIN_MOVED";
/**
 * The host-load margin of the step (Issue #3328): above it the step skips `HOST_NOT_QUIET` before it mints, after its own replay and
 * right before it presses. It sits under P2's own refusal (the card's quiet-host sample refuses above load1 8), so a press the step
 * makes is one the card will not refuse for load. It is a skip, never a refusal: it does not end the grant or count toward
 * Decision 0173's re-press budget, and P2's threshold is unchanged.
 */
export const HOST_QUIET_MARGIN_LOAD1 = 6;
/**
 * P2's beat-gap bounds (`scripts/start-run.sh` `QUIET_HOST_MAX_GAP_MS` and `QUIET_HOST_PAIR_GAP_MS`, Issue #3189). Right before it
 * presses, the step samples the worker's usage beat and skips `HOST_NOT_QUIET` on what P2 would refuse (Issue #3360): load1 alone
 * passes hosts whose beat gaps P2 then refuses, and a P2 refusal makes the next press a counted re-press (Decision 0173).
 */
export const HOST_QUIET_MAX_GAP_MS = 25_000;
export const HOST_QUIET_PAIR_GAP_MS = 22_000;
/** One read of `.arcadia/worker-claude-usage-heartbeat.json`: the beat's own time and its age when read, or null when unreadable. */
export interface WorkerBeatSample { at: number | null; ageMs: number | null }

export interface SuccessorEnd { code: string; message: string; at: string; press: string | null; pingId: string | null }
export interface SuccessorState {
  schema: typeof SUCCESSOR_STATE_SCHEMA;
  /** `<approval card>/<approval run>` of the open standing grant the record belongs to; another grant starts a clean record. */
  grant: string | null;
  /** Set by a refusal: the step does nothing more for this grant until the recorded cause clears. */
  ended: SuccessorEnd | null;
  pressed: Array<{ card: string; runId: string; at: string }>;
  /** Policy revisions at which the step issued its scope-complete Off. */
  offs: number[];
  /** Consecutive cards retired because main moved, with the latest receipt; a press resets the count. */
  mainMoved?: { count: number; last: { card: string; from: string; to: string; at: string } | null };
}
export const emptySuccessorState = (): SuccessorState => ({ schema: SUCCESSOR_STATE_SCHEMA, grant: null, ended: null, pressed: [], offs: [] });

export interface SuccessorProduction {
  desiredState: "active" | "inactive" | "unknown";
  liveAdmissions: number;
  /** Active, nothing left in scope: the tick has recorded `managed_production.scope_complete` for the live policy revision. */
  scopeComplete: boolean;
  revision: number;
}
export interface SuccessorPorts {
  now: Date;
  grant(): { open: boolean; plan: string | null; approvalCard: string | null; approvalRun: string | null };
  production(): SuccessorProduction;
  /** The latest START press and how production's record reads it, or null before any. `unsettled` is a press whose batch has not ended. */
  batch(): { press: string; kind: DayGrantPressKind | "unsettled" } | null;
  /** origin main now, read at the failing check; null when it cannot be read. */
  originMain(): string | null;
  mainChecks(): { green: boolean; detail: string };
  /** Governed START card holds that are not yet consumed. */
  holds(): string[];
  /** The host's load1 now (Issue #3328), or null when it cannot be read. Never throws. */
  hostLoad1(): number | null;
  /** Reads of the worker's usage beat over a short window, as P2 samples it (Issue #3360). Never throws. */
  workerBeatSample(): WorkerBeatSample[];
  /** The recorded cause, pre-mortem pointer and merged fix for a failed press, or null. */
  clearance(press: string): FailedBatchClearance | null;
  derive(clearance: FailedBatchClearance | null): DeriveResult;
  /** Writes `<id>.json`, `<id>.sh` and `reviewed/<id>.json` exactly as derived. */
  mint(card: DerivedCard): void;
  /** Runs the replay for the minted card and returns the check the press reads. */
  replay(card: DerivedCard): ReplayCheck;
  /** Records the card's pre-press check on its reviewed manifest as `premortem`. */
  recordPrePress(card: DerivedCard, pointer: string): void;
  /** The card's own `preflight` phases (P0 to P2, no mutation): the press needs a passing one from the last 2 hours. */
  preflight(card: string): { ok: true } | { ok: false; code: string; message: string };
  /** The delegated press through the /actions runner. */
  press(card: string): { ok: true; runId: string } | { ok: false; code: string; message: string };
  /** Removes a minted card that was not pressed, so the library never holds an unpressed delegated card. */
  retire(card: string): void;
  /** Queues one operator ping under an episode key; returns its id. */
  ping(input: { message: string; key: string }): string;
  /** `arcadia production deactivate --rowan-off <slug>`: Rowan's own Off, which does not end a standing grant. */
  off(slug: string): void;
}

export type SuccessorOutcome =
  | { kind: "pressed"; card: string; runId: string; actions: string[]; offIssued: boolean }
  | { kind: "skipped"; reason: SuccessorSkip; detail: string; offIssued: boolean }
  | { kind: "refused"; code: string; message: string; pingId: string | null; offIssued: boolean };
export interface SuccessorResult { state: SuccessorState; outcome: SuccessorOutcome }

/** Derivation refusals that mean "nothing to press yet" rather than "something is wrong". */
const QUIET_DERIVATIONS = new Set(["NO_READY_ACTIONS", "OPERATOR_ITEM_FIRST", "PRODUCTION_NOT_INACTIVE", "GRANT_NOT_OPEN"]);

const pinnedRevision = (card: DerivedCard): string | null => {
  const pins = (card.descriptor as { startRun?: { reviewedRevision?: unknown } }).startRun;
  return typeof pins?.reviewedRevision === "string" ? pins.reviewedRevision : null;
};

/** The evidence the skip names when the host is not quiet enough to press, or null when it is (Issue #3328). */
const hostNotQuiet = (ports: SuccessorPorts): string | null => {
  const load = ports.hostLoad1();
  if (load === null || !Number.isFinite(load)) return "host not quiet: load1 could not be read";
  return load > HOST_QUIET_MARGIN_LOAD1 ? `host not quiet: load1 ${load} (above ${HOST_QUIET_MARGIN_LOAD1}; P2 refuses above 8)` : null;
};

/**
 * The evidence the skip names when the sampled beat gaps would fail P2's quiet-host bounds, or null when they pass. Mirrors P2: the
 * gaps are the differences between the distinct beats seen plus the age of the last read; any unreadable read fails closed.
 */
export function beatGapsNotQuiet(samples: WorkerBeatSample[]): string | null {
  if (samples.length === 0) return "host not quiet: the worker heartbeat was not sampled";
  const unread = samples.filter((sample) => sample.at === null || sample.ageMs === null || !Number.isFinite(sample.at) || !Number.isFinite(sample.ageMs)).length;
  if (unread > 0) return `host not quiet: the worker heartbeat could not be read at ${unread} of ${samples.length} samples`;
  const beats = [...new Set(samples.map((sample) => sample.at as number))].sort((a, b) => a - b);
  const gaps = [...beats.slice(1).map((beat, index) => beat - beats[index]), samples[samples.length - 1].ageMs as number];
  const s = (ms: number): string => (Math.floor(ms / 100) / 10).toString();
  const maxGap = Math.max(...gaps);
  if (maxGap > HOST_QUIET_MAX_GAP_MS) return `host not quiet: a beat gap of ${s(maxGap)} s (P2 refuses above ${s(HOST_QUIET_MAX_GAP_MS)} s)`;
  if (gaps.some((gap, index) => index > 0 && gap > HOST_QUIET_PAIR_GAP_MS && gaps[index - 1] > HOST_QUIET_PAIR_GAP_MS)) {
    return `host not quiet: two consecutive beat gaps above ${s(HOST_QUIET_PAIR_GAP_MS)} s (P2 refuses on that)`;
  }
  return null;
}

const refusalPing = (code: string, message: string, grant: string): string =>
  `🚨 Successor press refused (${code}): ${message.slice(0, 300)} The step is ended for standing grant ${grant}; nothing was pressed.`;

/** The Off is issued at most once per policy revision (under that revision's own request id), and only for a finished scope with no live admissions. */
function offAtScopeComplete(ports: SuccessorPorts, state: SuccessorState): { issued: boolean; production: SuccessorProduction } {
  const production = ports.production();
  if (production.desiredState !== "active" || production.liveAdmissions !== 0 || !production.scopeComplete || state.offs.includes(production.revision)) return { issued: false, production };
  state.offs.push(production.revision);
  ports.off(successorOffSlug(production.revision));
  return { issued: true, production: ports.production() };
}

/**
 * One timer run. `prior` is the state read from disk; the returned state is what to write back. The step never throws for a
 * refusal: it records it, pings once, and ends for the grant.
 */
export function runSuccessorPressStep(ports: SuccessorPorts, prior: SuccessorState): SuccessorResult {
  const grant = ports.grant();
  const grantKey = grant.open && grant.approvalCard && grant.approvalRun ? `${grant.approvalCard}/${grant.approvalRun}` : null;
  let state: SuccessorState = grantKey !== null && prior.grant === grantKey ? { ...prior, pressed: [...prior.pressed], offs: [...prior.offs], ...(prior.mainMoved ? { mainMoved: { ...prior.mainMoved } } : {}) } : { ...emptySuccessorState(), grant: grantKey };
  const skip = (reason: SuccessorSkip, detail: string, offIssued = false): SuccessorResult => ({ state, outcome: { kind: "skipped", reason, detail, offIssued } });
  if (grantKey === null) return skip("GRANT_NOT_OPEN", "no standing grant is open");

  // An ended step retries only its own undelivered ping, and resumes only when a failed batch's recorded clearance now exists.
  if (state.ended) {
    const ended = state.ended;
    const clearedNow = ended.code === "FAILED_BATCH_NEEDS_FIX" && ended.press !== null && ports.clearance(ended.press) !== null;
    if (!clearedNow) {
      if (ended.pingId === null) {
        const pingId = ports.ping({ message: refusalPing(ended.code, ended.message, grantKey), key: `successor-press-refused-${grantKey}-${ended.code}` });
        state = { ...state, ended: { ...ended, pingId } };
      }
      return skip("STEP_ENDED", `${ended.code}: ${ended.message}`);
    }
    state = { ...state, ended: null };
  }

  const { issued: offIssued, production } = offAtScopeComplete(ports, state);
  const refuse = (code: string, message: string, press: string | null, minted: DerivedCard | null = null): SuccessorResult => {
    if (minted) ports.retire(minted.id);
    if (minted && (code === CARD_NOT_DERIVED || code === "ORIGIN_MOVED")) {
      // Retryable only when main itself moved since the card was pinned; the same code with main unchanged stays sticky.
      const from = pinnedRevision(minted);
      let to: string | null;
      try { to = ports.originMain(); } catch { to = null; }
      if (from !== null && to !== null && from !== to) {
        const count = (state.mainMoved?.count ?? 0) + 1;
        if (count <= SUCCESSOR_MAIN_MOVED_RETRY_BOUND) {
          state = { ...state, mainMoved: { count, last: { card: minted.id, from, to, at: ports.now.toISOString() } } };
          return skip("MAIN_MOVED", `retired ${minted.id}: main moved ${from.slice(0, 12)} -> ${to.slice(0, 12)} before the press (${code}); a fresh card is derived on a later tick (retry ${count} of ${SUCCESSOR_MAIN_MOVED_RETRY_BOUND})`);
        }
        message = `main moved ${from.slice(0, 12)} -> ${to.slice(0, 12)} on more than ${SUCCESSOR_MAIN_MOVED_RETRY_BOUND} consecutive derivations (retry bound); last refusal ${code}: ${message}`;
      }
    }
    // The end is recorded before the page is queued, so a failed queue is retried next run under the same key.
    const ended: SuccessorEnd = { code, message, at: ports.now.toISOString(), press, pingId: null };
    state = { ...state, ended };
    let pingId: string | null = null;
    try {
      pingId = ports.ping({ message: refusalPing(code, message, grantKey), key: `successor-press-refused-${grantKey}-${code}` });
      state = { ...state, ended: { ...ended, pingId } };
    } catch { /* the next run finds the undelivered ping on the ended record and queues it again */ }
    return { state, outcome: { kind: "refused", code, message, pingId, offIssued } };
  };

  if (production.desiredState !== "inactive") return skip("PRODUCTION_NOT_OFF", `production is ${production.desiredState}${production.scopeComplete ? "" : "; its scope is not complete"}`, offIssued);
  const batch = ports.batch();
  const failed = batch?.kind === "failed-attempt";
  if (batch?.kind === "unsettled") return skip("BATCH_NOT_CLEAN", `the latest press ${batch.press} has not finished`, offIssued);
  let clearance: FailedBatchClearance | null = null;
  if (failed) {
    clearance = ports.clearance(batch.press);
    if (!clearance) return refuse("FAILED_BATCH_NEEDS_FIX", `the latest press ${batch.press} failed; the press waits for an independent pre-mortem pointer and a merged fix for the named cause`, batch.press);
  }
  const checks = ports.mainChecks();
  if (!checks.green) return skip("MAIN_CHECKS_NOT_GREEN", checks.detail, offIssued);
  const holds = ports.holds();
  if (holds.length > 0) return skip("CARD_HELD", holds.join("; "), offIssued);

  const derived = ports.derive(clearance);
  if (!derived.ok) {
    if (QUIET_DERIVATIONS.has(derived.reason)) return skip("NOTHING_READY", `${derived.reason}: ${derived.message}`, offIssued);
    return refuse(derived.reason, derived.message, batch?.press ?? null);
  }
  const { card } = derived;
  if (card.actions.length === 0 || card.actions.length > DERIVED_CARD_MAX_ACTIONS) return refuse("CARD_INVALID", `the derived card pins ${card.actions.length} Actions, outside 1 to ${DERIVED_CARD_MAX_ACTIONS}`, batch?.press ?? null);
  if (state.pressed.some((entry) => entry.card === card.id)) return skip("ALREADY_PRESSED", `card ${card.id} was already pressed`, offIssued);

  // Issue #3328: a busy host refuses the card's own quiet-host sample, so the step reads load before it mints and skips instead.
  // A skip retires nothing it minted and is not a refusal: the next tick derives and checks a fresh card.
  const quietSkip = (when: string): SuccessorResult | null => {
    const notQuiet = hostNotQuiet(ports);
    return notQuiet === null ? null : skip("HOST_NOT_QUIET", `${notQuiet} ${when}; retrying on a later tick`, offIssued);
  };
  const beforeMint = quietSkip("before the card is minted");
  if (beforeMint) return beforeMint;

  // Mint, check and press in this one run: a failed check retires the card, so the library never holds an unpressed one past
  // its lifetime.
  ports.mint(card);
  const replay = ports.replay(card);
  if (!replay.ok) return refuse(replay.code ?? "REPLAY_REQUIRED", replay.detail, batch?.press ?? null, card);
  const afterReplay = quietSkip("after the replay");
  if (afterReplay) { ports.retire(card.id); return afterReplay; }
  ports.recordPrePress(card, failed ? clearance!.premortem : `replays/${card.id}.json`);
  const preflight = ports.preflight(card.id);
  if (!preflight.ok) return refuse(preflight.code, preflight.message, batch?.press ?? null, card);
  const beforePress = quietSkip("before the press");
  if (beforePress) { ports.retire(card.id); return beforePress; }
  // Issue #3360: the last check before the press also samples the beat, so a host P2 would refuse on beat gaps is a skip here.
  const beatGaps = beatGapsNotQuiet(ports.workerBeatSample());
  if (beatGaps) { ports.retire(card.id); return skip("HOST_NOT_QUIET", `${beatGaps} before the press; retrying on a later tick`, offIssued); }
  const pressed = ports.press(card.id);
  if (!pressed.ok) return refuse(pressed.code, pressed.message, batch?.press ?? null, card);
  state = { ...state, pressed: [...state.pressed, { card: card.id, runId: pressed.runId, at: ports.now.toISOString() }], mainMoved: { count: 0, last: state.mainMoved?.last ?? null } };
  return { state, outcome: { kind: "pressed", card: card.id, runId: pressed.runId, actions: card.actions, offIssued } };
}
