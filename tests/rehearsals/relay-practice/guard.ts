import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

/**
 * The refusals of the relay practice run. This is environment-level containment (disposable roots, a whitelisted
 * environment, PATH shadows), not OS-level enforcement: a process that calls an absolute path such as /usr/bin/curl
 * is not intercepted. Everything here is pure path logic over real paths (symlinks resolved), with
 * no network and no reads of any file's content. The runner calls it before it creates or runs anything.
 */
export class PracticeRefusal extends Error {}

function real(target: string): string {
  // Resolve the deepest existing ancestor, so a path that does not exist yet still resolves through its symlinks.
  let current = path.resolve(target);
  const tail: string[] = [];
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    tail.unshift(path.basename(current));
    current = parent;
  }
  return path.join(realpathSync(current), ...tail);
}

// macOS volumes are case-insensitive by default, so paths compare case-insensitively there.
const fold = (value: string): string => (process.platform === "darwin" ? value.toLowerCase() : value);
const inside = (child: string, parent: string): boolean => {
  const c = fold(child);
  const p = fold(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
};

/** A location the run may use: it does not exist yet, or it is an empty directory. Never an existing populated one. */
function assertFresh(label: string, value: string): void {
  if (!existsSync(value)) return;
  if (!statSync(value).isDirectory() || readdirSync(value).length > 0) throw new PracticeRefusal(`Refusing: the ${label} ${value} already exists and is not empty; the practice run needs a fresh location.`);
}

export interface PracticePaths { root: string; home: string; workspace: string }

/**
 * Refuses unless root, home and workspace are all fresh (absent or empty) locations inside the operating system's temporary directory,
 * inside the disposable root, and none is, contains or overlaps the real home directory, a live Arcadia workspace or
 * the source checkout.
 */
export function assertDisposable(paths: PracticePaths, options: { source?: string; realHome?: string; tmp?: string } = {}): void {
  const realHome = real(options.realHome ?? homedir());
  const tmp = real(options.tmp ?? tmpdir());
  const root = real(paths.root);
  if (tmp === path.parse(tmp).root) throw new PracticeRefusal(`Refusing: the temporary directory is the filesystem root ${tmp}.`);
  if (inside(realHome, tmp)) throw new PracticeRefusal(`Refusing: the temporary directory ${tmp} contains the real home directory.`);
  const targets = [["root", root], ["HOME", real(paths.home)], ["workspace", real(paths.workspace)]] as const;
  for (const [label, value] of targets) {
    if (value === realHome) throw new PracticeRefusal(`Refusing: the ${label} resolves to the real home directory ${realHome}.`);
    if (inside(realHome, value)) throw new PracticeRefusal(`Refusing: the ${label} ${value} contains the real home directory.`);
    if (/martianrover|\.arcadia-workspace/i.test(value)) throw new PracticeRefusal(`Refusing: the ${label} ${value} names a live Arcadia workspace.`);
    if (value === tmp || !inside(value, tmp)) throw new PracticeRefusal(`Refusing: the ${label} ${value} is not a fresh location inside the temporary directory ${tmp}.`);
    if (!inside(value, root)) throw new PracticeRefusal(`Refusing: the ${label} ${value} is outside the disposable root ${root}.`);
    assertFresh(label, value);
  }
  if (options.source !== undefined) {
    const source = real(options.source);
    for (const [label, value] of targets) {
      if (inside(value, source) || inside(source, value)) throw new PracticeRefusal(`Refusing: the ${label} ${value} overlaps the source checkout ${source}.`);
    }
  }
}

/** The only environment the practice run hands its child processes: no token, key or provider variable passes. */
export function scrubbedEnvironment(input: { home: string; tmpdir: string; bin: string; nodeDirectory: string }): Record<string, string> {
  return {
    HOME: input.home,
    TMPDIR: input.tmpdir,
    PATH: [input.bin, input.nodeDirectory, "/usr/bin", "/bin"].join(path.delimiter),
    LANG: "C.UTF-8",
    // Anything that does try the network goes to a closed local port and fails.
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "",
    ARCADIA_CODEX_HOME: path.join(input.home, ".no-codex-home"),
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0"
  };
}
