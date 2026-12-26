/** The Lab store's four calls, as a piece sees them on the Operator app and on the public site. */
export interface PieceLab {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}
export declare const labPieceScenario: (lab: PieceLab) => Promise<unknown[]>;
export declare const labPieceScenarioSeen: unknown[];
