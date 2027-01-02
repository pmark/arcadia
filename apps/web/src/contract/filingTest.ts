/** The filing test the operator runs from Settings › Message filing (server/filingTest.ts). */
export interface FilingShares {
  right: number;
  wrongButSure: number;
  asked: number;
}

export interface FilingTest {
  state: "never" | "running" | "done" | "failed";
  /** What one press would send: at most this many past messages, to this model. */
  limit: number;
  model: string;
  startedAt?: string;
  finishedAt?: string;
  /** Why it didn't finish, in plain words. */
  problem?: string;
  messages?: number;
  projects?: FilingShares;
  threads?: FilingShares;
  /** How many of the threads it was scored against the operator had confirmed with Move. */
  threadsConfirmed?: number;
  /** Requests the model didn't answer. */
  unanswered?: number;
  /** Both scores met the bar: at least 85% right, under 5% wrong while sure. */
  passes?: boolean;
}
