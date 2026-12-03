import { isPatchEquivalent } from "../../src/git/worktrees.js";
import { resetTerminalProofsForTests } from "../../src/production/terminalCandidates.js";

/**
 * The landing proof of a terminal candidate runs in the background in production (#3264), which a single-threaded fixture
 * cannot await. A fixture that wants the earlier verdict inside one tick injects this runner: the same `isPatchEquivalent`
 * proof, answered at once, through the shipped queue and cache code (not a different path).
 */
export const syncProofRunner = (cwd: string, base: string, branch: string): "equivalent" | "not_equivalent" =>
  isPatchEquivalent(cwd, base, branch) ? "equivalent" : "not_equivalent";

/** Install the synchronous proof runner and forget every cached proof. Call at module top and again wherever a test reset the proofs. */
export function useSyncTerminalProofs(): void {
  resetTerminalProofsForTests({ run: syncProofRunner });
}
