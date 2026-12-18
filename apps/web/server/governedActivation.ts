import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { validateOperatorScriptContract } from "../../../src/operatorActions/libraryContract.js";
import { OPERATOR_LIBRARY_RELATIVE } from "../../../src/operatorActions/projectLibraries.js";
import { OperatorError } from "../src/contract/operator.ts";
import type { ActivationCard, ActivationProblem } from "../src/contract/governedActivation.ts";

/** Tailscale Serve strips incoming identity headers and supplies its authenticated user's login.
 * Trust only a loopback proxy and an explicit host-configured principal. Local host processes
 * are trusted, as with the existing host operator library; headers alone are never identity. */
export function authenticatedActivation(req: IncomingMessage, principal: string | undefined): boolean {
 const peer = req.socket.remoteAddress;
 if (!principal?.trim() || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer ?? "")) return false;
 if (req.headers["tailscale-user-login"] !== principal.trim()) return false;
 try {
  if (req.method === "GET" && !req.headers.origin) return new URL(`https://${req.headers.host ?? ""}`).hostname.endsWith(".ts.net");
  const origin = new URL(req.headers.origin ?? "");
  return origin.protocol === "https:" && origin.host === req.headers.host && origin.hostname.endsWith(".ts.net");
 } catch { return false; }
}
/** Why approval is off on this host before any request arrives, or null when it is configured. */
export function activationSetup(principal: string | undefined): string | null {
 return principal?.trim() ? null : "Approve is off on this Mac: the Operator app doesn't know your Tailscale login, so it can't tell that the press is yours. Restart the app with ARCADIA_OPERATOR_LOGIN set to your Tailscale login (the Mac's Tailscale menu shows it), then reload this page.";
}
export function activationLibrary(env: NodeJS.ProcessEnv = process.env): string {
 return path.join(env.ARCADIA_OPERATOR_SCRIPT_LIBRARY?.trim() || path.join(os.homedir(), "Dev/MR/Arcadia/arcadia", OPERATOR_LIBRARY_RELATIVE), "operator-app");
}
/** Whether the process that wrote a "running" receipt still exists. Unknown pids count as alive, so a live run is never offered again. */
export function alive(pid: unknown): boolean {
 if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return true;
 try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}
