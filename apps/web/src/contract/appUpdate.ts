/**
 * The app updating itself onto the latest merged code, on the operator's
 * press (operator, 2026-12-13). Shared by server/selfRestart.ts and the browser.
 *
 *   GET  /app/update   what is running, and how many merged changes it is behind
 *   POST /app/update   install, build and restart onto them once nothing would be lost
 */

export const APP_UPDATE_PATH = "/app/update" as const;

/**
 * current: running the latest; behind: newer code is merged; preparing:
 * pulling, installing and building; waiting: built, holding until the work in
 * `waitingOn` finishes; restarting: the app is about to stop and start again;
 * failed: the last try failed (`error` says why) and the old app keeps running.
 */
export type AppUpdateState = "current" | "behind" | "preparing" | "waiting" | "restarting" | "failed";

export interface AppUpdateView {
  /** False when this app can't restart itself (not run under ARCADIA_APP_SELF_RESTART=1); nothing else is filled. */
  on: boolean;
  /** The commit the running app was started on. */
  running: string | null;
  /** The newest merged commit known. */
  latest: string | null;
  /** Merged commits since `running` that change the app (docs alone don't count). */
  behind: number;
  state: AppUpdateState;
  /** What a waiting restart holds for, in plain words ("a review", "Rowan's reply"). */
  waitingOn: string[];
  error?: string;
}

export const APP_UPDATE_OFF: AppUpdateView = { on: false, running: null, latest: null, behind: 0, state: "current", waitingOn: [] };
