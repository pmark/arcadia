import { cpus, freemem, loadavg, platform, totalmem, uptime } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { statfs } from "node:fs/promises";
import type { HealthCheck, HostHealth } from "../src/contract/health.ts";

const services: [string, number, string][] = [
  ["Arcadia Intelligence", 4710, "/api/intelligence/health"], ["Dashboard", 3020, "/api/health"],
  ...["Copy Studio", "Client demos", "Nagel review", "Design system", "Marketing", "Practitioner intake", "Copy calibration lab"]
    .map((name, i): [string, number, string] => [name, 4321 + i, "/"])
];
const run = promisify(execFile);
async function backupCheck(): Promise<HealthCheck> {
  if (platform() !== "darwin") return unknown("Time Machine");
  try {
    const { stdout } = await run("/usr/bin/tmutil", ["destinationinfo", "-X"], { timeout: 2000, maxBuffer: 65536 });
    const contents = stdout.match(/<plist[^>]*>\s*<dict>([\s\S]*)<\/dict>\s*<\/plist>/)?.[1];
    if (contents === undefined) return unknown("Time Machine");
    if (!contents.trim()) return { name: "Time Machine", level: "warning", message: "Time Machine has no backup disk selected. Check Time Machine settings." };
    return { name: "Time Machine", level: "unknown", message: "Time Machine has a backup disk selected. The last successful backup is unverified." };
  } catch { return unknown("Time Machine"); }
}
const unknown = (name: string): HealthCheck => ({ name, level: "unknown", message: "Could not verify this check." });

export function memoryPressureLevel(output: string): HealthCheck["level"] {
  // macOS exposes the XNU NOTE_MEMORYSTATUS_PRESSURE_* flags as 1, 2, and 4.
  const level = output.trim();
  if (level === "1") return "good";
  if (level === "2" || level === "4") return "warning";
  return "unknown";
}

async function memoryCheck(): Promise<HealthCheck> {
  const name = "Memory pressure";
  const total = totalmem();
  const detail = total ? `${(freemem() / 2 ** 30).toFixed(1)} GiB free of ${(total / 2 ** 30).toFixed(1)} GiB.` : undefined;
  if (platform() !== "darwin") return { ...unknown(name), detail };
  try {
    const { stdout } = await run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { timeout: 1500, maxBuffer: 1024 });
    const level = memoryPressureLevel(stdout);
    if (level === "unknown") return { ...unknown(name), detail };
    const message = level === "good" ? "The Mac is managing memory normally." : "The Mac is under memory pressure and may respond slowly.";
    return { name, level, message, detail };
  } catch {
    return { ...unknown(name), detail };
  }
}

async function probe(name: string, port: number, path: string): Promise<HealthCheck> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    await response.body?.cancel();
    return response.status < 400
      ? { name, level: "good", message: "The local web address answered." }
      : { name, level: "warning", message: "The local web address returned an error. Open the service to investigate." };
  } catch {
    return { name, level: "warning", message: "The local web address did not answer. The service may be stopped." };
  }
}
export async function readHostHealth(): Promise<HostHealth> {
  const memory = memoryCheck();
  const backups = backupCheck();
  const localServices = Promise.all(services.map(([name, port, path]) => probe(name, port, path)));
  const resources: HealthCheck[] = [];
  try {
    const cores = cpus().length;
    if (!cores) throw new Error();
    const ratio = loadavg()[0] / cores;
    const busy = ratio >= 1;
    resources.push({
      name: "System load",
      level: busy ? "warning" : "good",
      message: busy ? "The Mac is busy and may respond slowly." : "The Mac has capacity for more work.",
      detail: `${ratio.toFixed(2)} one-minute load per CPU core.`
    });
  } catch { resources.push(unknown("System load")); }
  resources.push(await memory);
  try {
    const disk = await statfs("/");
    const free = Number(disk.bavail) * Number(disk.bsize);
    const total = Number(disk.blocks) * Number(disk.bsize);
    if (!total) throw new Error();
    resources.push({ name: "System disk", level: free / total < 0.1 ? "warning" : "good", message: `${(free / 2 ** 30).toFixed(1)} GiB available.` });
  } catch { resources.push(unknown("System disk")); }
  try {
    resources.push({ name: "Host uptime", level: "good", message: `${Math.floor(uptime() / 3600)} hours since the host started.` });
  } catch { resources.push(unknown("Host uptime")); }
  const [checkedServices, checkedBackup] = await Promise.all([localServices, backups]);
  const access: HealthCheck[] = [
    checkedBackup,
    { name: "Phone access", level: "unknown", message: "Open the app on your phone to verify access from that device." }
  ];
  return { checkedAt: new Date().toISOString(), resources, services: checkedServices, access };
}
let cached: { at: number; value: HostHealth } | undefined;
let pending: Promise<HostHealth> | undefined;
export function cachedHostHealth(): Promise<HostHealth> {
  if (cached && Date.now() - cached.at < 5000) return Promise.resolve(cached.value);
  if (!pending) pending = readHostHealth().then((value) => {
    cached = { at: Date.now(), value };
    return value;
  }).finally(() => { pending = undefined; });
  return pending;
}