export function loadActivation(library: string, id: string) {
 if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new OperatorError("invalid", "Invalid activation identifier");
 const root = realpathSync(library);
 const canonical = realpathSync(path.dirname(library));
 const repo = realpathSync(path.resolve(canonical, "../../.."));
 if (lstatSync(library).isSymbolicLink() || lstatSync(path.dirname(library)).isSymbolicLink()) throw new OperatorError("invalid", "Operator app library and parent cannot be symlinks");
 if (root !== path.join(canonical, "operator-app") || canonical !== path.join(repo, OPERATOR_LIBRARY_RELATIVE)) throw new OperatorError("invalid", "The fixed operator-app directory in Arcadia's primary library is required");
 const common = execFileSync("git", ["-C", repo, "rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim();
 if (realpathSync(path.resolve(repo, common)) !== path.join(repo, ".git")) throw new OperatorError("invalid", "Candidate libraries are refused");
 const file = path.join(root, `${id}.json`), script = path.join(root, `${id}.sh`);
 if (realpathSync(file) !== file || realpathSync(script) !== script || !statSync(file).isFile() || !statSync(script).isFile() || !(statSync(script).mode & 0o111)) throw new OperatorError("invalid", "A confined regular executable library pair is required");
 const bytes = readFileSync(file);
 const d = validateOperatorScriptContract(JSON.parse(bytes.toString("utf8")), id, readFileSync(script, "utf8"));
 const pin = d.planActivation;
 const other = ["project", "startRun", "dayGrant", "standingGrant", "planAmendment", "workspaceConfigEdit", "agentAsk", "agentAskSettlement", "agentAskRejections", "completionSupplement", "next_after"];
 if (!pin || pin.envelope.previousPlan !== null || pin.publication.mode !== "local-review" || d.kind !== undefined || other.some((key) => key in d)) throw new OperatorError("invalid", "Only standalone first activation for local review is supported");
 const digest = createHash("sha256").update(bytes).digest("hex");
 let receipt: ActivationCard["receipt"] = null;
 try {
  const saved = JSON.parse(readFileSync(path.join(root, "runs/receipts", `${id}.json`), "utf8")) as Record<string, unknown>;
  if (saved.descriptorSha256 !== digest) throw new OperatorError("conflict", "Existing receipt belongs to different descriptor bytes; preserve and reconcile it");
  if (saved.schema !== "arcadia-plan-amendment-receipt-v1" || saved.id !== id || ![saved.status, saved.reason, saved.message, saved.next].every((v) => typeof v === "string")) throw new OperatorError("conflict", "Preserve and reconcile the unreadable activation receipt");
  receipt = { status: String(saved.status), reason: String(saved.reason), message: String(saved.message), next: String(saved.next) };
  if (receipt.status === "running" && !alive(saved.pid)) receipt.stale = true;
 } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
 const view: ActivationCard = { id, digest, title: d.title, project: pin.envelope.project, plan: pin.envelope.plan, revision: pin.checkout.reviewedBase, action: pin.envelope.action, model: pin.settlement.model, effort: pin.settlement.effort, actions: pin.envelope.queueSegment, effect: d.desired_effect, does: d.authority.does, never: d.authority.never_does, receipt };
 return { file, view };
}
/** True for a descriptor that asks for a Plan activation, or one too broken to tell; false for other descriptor kinds. */
function isActivationFile(file: string): boolean {
 try { const d = JSON.parse(readFileSync(file, "utf8")) as unknown; return !!d && typeof d === "object" && "planActivation" in d; }
 catch { return true; }
}
export function createGovernedActivations(library = activationLibrary()) {
 const running = new Set<string>();
 return {
  list(): { items: ActivationCard[]; problems: ActivationProblem[] } {
   let names: string[];
   try { names = readdirSync(library).filter((n) => n.endsWith(".json")); }
   catch { throw new OperatorError("unavailable", "The primary operator library is unavailable"); }
   const items: ActivationCard[] = [], problems: ActivationProblem[] = [];
   for (const name of names) {
    const id = name.slice(0, -5);
    // Only Plan activation cards belong here; any other descriptor kind is not this card's business.
    if (!isActivationFile(path.join(library, name))) continue;
    try {
     const { view } = loadActivation(library, id);
     // Only this process can know its own run is still going; its receipt may not say so yet.
     if (view.receipt?.stale && running.has(id)) delete view.receipt.stale;
     items.push(view);
    } catch (error) {
     // The list is readable without approval identity: say only the fixed refusal words, never a path from a system error.
     problems.push({ id, message: error instanceof OperatorError ? error.message : "The card file couldn't be read" });
    }
   }
   return { items, problems };
  },
  async approve(input: unknown): Promise<ActivationCard> {
   const b = input as Record<string, unknown> | null;
   if (!b || Object.keys(b).sort().join(",") !== "digest,id" || typeof b.id !== "string" || typeof b.digest !== "string" || !/^[a-f0-9]{64}$/.test(b.digest)) throw new OperatorError("invalid", "Exactly id and descriptor digest are required");
   const { view } = loadActivation(library, b.id);
   if (view.digest !== b.digest) throw new OperatorError("conflict", "Reviewed descriptor changed; read the approval again");
   if (running.has(b.id)) throw new OperatorError("conflict", "This activation is running; read its durable receipt");
   let worker: string, loader: string;
   try {
    worker = realpathSync(fileURLToPath(new URL("./governedActivationWorker.ts", import.meta.url)));
    loader = createRequire(import.meta.url).resolve("tsx");
   } catch { throw new OperatorError("unavailable", "The installed Operator app requires its governed activation worker and local tsx loader; no activation was run"); }
   running.add(b.id);
   try {
    await new Promise<void>((resolve, reject) => {
     execFile(process.execPath, ["--import", loader, worker, library, b.id as string, b.digest as string], { timeout: 240_000, maxBuffer: 1024 * 1024 }, (error) => error ? reject(new OperatorError("unavailable", "Runner stopped; preserve and inspect the durable receipt before retrying")) : resolve());
    });
    return loadActivation(library, b.id).view;
   } finally { running.delete(b.id); }
  }
 };
}
export type GovernedActivations = ReturnType<typeof createGovernedActivations>;
