/**
 * This device's side of pairing (docs/design/two-screen/README.md §3.1): a
 * stable id, the name the operator sees, the pairs it remembers and the
 * host's pairing calls. Pairing is routing between the operator's own
 * devices, never a credential: the pair grants nothing.
 */
import { useSyncExternalStore } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import {
  PAIR_ACCEPT_PATH,
  PAIR_OFFER_PATH,
  PAIR_PATH,
  PAIR_RESTORE_PATH,
  type Pair,
  type PairList,
  type PairOffer,
  type SessionRole
} from "../contract/session.ts";

const DEVICE_KEY = "arcadia.pairDevice";
const PAIRS_KEY = "arcadia.pairs";

let memoryId: string | null = null;
/** This browser's id while paired: kept in local storage, so a pair outlives the tab. */
export function pairDeviceId(): string {
  try {
    const have = localStorage.getItem(DEVICE_KEY);
    if (have) return have;
    const id = `p-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return (memoryId ??= `p-${Math.random().toString(36).slice(2, 12)}`);
  }
}

/** The plain name the other screen shows for this one, e.g. "iPhone" or "Mac". */
export function deviceName(ua: string = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/CrKey|SmartTV|Tizen|Web0S|AppleTV/i.test(ua)) return "TV";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Linux|CrOS/.test(ua)) return "Computer";
  return "This device";
}

// ---------- the pairs this device remembers ----------

const listeners = new Set<() => void>();
let cache: Pair[] | null = null;

function load(): Pair[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(PAIRS_KEY) ?? "[]") as unknown;
    cache = Array.isArray(parsed) ? (parsed as Pair[]).filter((p) => p && typeof p.id === "string" && p.stage && p.remote) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function store(next: Pair[]): void {
  cache = next;
  try {
    if (next.length) localStorage.setItem(PAIRS_KEY, JSON.stringify(next));
    else localStorage.removeItem(PAIRS_KEY);
  } catch {
    /* storage off: the pair lasts this page */
  }
  for (const fn of listeners) fn();
}

if (typeof window !== "undefined") {
  // Another tab of this browser paired or forgot.
  window.addEventListener("storage", (e) => {
    if (e.key !== PAIRS_KEY) return;
    cache = null;
    for (const fn of listeners) fn();
  });
}

export function rememberedPairs(): Pair[] {
  return load();
}

/** Keeps `pair` (newest first). One pair per stage and remote. */
export function rememberPair(pair: Pair): void {
  store([pair, ...load().filter((p) => p.id !== pair.id && !(p.stage.device === pair.stage.device && p.remote.device === pair.remote.device))]);
}

export function dropPair(id: string): void {
  if (load().some((p) => p.id === id)) store(load().filter((p) => p.id !== id));
}

/** Test seam. */
export function resetPairs(): void {
  cache = null;
  store([]);
}

/** The pairs this device remembers, live. */
export function usePairs(): Pair[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    () => []
  );
}

/** Which side of a pair this device is, or null when it isn't in it. */
export function sideOf(pair: Pair, me: string): SessionRole | null {
  return pair.stage.device === me ? "stage" : pair.remote.device === me ? "remote" : null;
}

/** The other side of a pair, as this device sees it. */
export function otherSide(pair: Pair, me: string) {
  return pair.stage.device === me ? pair.remote : pair.stage;
}

// ---------- the host's pairing calls ----------

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${OPERATOR_API_PREFIX}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new PairingError(json.message ?? `The host answered ${res.status}`, res.status);
  return json;
}

/** A refused pairing call; `status` 404 means the host doesn't know the code or the pair. */
export class PairingError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

const gone = (e: unknown) => e instanceof PairingError && e.status === 404;

/** The big screen asks for a code. */
export const offerPairing = () => call<PairOffer>("POST", PAIR_OFFER_PATH, { device: pairDeviceId(), name: deviceName() });

/** The phone enters the code; the pair is remembered here at once. */
export async function acceptPairing(code: string): Promise<Pair> {
  const { pair } = await call<{ pair: Pair }>("POST", PAIR_ACCEPT_PATH, { code, device: pairDeviceId(), name: deviceName() });
  rememberPair(pair);
  return pair;
}

/** Forget, from either side. This device forgets it too, also when the host already had. */
export async function forgetPairing(id: string): Promise<void> {
  try {
    await call<PairList>("DELETE", `${PAIR_PATH}/${encodeURIComponent(id)}`, { device: pairDeviceId() });
  } catch (e) {
    if (!gone(e)) throw e;
  }
  dropPair(id);
}

/**
 * Brings this device and the host into agreement when the session connects:
 * a pair the host made while this device's stream was down (a code accepted
 * a moment before it connected) is kept here; a pair only this device
 * remembers (the host keeps pairs in memory only, so a restart forgets them)
 * is handed back, and dropped here if the host refuses it because the other
 * side forgot it meanwhile.
 */
export async function reconcilePairs(me: string = pairDeviceId()): Promise<void> {
  const { pairs } = await call<PairList>("GET", PAIR_PATH);
  for (const pair of pairs) if (sideOf(pair, me) && !load().some((p) => p.id === pair.id)) rememberPair(pair);
  const known = new Set(pairs.map((p) => p.id));
  for (const pair of load()) {
    if (known.has(pair.id)) continue;
    try {
      await call<{ pair: Pair }>("POST", PAIR_RESTORE_PATH, { pair: { id: pair.id, stage: pair.stage, remote: pair.remote } });
    } catch (e) {
      if (gone(e)) dropPair(pair.id);
    }
  }
}
