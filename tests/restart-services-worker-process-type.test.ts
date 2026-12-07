import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Issue #3276: scripts/restart-services-impl.sh has its own write_plist, so a services restart rewrote the worker's plist
// without the ProcessType key buildWorkerPlist adds (#3274) and left the worker on launchd's throttled default class.
const impl = path.resolve(__dirname, "..", "scripts", "restart-services-impl.sh");
const temporaries: string[] = [];
afterEach(() => { for (const directory of temporaries.splice(0)) rmSync(directory, { recursive: true, force: true }); });

/** Runs the script's own write_plist (and the helpers it calls), extracted from its bytes, for one service. */
function writePlist(service: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "restart-plist-"));
  temporaries.push(dir);
  const source = readFileSync(impl, "utf8");
  const fn = (name: string): string => {
    const match = source.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?^\\}\\n`, "m")) ?? source.match(new RegExp(`^${name}\\(\\) \\{.*\\}\\n`, "m"));
    if (!match) throw new Error(`${name} not found in ${impl}`);
    return match[0];
  };
  const script = [
    `REPO_KEY=test LAUNCH_AGENTS_DIR=${JSON.stringify(dir)} LOG_DIR=${JSON.stringify(dir)} RUNTIME_DIR=/runtime`,
    ...["service_label", "plist_for", "out_log_for", "err_log_for", "xml_escape", "write_plist"].map(fn),
    `write_plist ${service} /repo /bin/node worker start`,
    `cat "$(plist_for ${service})"`
  ].join("\n");
  return execFileSync("bash", ["-c", script], { encoding: "utf8" });
}

describe("services restart writes the worker plist with ProcessType Interactive (#3276)", () => {
  it("gives the worker ProcessType Interactive exactly once, after KeepAlive", () => {
    const plist = writePlist("worker");
    expect(plist.match(/<key>ProcessType<\/key>/g)).toHaveLength(1);
    expect(plist).toMatch(/<key>KeepAlive<\/key><true\/>\s*<key>ProcessType<\/key><string>Interactive<\/string>/);
  });

  it.each(["intelligence", "dashboard", "discord-bot"])("leaves the %s plist without a ProcessType", (service) => {
    expect(writePlist(service)).not.toContain("<key>ProcessType</key>");
  });
});
