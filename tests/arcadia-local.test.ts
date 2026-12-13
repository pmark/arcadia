import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { ArcadiaLocal, defaultLocalPaths, parkedPathFor, realLocalDeps, type LocalDeps } from "../src/loop/local.js";

// Arcadia Local against a temporary installation: a temp config with a synthetic key, and fake
// `security`, `launchctl`, `docker`, `curl` and `lsof` first on PATH. The real proxy, keychain,
// Docker and launchd are never touched. The real scripts/harden-litellm.sh --check and its Python
// helper do run, which is the point: Arcadia Local reuses their checks and edits.
const FAKE_KEY = "sk-proj-" + "FAKEFAKEFAKE0123456789abcdefXYZ";
const HELPER = path.resolve(import.meta.dirname, "../scripts/lib/harden_litellm_edit.py");

const CONFIG = (key: string) => `model_list:
  - model_name: arcadia-default
    litellm_params:
      model: openai/local
      api_base: "http://host.docker.internal:8000/v1"
      api_key: local-placeholder
  - model_name: arcadia-cloud-text
    litellm_params:
      model: openai/gpt-4o-mini
      api_key: ${key}
  - model_name: qwen-coder
    litellm_params:
      model: openai/qwen
      api_base: http://localhost:8000/v1
      api_key: local-placeholder
general_settings:
  master_key: os.environ/LITELLM_MASTER_KEY
litellm_settings:
  drop_params: true
  max_budget: 10
  budget_duration: 30d
`;

const COMPOSE = `services:
  litellm:
    image: ghcr.io/berriai/litellm:main-stable
    container_name: litellm-proxy
    ports:
      - "127.0.0.1:4000:4000"
    environment:
      - OPENAI_API_KEY
`;

const FAKES: Record<string, string> = {
  security: `#!/bin/bash
echo "$@" >> "$FAKE/security.argv"
case "$1" in
  -i) cat > "$FAKE/security.stdin"; sed -n 's/.* -w "\\(.*\\)"$/\\1/p' "$FAKE/security.stdin" | head -n 1 > "$FAKE/kc" ;;
  find-generic-password) [ -s "$FAKE/kc" ] || exit 44; case " $* " in *" -w "*) cat "$FAKE/kc" ;; esac ;;
esac
`,
  launchctl: `#!/bin/bash
echo "launchctl $*" >> "$FAKE/launchctl.log"
case "$1" in
  print) [ -f "$FAKE/loaded" ] ;;
  bootstrap) touch "$FAKE/loaded" ;;
  bootout) rm -f "$FAKE/loaded" ;;
esac
`,
  docker: `#!/bin/bash
echo "docker $*" >> "$FAKE/docker.log"
`,
  curl: `#!/bin/bash
echo "curl $*" >> "$FAKE/curl.log"
[ -f "$FAKE/loaded" ]
`,
  lsof: `#!/bin/bash
if [ -n "\${FAKE_LSOF_WIDE:-}" ]; then echo 'n*:4000'; else echo 'n127.0.0.1:4000'; fi
`
};

const temporary: string[] = [];
afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture(options: { key?: string; keychain?: boolean; env?: Record<string, string> } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-local-"));
  temporary.push(root);
  const bin = path.join(root, "bin");
  const dir = path.join(root, "litellm-database");
  const fake = path.join(root, "fake");
  for (const d of [bin, dir, fake]) mkdirSync(d);
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(path.join(bin, name), body);
    chmodSync(path.join(bin, name), 0o755);
  }
  const config = path.join(dir, "litellm_config.docker.yaml");
  writeFileSync(config, CONFIG(options.key ?? "os.environ/OPENAI_API_KEY"));
  writeFileSync(path.join(dir, "docker-compose.yml"), COMPOSE);
  writeFileSync(path.join(dir, "start-litellm.sh"), `#!/bin/bash\nexec "${path.join(bin, "docker")}" compose -f x up\n`);
  const plist = path.join(root, "com.litellm.proxy.plist");
  writeFileSync(plist, "<plist/>\n");
  if (options.keychain) writeFileSync(path.join(fake, "kc"), `${FAKE_KEY}\n`);
  const env = { ...process.env, ...options.env, PATH: `${bin}:${process.env.PATH}`, FAKE: fake };
  const deps: LocalDeps = {
    ...realLocalDeps,
    run: (command, args, runOptions = {}) => realLocalDeps.run(command, args, { ...runOptions, interactive: false, env }),
    sleep: () => undefined,
    uid: () => 501
  };
  const paths = { ...defaultLocalPaths({ LITELLM_DIR: dir }, root), plist };
  const local = new ArcadiaLocal(paths, deps);
  const read = (file: string) => readFileSync(file, "utf8");
  const log = (name: string) => (existsSync(path.join(fake, name)) ? read(path.join(fake, name)) : "");
  return { root, dir, fake, config, plist, paths, deps, local, read, log };
}

