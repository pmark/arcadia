/** Public surface of the simplified production loop. Off by default; see rails.ts. */
export * from "./types.js";
export { LoopApi, type CardQuery, type LoopStatus, type ProjectSummary } from "./api.js";
export { LoopStore } from "./store.js";
export { parseQuickTask, type QuickTask } from "./model.js";
export { PERSONAS, buildPersonaBrief, type Persona } from "./personas.js";
export { LOOP_FLAG_ENV, loopGate, type GateState } from "./rails.js";
export { runTick, type TickDeps, type TickReport } from "./tick.js";
export { CliWorkerLauncher, parseWorkerOutcome } from "./workers.js";
export { dryRunLoop, type DryRunOptions, type DryRunReport, type SimulatedOutcome } from "./dryRun.js";
