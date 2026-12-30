import { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { connect } from "node:tls";
import { raiseCard } from "./cards.js";
import { privateAddress, publicSiteReader, type ReleaseProject } from "./releases.js";
import { withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";

type RenewalKind = "certificate" | "domain";
export type RenewalReader = (kind: RenewalKind, name: string) => Promise<string | null>;
const DAY = 86_400_000;
const LEAD_DAYS = { certificate: 14, domain: 30 };

async function certificateExpiry(host: string): Promise<string | null> {
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => privateAddress(address))) return null;
  // Use the validated address for the connection and the public name for TLS verification.
  return new Promise((resolve, reject) => {
    const socket = connect({ host: addresses[0].address, port: 443, servername: host }, () => {
      const expiry = socket.getPeerCertificate().valid_to;
      socket.destroy();
      resolve(expiry ?? null);
    });
    socket.setTimeout(10_000, () => socket.destroy(new Error("Certificate read timed out.")));
    socket.once("error", reject);
  });
}

export const publicRenewalReader: RenewalReader = async (kind, name) => {
  if (kind === "certificate") return certificateExpiry(name);
  const { status, body } = await publicSiteReader(`https://rdap.org/domain/${name}`);
  if (status !== 200) return null;
  const data = JSON.parse(body) as { events?: { eventAction?: string; eventDate?: string }[] };
  return data.events?.find((event) => event.eventAction === "expiration")?.eventDate ?? null;
};

type RenewalCheck = { at: string; expiresAt: string | null };

/** Read each owned name daily. Repeated reads and restarts share the same request. */
export async function checkProductRenewals(store: LoopStore, projects: ReleaseProject[], read: RenewalReader, now: Date): Promise<void> {
  const targets = new Map<string, { project: ReleaseProject; kind: RenewalKind; name: string }>();
  for (const project of projects) {
    for (const page of project.customerPages ?? []) {
      if (!page.domain) continue;
      for (const [kind, name] of [["certificate", new URL(page.url).hostname], ["domain", page.domain]] as const) {
        const key = `${kind}:${name}`;
        if (!targets.has(key)) targets.set(key, { project, kind, name });
      }
    }
  }
  if (!targets.size) return;
  const file = path.join(store.stateDir, "product-renewals.json");
  const load = (): Record<string, RenewalCheck> => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, RenewalCheck>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return {};
    }
  };
  const last = load();
  const at = now.toISOString();
  const results = await Promise.all([...targets].filter(([key]) => !last[key] || now.getTime() - Date.parse(last[key].at) >= DAY)
    .map(async ([key, { kind, name }]) => {
      const expiry = await read(kind, name).catch(() => null);
      const date = Date.parse(expiry ?? "");
      return [key, { at, expiresAt: Number.isFinite(date) ? new Date(date).toISOString() : null }] as const;
    }));
  withFileLock(file, () => {
    const checks = load();
    let changed = false;
    for (const [key, result] of results) {
      if (checks[key] && checks[key].at >= result.at) continue;
      checks[key] = result;
      changed = true;
    }
    if (changed) writeJsonAtomic(file, checks, 0o600);
    const cards = store.readCards().cards;
    const renewed = cards.filter((card) => !card.answer && [...targets].some(([key]) => {
      const prefix = `renewal:${key}:`;
      const expiresAt = checks[key]?.expiresAt;
      return expiresAt && card.questionKey.startsWith(prefix) && card.questionKey.slice(prefix.length) < expiresAt;
    }));
    const due = [...targets].flatMap(([key, target]) => {
      const expiresAt = checks[key]?.expiresAt;
      return expiresAt && Date.parse(expiresAt) - now.getTime() <= LEAD_DAYS[target.kind] * DAY
        ? [{ ...target, expiresAt, questionKey: `renewal:${key}:${expiresAt}` }] : [];
    }).filter(({ questionKey }) => !cards.some((card) => card.questionKey === questionKey));
    if (!due.length && !renewed.length) return;
    store.updateCards((journal) => {
      for (const card of journal.cards) {
        if (!card.answer && renewed.some(({ id }) => id === card.id)) {
          card.answer = { optionId: null, note: "A public check found a later expiration date.", by: "arcadia", answeredAt: at };
        }
      }
      for (const { project, kind, name, expiresAt, questionKey } of due) {
        raiseCard(journal, {
          kind: "needs-you", project: project.slug, taskId: null, questionKey,
          title: `Check ${name}'s ${kind} renewal`,
          body: `The recorded ${kind} expiration for ${name} is ${expiresAt.slice(0, 10)} (UTC). Check renewal with your ${kind === "domain" ? "registrar" : "hosting provider"} to keep the site reachable.`,
          links: [`https://${name}/`], options: [
            { id: "handled", label: "Mark handled", consequence: "Closes the request after you confirm renewal." },
            { id: "accept-expiration", label: "Accept expiration", consequence: "Closes the request. The site may become unreachable." }
          ], recommended: "handled"
        }, now);
      }
    });
  });
}