describe("arcadia local: budget", () => {
  it("budget 0 parks every paid model and never writes max_budget: 0", () => {
    const f = fixture({ keychain: true });
    const change = f.local.setBudget(0);
    const config = f.read(f.config);

    expect(config).not.toMatch(/max_budget/);
    expect(config).not.toMatch(/budget_duration/);
    expect(config).not.toContain("arcadia-cloud-text");
    expect(config).toContain("model_name: arcadia-default");
    expect(config).toContain("model_name: qwen-coder");
    expect(config).toContain("drop_params: true");
    expect(f.read(f.paths.parked)).toContain("model_name: arcadia-cloud-text");
    expect(change.changes.join("\n")).toContain("park paid model arcadia-cloud-text");
    expect(change.backups).toHaveLength(1);
    expect(change.restartNeeded).toBe(true);

    const budget = f.local.budget();
    expect(budget.usd).toBe(0);
    expect(budget.served.every((m) => !m.paid)).toBe(true);
    expect(budget.parked).toEqual(["arcadia-cloud-text"]);
    expect(budget.summary).toMatch(/^0: no paid spend/);

    const again = f.local.setBudget(0);
    expect(again.wrote).toEqual([]);
    expect(again.changes).toEqual([]);
  });

  it("the helper itself refuses to write a zero max_budget", () => {
    const f = fixture({ keychain: true });
    const out = path.join(f.root, "out.yaml");
    const result = spawnSync("python3", ["-I", HELPER, "config-edit", f.config, out, "--env-var", "OPENAI_API_KEY", "--budget", "0", "--duration", "30d"], { encoding: "utf8" });
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("LiteLLM reads 0 as no budget");
    expect(existsSync(out)).toBe(false);
  });

  it("a positive budget serves the parked models again under max_budget", () => {
    const f = fixture({ keychain: true });
    f.local.setBudget(0);
    const change = f.local.setBudget(25, "7d");
    const config = f.read(f.config);
    expect(config).toContain("model_name: arcadia-cloud-text");
    expect(config).toMatch(/litellm_settings:\n {2}drop_params: true\n {2}max_budget: 25\n {2}budget_duration: 7d/);
    expect(existsSync(f.paths.parked)).toBe(false);
    expect(change.changes.join("\n")).toContain("serve paid model arcadia-cloud-text again");
    expect(f.local.budget()).toMatchObject({ usd: 25, duration: "7d", parked: [] });
  });

  it("reports a paid model with no cap as unsafe", () => {
    const f = fixture({ keychain: true });
    writeFileSync(f.config, CONFIG("os.environ/OPENAI_API_KEY").replace(/ {2}max_budget: 10\n {2}budget_duration: 30d\n/, ""));
    expect(f.local.budget()).toMatchObject({ usd: null });
    expect(f.local.budget().summary).toMatch(/^NO CAP/);
  });

  it("refuses any budget change while a provider key is written in the config", () => {
    const f = fixture({ key: FAKE_KEY });
    expect(() => f.local.setBudget(0)).toThrow(/arcadia local key set/);
    expect(() => f.local.setBudget(5)).toThrow(/arcadia local key set/);
    expect(f.read(f.config)).toBe(CONFIG(FAKE_KEY));
    expect(existsSync(f.paths.parked)).toBe(false);
    expect(() => f.local.setBudget(-1)).toThrow(/0 or a positive number/);
  });
});

