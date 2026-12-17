/**
 * Starting a project's development service from a phone tap
 * (docs/design/library/where-it-runs.md §4.6, R21 for the PPN pilot).
 *
 * Only a service the operator configured on the host can start: its launcher
 * lives in the host's own file (server/devServices.ts), never in a project's
 * settings, a repo or a worker's report. A tap is a JSON POST, so a link
 * prefetch (always a GET) can't start anything; the status read never starts.
 * Staging and Production links stay plain links and open directly.
 */
import type { PlaceLink } from "./places.ts";
import { isLoopbackHost } from "./places.ts";
import { OperatorError } from "./operator.ts";

/** A development service with a launcher on this host: what the app may offer to start, and where it opens. */
export interface DevLauncherInfo {
  service: string;
  /** The stable address it opens at, cold or warm (the Mac's Tailnet name). */
  url: string;
  /** The loopback port it serves on, so a detected loopback link can be matched to it. */
  port: number;
}

/**
 * Where one service's start stands. `starting` until bounded readiness
 * passes, then `ready` (open `url`), or `failed` with the reason and whether
 * pressing again may help.
 */
export type DevServiceState =
  | { service: string; state: "idle"; url: string }
  | { service: string; state: "starting"; url: string; since: string }
  | { service: string; state: "ready"; url: string; since: string; /** False: it was already running and was opened as it was. */ relaunched: boolean }
  | { service: string; state: "failed"; url: string; since: string; message: string; retry: boolean };

/**
 * The launcher a link's tap goes through, or null when the link opens
 * directly. Only a development link has one: Staging and Production never
 * start anything. A link matches by its service name, by the launcher's own
 * address, or as a loopback address on the launcher's port.
 */
export function launcherFor(link: Pick<PlaceLink, "kind" | "env" | "service" | "url">, launchers: readonly DevLauncherInfo[] | undefined): DevLauncherInfo | null {
  if (!launchers?.length) return null;
  if (link.env ? link.env !== "development" : link.kind !== "dev") return null;
  const byName = link.service ? launchers.find((l) => l.service.toLowerCase() === link.service!.toLowerCase()) : undefined;
  if (byName) return byName;
  let url: URL;
  try {
    url = new URL(link.url);
  } catch {
    return null;
  }
  return (
    launchers.find((l) => {
      try {
        return new URL(l.url).origin === url.origin;
      } catch {
        return false;
      }
    }) ?? launchers.find((l) => isLoopbackHost(url.hostname) && Number(url.port || (url.protocol === "https:" ? 443 : 80)) === l.port) ?? null
  );
}

/** How long the app keeps asking while a service starts, beyond the host's own bound. */
export const DEV_POLL_EVERY_MS = 1_000;
export const DEV_POLL_MAX_MS = 11 * 60_000;

/** What the phone says when the Mac that runs Arcadia doesn't answer at all. */
export const DEV_OFFLINE = "Can't reach the Mac that runs Arcadia. Check that it is on and on the Tailnet, then try again.";

export interface DevOpenDeps {
  open(slug: string, service: string): Promise<DevServiceState>;
  status(slug: string, service: string): Promise<DevServiceState>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Each state as it changes, for the row's line. */
  onState?: (state: DevServiceState) => void;
}

/**
 * One tap: ask the host to start or reuse the service, then follow its
 * status until it is ready or fails. A host that can't be reached is a
 * failure with retry. Never throws.
 */
export async function runDevOpen(slug: string, launcher: DevLauncherInfo, deps: DevOpenDeps): Promise<DevServiceState> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const fail = (message: string, retry = true): DevServiceState => ({ service: launcher.service, state: "failed", url: launcher.url, since: new Date(now()).toISOString(), message, retry });
  const say = (state: DevServiceState) => {
    deps.onState?.(state);
    return state;
  };
  const started = now();
  let state: DevServiceState;
  try {
    state = say(await deps.open(slug, launcher.service));
  } catch (error) {
    return say(unreachable(error) ? fail(DEV_OFFLINE) : fail(messageOf(error), retryable(error)));
  }
  while (state.state === "starting" || state.state === "idle") {
    if (now() - started > DEV_POLL_MAX_MS) return say(fail(`${launcher.service} didn't finish starting. Try again.`));
    await sleep(DEV_POLL_EVERY_MS);
    try {
      state = say(await deps.status(slug, launcher.service));
    } catch (error) {
      return say(unreachable(error) ? fail(DEV_OFFLINE) : fail(messageOf(error), retryable(error)));
    }
  }
  return state;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** fetch rejects with a TypeError when the host doesn't answer at all (offline, off the Tailnet). */
const unreachable = (error: unknown) => error instanceof TypeError;
/** A missing launcher (not_found) or a refused request (invalid) won't change on a second press; anything else may. */
const retryable = (error: unknown) => !(error instanceof OperatorError && (error.code === "not_found" || error.code === "invalid"));