describe("arcadia local: provider key", () => {
  it("stores the key in the keychain over stdin and takes it out of the YAML", () => {
    const f = fixture({ key: FAKE_KEY });
    const change = f.local.setKey(FAKE_KEY);
    const config = f.read(f.config);
    expect(config).not.toContain(FAKE_KEY);
    expect(config).toContain("api_key: os.environ/OPENAI_API_KEY");
    expect(config).toContain("api_key: local-placeholder");
    expect(change.restartNeeded).toBe(true);
    expect(change.changes.join("\n")).not.toContain(FAKE_KEY);
    expect(f.log("security.argv")).not.toContain(FAKE_KEY);
    expect(f.log("security.stdin")).toContain(FAKE_KEY);
    expect(f.read(path.join(f.fake, "kc")).trim()).toBe(FAKE_KEY);

    // now the budget may change
    f.local.setBudget(0);
    expect(f.read(f.config)).not.toMatch(/max_budget/);
  });

  it("rejects a key with characters that could escape the keychain command", () => {
    const f = fixture();
    expect(() => f.local.setKey('sk-x" -U')).toThrow(/unexpected characters/);
    expect(f.log("security.argv")).toBe("");
  });
});

describe("arcadia local: status and control", () => {
  it("status runs harden-litellm.sh --check against the temp installation", () => {
    const f = fixture({ keychain: true });
    f.local.control("start");
    f.local.setBudget(0);
    const status = f.local.status();
    expect(status.config).toBe(f.config);
    expect(status.loaded).toBe(true);
    expect(status.healthy).toBe(true);
    const texts = status.checks.map((c) => c.text).join("\n");
    expect(texts).toContain("liveness");
    expect(texts).toContain("listening only on 127.0.0.1:4000");
    expect(texts).toContain("keychain item arcadia-litellm-openai/litellm-proxy exists");
    expect(texts).toContain("no key-shaped api_key literal");
    expect(f.log("curl.log")).toContain("127.0.0.1:4000/health/liveliness");
  });

  it("status reports failures: wide listener, missing keychain item, literal key", () => {
    const f = fixture({ key: FAKE_KEY, env: { FAKE_LSOF_WIDE: "1" } });
    f.local.control("start");
    const status = f.local.status();
    expect(status.healthy).toBe(false);
    const failed = status.checks.filter((c) => !c.ok).map((c) => c.text).join("\n");
    expect(failed).toContain("not only 127.0.0.1:4000");
    expect(failed).toContain("keychain item arcadia-litellm-openai/litellm-proxy is missing");
    expect(failed).toContain("key-shaped literal");
    expect(JSON.stringify(status)).not.toContain(FAKE_KEY);
  });

  it("start, stop and restart drive only the launchd job", () => {
    const f = fixture({ keychain: true });
    expect(f.local.control("start")).toMatchObject({ loaded: true, did: ["started com.litellm.proxy"] });
    expect(f.local.control("start").did).toEqual(["com.litellm.proxy is already running"]);
    expect(f.local.control("restart")).toMatchObject({ loaded: true, did: ["stopped com.litellm.proxy", "started com.litellm.proxy"] });
    expect(f.local.control("stop")).toMatchObject({ loaded: false, did: ["stopped com.litellm.proxy"] });
    const log = f.log("launchctl.log");
    expect(log).toContain(`launchctl bootstrap gui/501 ${f.plist}`);
    expect(log).toContain("launchctl bootout gui/501/com.litellm.proxy");
  });
});

describe("arcadia local: the loop API seam", () => {
  it("LoopApi reaches the same proxy owner through LITELLM_DIR", () => {
    const f = fixture({ keychain: true });
    const launchAgents = path.join(f.root, "Library", "LaunchAgents");
    mkdirSync(launchAgents, { recursive: true });
    writeFileSync(path.join(launchAgents, "com.litellm.proxy.plist"), "<plist/>\n");
    const api = new LoopApi(path.join(f.root, "loop-state"), { LITELLM_DIR: f.dir, HOME: f.root });
    api.localDeps = f.deps;
    expect(api.localSetBudget(0).changes.join("\n")).toContain("park paid model");
    expect(readFileSync(f.config, "utf8")).not.toMatch(/max_budget/);
    expect(api.localControl("start").loaded).toBe(true);
    expect(api.localStatus().budget.usd).toBe(0);
    expect(parkedPathFor(f.config)).toBe(path.join(f.dir, "arcadia-local-parked-models.yaml"));
  });

  it("takes the launchd plist from the given HOME, never the process's home", () => {
    const home = path.join("/", "nowhere", "home");
    expect(defaultLocalPaths({ HOME: home }).plist).toBe(path.join(home, "Library", "LaunchAgents", "com.litellm.proxy.plist"));
  });
});
