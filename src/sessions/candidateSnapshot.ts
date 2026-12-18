import { isolatedGitEnvironment } from "../git/isolatedGitEnvironment.js";
import { boundedExec as bounded, preservationProcessLimits, preservationTimeout } from "./preservationStages.js";
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { ArcadiaError, preservationGitTimeout, validationError } from "../cli/errors.js";
import { GO_REQUEST_FILE } from "./goRequestProtocol.js";

// This transport file is never candidate content. Capture also honors Git ignore
// rules for untracked files, including the candidate's .gitignore.
export const PRESERVATION_REQUEST_FILE = ".arcadia-preserve-request";

/** A scratch index older than any bounded attempt was orphaned by a killed one. */
const STALE_SCRATCH_INDEX_MS = 60 * 60 * 1000;

function removeStaleScratchIndexes(common: string): void {
  try {
    for (const entry of readdirSync(common)) {
      if (!entry.startsWith("arcadia-index-")) continue;
      const scratch = path.join(common, entry);
      if (Date.now() - statSync(scratch).mtimeMs > STALE_SCRATCH_INDEX_MS) rmSync(scratch, { recursive: true, force: true });
    }
  } catch { /* best effort: a stale scratch index never affects a snapshot */ }
}

/** Maximum bytes of changed (non-baseline) candidate content one capture reads. */
const CAPTURE_LIMIT_BYTES = 64 * 1024 * 1024;

/** Regular-file blob ids (modes 100644/100755) of the immutable `baseRevision`
 * tree for the given paths, keyed by path. Only a candidate for reuse: the
 * reader reuses one only when the candidate's own bytes hash to it. */
function baselineRegularBlobs(
  git: (args: string[], input?: Buffer | string) => Buffer | string,
  baseRevision: string,
  paths: readonly string[]
): Record<string, { hash: string; size: number }> {
  const wanted = new Set(paths);
  const blobs: Record<string, { hash: string; size: number }> = Object.create(null);
  for (const entry of git(["ls-tree", "-rlz", baseRevision]).toString().split("\0").filter(Boolean)) {
    const match = /^100[67][0-7]{2} blob ([0-9a-f]{40}|[0-9a-f]{64}) +([0-9]+)\t([\s\S]+)$/.exec(entry);
    if (match && wanted.has(match[3])) blobs[match[3]] = { hash: match[1], size: Number(match[2]) };
  }
  return blobs;
}

/**
 * Baseline symlink blobs: every mode-120000 entry in the immutable
 * `baseRevision` tree whose path is among `selected`, keyed by path. This
 * reads only the immutable base tree -- never the worktree's own (mutable)
 * index state or an arbitrary candidate HEAD, which may carry
 * candidate-authored commits a compromised candidate could use to launder a
 * changed or newly added symlink as "unchanged". Membership here is only a
 * candidate for trust: {@link snapshotCandidate} still confirms each one's
 * literal on-disk content against this same blob before trusting it.
 */
function baselineSymlinkBlobs(
  git: (args: string[], input?: Buffer | string) => Buffer | string,
  baseRevision: string,
  selected: readonly string[]
): Map<string, string> {
  const selectedSet = new Set(selected);
  const entries = git(["ls-tree", "-rz", baseRevision]).toString().split("\0").filter(Boolean);
  const blobs = new Map<string, string>();
  for (const entry of entries) {
    const match = /^120000 blob ([0-9a-f]{4,64})\t([\s\S]+)$/.exec(entry);
    if (match && selectedSet.has(match[2])) blobs.set(match[2], match[1]);
  }
  return blobs;
}

/**
 * The real candidate index (never the scratch one `snapshotCandidate` builds)
 * restricting, but never granting, baseline-symlink trust: exactly one
 * stage-0 `120000` entry whose blob is this same path's immutable baseline
 * blob. A merge conflict (more than one stage entry), a retarget staged but
 * not yet committed (a different blob at stage 0), or the path removed from
 * the index entirely (no entry at all, including when `--others` still lists
 * it as untracked and its on-disk link is still byte-identical to history)
 * all fail this and are excluded here; {@link snapshotCandidate} still
 * confirms the fresh on-disk link text against the same blob before actually
 * trusting one that passes.
 */
function indexAgreesWithBaseline(root: string, baselineSymlinks: ReadonlyMap<string, string>): Set<string> {
  const agree = new Set<string>();
  if (baselineSymlinks.size === 0) return agree;
  const stages = new Map<string, Array<{ stage: string; mode: string; hash: string }>>();
  const entries = bounded("git", ["ls-files", "--stage", "-z"], { cwd: root }).toString().split("\0").filter(Boolean);
  for (const entry of entries) {
    const match = /^([0-7]+) ([0-9a-f]{4,64}) ([0-3])\t([\s\S]+)$/.exec(entry);
    if (!match) continue;
    const [, mode, hash, stage, filePath] = match;
    if (!baselineSymlinks.has(filePath)) continue;
    const list = stages.get(filePath) ?? [];
    list.push({ stage, mode, hash });
    stages.set(filePath, list);
  }
  for (const [filePath, baseHash] of baselineSymlinks) {
    const entriesForPath = stages.get(filePath);
    if (entriesForPath?.length !== 1) continue;
    const [{ stage, mode, hash }] = entriesForPath;
    if (stage === "0" && mode === "120000" && hash === baseHash) agree.add(filePath);
  }
  return agree;
}

/** Run the anchored privileged reader on regular-file stdin, which has no writer
 * to wait for and so no withheld EOF (#1414, #2084). A reader that was stopped,
 * by its bound or by a signal, stays typed as retryable: that says nothing about
 * the candidate's files. Only a reader that finished, or produced more than the
 * capture limit, refuses. Never include stdout, which carries file bytes on a
 * successful capture. */
function privilegedRead<T>(script: string, root: string, input: unknown, label: string, scratch: string): T {
  return withRegularFileStdin(JSON.stringify(input), scratch, stdin => {
    try {
      return JSON.parse(bounded("/usr/bin/python3", ["-I", "-c", script, root], {
        encoding: "utf8", maxBuffer: 96 * 1024 * 1024, stdio: [stdin, "pipe", "pipe"]
      }, { displayArgs: ["-I", "-c", label, root] }).toString()) as T;
    } catch (error) {
      if (error instanceof ArcadiaError && error.code === "PRESERVATION_GIT_TIMEOUT") throw error;
      const { stderr, signal, code } = error as { stderr?: Buffer | string; signal?: string | null; code?: string };
      // Node also kills a reader whose output overflowed; that one is the candidate's size.
      if (signal && code !== "ENOBUFS") {
        throw preservationGitTimeout(`The candidate reader was killed by ${signal} before it finished, so this says nothing about the candidate's files.`,
          { reason: "killed", command: "/usr/bin/python3", signal, cwd: root, remedy: "Retry the capture; it reads the candidate again from the start." });
      }
      if (code === "ENOENT") throw validationError("Candidate capture could not start: /usr/bin/python3 is not available on this host.");
      throw validationError("Candidate capture refused: regular candidate files only, no symlink/path escapes, at most 64 MiB of changed content.",
        { captureDiagnostic: stderr ? String(stderr).slice(-4000) : "Capture returned invalid output." });
    }
  });
}

/** The commit trailer naming the request that produced a host preservation commit. */
export const PRESERVATION_TRAILER = "Arcadia-Preservation-Request";

/** Capture raw bytes into Git's existing immutable object store, without running
 * candidate hooks, clean filters, export attributes or sharing a worktree index.
 * The candidate's own index is only read, never written.
 *
 * `baseRevision`, when given, is the candidate's immutable canonical launch
 * base. An unchanged tracked symlink -- one whose real (never the scratch)
 * index carries exactly one stage-0 `120000` entry for that path matching
 * `baseRevision`'s own blob there, AND whose literal on-disk link text, read
 * through the same anchored O_NOFOLLOW privileged reader used for regular
 * files, is byte-identical to that same blob -- is retained straight from
 * that immutable blob; its on-disk link is read (to prove it is unchanged)
 * but never dereferenced. Both checks run fresh on every call, including the
 * post-validation recheck, so a disk-only retarget between two calls is never
 * invisible to either one. Every other path -- missing, no longer a symlink,
 * a staged-only retarget, a merge conflict, removed from the index, or
 * changed on disk -- falls through to the privileged reader below and
 * refuses exactly as before for an actual symlink; a baseline symlink
 * replaced by a regular file captures its current regular content normally. */
export function snapshotCandidate(candidate: string, baseRevision?: string, options?: { captureLimitBytes?: number }): string {
  const captureLimit = options?.captureLimitBytes ?? CAPTURE_LIMIT_BYTES;
  const root = realpathSync(candidate);
  const common = path.resolve(root, bounded("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).toString().trim());
  removeStaleScratchIndexes(common);
  const scratch = mkdtempSync(path.join(common, "arcadia-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, "index") };
  const git = (args: string[], input?: Buffer | string) => input === undefined
    ? bounded("git", args, { cwd: root, env, maxBuffer: 64 * 1024 * 1024 })
    : gitWithInput(root, args, input, scratch, env);
  try {
    const tracked = bounded("git", ["ls-files", "-z"], { cwd: root }).toString().split("\0");
    if (tracked.includes(PRESERVATION_REQUEST_FILE)) throw validationError("The preservation transport file must not be tracked.");
    if (tracked.includes(GO_REQUEST_FILE)) throw validationError("The go transport file must not be tracked.");
    const files = [...new Set(bounded("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root })
      .toString().split("\0").filter(Boolean))].sort();
    const selected = files.filter(file => file !== PRESERVATION_REQUEST_FILE && file !== GO_REQUEST_FILE);
    const baselineSymlinks = baseRevision ? baselineSymlinkBlobs(git, baseRevision, selected) : new Map<string, string>();
    // Index membership only restricts trust candidates below; it never grants
    // it by itself. A conflict, a staged-only retarget or a path the real
    // index no longer carries are excluded here, before the on-disk check.
    const indexAgrees = indexAgreesWithBaseline(root, baselineSymlinks);
    const symlinkCandidates = [...indexAgrees];
    // Node has no openat API. The system Python helper uses only stdlib and
    // anchored O_NOFOLLOW descriptors, so racing a parent symlink cannot make
    // the privileged reader follow it outside the selected candidate.
    const onDiskLinks = symlinkCandidates.length
      ? privilegedRead<Record<string, string>>(VERIFY_SYMLINKS, root, symlinkCandidates, "<candidate symlink verify>", scratch)
      : {};
    const trustedSymlinks: Array<{ path: string; hash: string }> = [];
    for (const filePath of indexAgrees) {
      const hash = baselineSymlinks.get(filePath)!;
      const onDisk = onDiskLinks[filePath];
      if (onDisk === undefined) continue;
      if (onDisk === git(["cat-file", "blob", hash]).toString()) trustedSymlinks.push({ path: filePath, hash });
    }
    const trustedPaths = new Set(trustedSymlinks.map(entry => entry.path));
    const toCapture = trustedPaths.size ? selected.filter(file => !trustedPaths.has(file)) : selected;
    // The limit bounds only what differs from the immutable base: the reader
    // hashes every regular file it reads and, where that hash equals the base
    // blob at the same path, returns the blob id instead of the bytes.
    const baselineBlobs = baseRevision ? baselineRegularBlobs(git, baseRevision, toCapture) : {};
    const captured = privilegedRead<Array<{ path: string; mode: number; bytes?: string; blob?: string }>>(
      CAPTURE_FILES, root, { files: toCapture, base: baselineBlobs, limit: captureLimit }, "<candidate capture>", scratch);
    const entries: string[] = [];
    for (const file of captured) {
      if (file.blob === undefined) continue;
      if (file.blob !== baselineBlobs[file.path]?.hash) throw validationError("Candidate capture returned an unexpected baseline blob identity.");
      entries.push(`${file.mode & 0o111 ? "100755" : "100644"} ${file.blob}\t${file.path}\0`);
    }
    const fresh = captured.filter(file => file.blob === undefined);
    if (fresh.length) {
      // Git reads only private copies of the anchored capture, never mutable
      // candidate paths. --no-filters keeps attributes and clean filters out.
      const inputs = fresh.map((file, index) => {
        const inputPath = path.join(scratch, `blob-${index}`);
        writeFileSync(inputPath, Buffer.from(file.bytes ?? "", "base64"), { flag: "wx", mode: 0o600 });
        // Git's C-style path quoting: octal bytes also cover quotes, newlines,
        // backslashes and non-ASCII characters in the scratch directory path.
        return '"' + [...Buffer.from(inputPath)].map(byte => `\\${byte.toString(8).padStart(3, "0")}`).join("") + '"';
      });
      const hashes = git(["hash-object", "-w", "--no-filters", "--stdin-paths"], inputs.join("\n") + "\n")
        .toString().trim().split("\n");
      if (hashes.length !== fresh.length || hashes.some(hash => !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash))) {
        throw validationError("Candidate capture returned invalid Git blob identities.");
      }
      fresh.forEach((file, index) => entries.push(`${file.mode & 0o111 ? "100755" : "100644"} ${hashes[index]}\t${file.path}\0`));
    }
    for (const symlink of trustedSymlinks) entries.push(`120000 ${symlink.hash}\t${symlink.path}\0`);
    git(["read-tree", "--empty"]);
    git(["update-index", "-z", "--index-info"], entries.join(""));
    return git(["write-tree"]).toString().trim();
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

/**
 * Wrap an already-known tree into a commit rooted at `parent`, under the
 * standing Arcadia Controller identity, without advancing any ref.
 *
 * Shared by every caller that needs a real commit object built from a tree
 * that was never (or not yet) reachable from a branch: a base-advance merge
 * simulation (`mergesCleanly` only ever sees committed history, since
 * `git merge-tree` takes two commits) and the real preservation commit
 * (`commitCandidate` in candidatePreservation.ts) alike.
 */
export function commitTreeAt(repository: string, tree: string, parent: string, options?: {
  message?: string;
  env?: Record<string, string>;
}): string {
  const message = options?.message ?? "arcadia preservation base-advance check";
  const args = [
    "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false",
    "commit-tree", tree, "-p", parent, "-m", message
  ];
  const result = spawnSync("git", args, {
    ...preservationProcessLimits("git", args), cwd: repository,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...isolatedGitEnvironment(),
      GIT_AUTHOR_NAME: "Arcadia Controller",
      GIT_AUTHOR_EMAIL: "controller@arcadia.local",
      GIT_COMMITTER_NAME: "Arcadia Controller",
      GIT_COMMITTER_EMAIL: "controller@arcadia.local",
      ...Object.fromEntries(Object.entries(options?.env ?? {}).filter(([key]) => /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)$/.test(key)))
    }
  });
  const timeout = preservationTimeout(result.error, "git", args, repository);
  if (timeout) throw timeout;
  if (result.status !== 0) {
    throw validationError("Git could not wrap a candidate tree into a commit.", {
      repository,
      tree,
      parent,
      status: result.status,
      cause: (result.stderr || result.error?.message || "").toString().trim()
    });
  }
  return result.stdout.trim();
}

/**
 * Snapshot the candidate's current on-disk content — including uncommitted
 * changes — and wrap it into a floating commit rooted at `parent`.
 *
 * Used only where no already-validated fingerprint exists to reuse (manual
 * preservation binds no separate validation step). A caller that already
 * holds a validated `candidateFingerprint` — protected preservation does —
 * must pass that tree to `commitTreeAt` directly instead of calling this and
 * re-snapshotting: two independent snapshot calls can observe different
 * on-disk content if anything touches the worktree in between, which would
 * silently decouple the base-advance check from the tree actually preserved.
 *
 * `baseRevision` is the canonical launch base `snapshotCandidate` trusts
 * unchanged baseline symlinks against. It is deliberately a separate
 * argument from `parent`: `parent` is often the candidate's own current
 * (mutable, possibly candidate-authored) HEAD, which is exactly the kind of
 * self-referential anchor trust must not be derived from.
 */
export function snapshotCandidateCommit(repository: string, candidate: string, baseRevision: string, parent: string): string {
  return commitTreeAt(repository, snapshotCandidate(candidate, baseRevision), parent);
}

/** Export the tree's blobs exactly; git archive's export-ignore/subst are not used.
 * A `120000` entry (an unchanged baseline symlink `snapshotCandidate` retained)
 * is materialized as a real symlink, but only once its literal link text is
 * confirmed to resolve inside `destination`: a fixture symlink that is already
 * self-contained in the preserved tree (such as the baseline skill symlink
 * pointing at its own tracked target directory) materializes as usual, while
 * one whose target would escape the restricted snapshot is refused before any
 * symlink is created, rather than left for a later cross-file write through it. */
export function materializeCandidateTree(repository: string, tree: string, destination: string, baseRevision?: string, options?: { remainingMs?: () => number; scratchParent?: string; transfer?: (hash: string, output: string, mode: number) => void; retainScratch?: () => boolean }): void {
  const entries = bounded("git", ["ls-tree", "-rlz", tree], { cwd: repository, maxBuffer: MAX_BLOB_BYTES }).toString().split("\0").filter(Boolean).map(entry => {
    const match = /^(100644|100755|120000) blob ([a-f0-9]+) +([0-9]+)\t([\s\S]+)$/.exec(entry);
    if (!match) throw validationError("Validated snapshot contains an unsupported Git entry.");
    const [, mode, hash, length, name] = match;
    const size = Number(length);
    if (!Number.isSafeInteger(size)) throw validationError("Snapshot blob exceeds the 64 MiB preservation limit.");
    const target = path.resolve(destination, name);
    if (!target.startsWith(`${destination}${path.sep}`)) throw validationError("Snapshot path escaped its root.");
    return { mode, hash, size, target, name };
  });
  const large = entries.filter(entry => entry.size > MAX_BLOB_BYTES);
  const git = (args: string[]) => bounded("git", args, { cwd: repository, maxBuffer: MAX_BLOB_BYTES });
  const baseline = baseRevision && large.length ? baselineRegularBlobs(git, baseRevision, large.map(entry => entry.name)) : {};
  for (const entry of large) {
    if (entry.mode === "120000" || baseline[entry.name]?.hash !== entry.hash || baseline[entry.name]?.size !== entry.size)
      throw validationError("Snapshot blob exceeds the 64 MiB preservation limit.");
  }
  const scratch = mkdtempSync(path.join(options?.scratchParent ?? tmpdir(), "arcadia-blobs-"));
  try {
    for (const [index, entry] of large.entries()) {
      mkdirSync(path.dirname(entry.target), { recursive: true });
      const output = path.join(scratch, `blob-${index}`);
      const mode = entry.mode === "100755" ? 0o555 : 0o444;
      if (options?.transfer) {
        options.transfer(entry.hash, output, mode);
        if (statSync(output).size !== entry.size) throw validationError("Snapshot Git blob returned an invalid length.");
      } else {
        const fd = openSync(output, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
        try {
          const args = ["cat-file", "blob", entry.hash];
          const remaining = options?.remainingMs?.();
          if (remaining !== undefined && remaining <= 0) throw preservationGitTimeout("Completion validation deadline expired before materialization.", { command: "git", cwd: repository });
          const timeout = remaining === undefined ? undefined : Math.min(preservationProcessLimits("git", args).timeout, Math.max(1, Math.floor(remaining)));
          bounded("git", args, { cwd: repository, stdio: ["ignore", fd, "pipe"], ...(timeout === undefined ? {} : { timeout }) });
          if (fstatSync(fd).size !== entry.size) throw validationError("Snapshot Git blob returned an invalid length.");
        } finally { closeSync(fd); }
      }
      renameSync(output, entry.target);
    }
    const small = entries.filter(entry => entry.size <= MAX_BLOB_BYTES);
    for (let start = 0; start < small.length;) {
      let end = start, bytes = 0;
      // Bound both tiny-object overhead and the response held in memory; a
      // single large blob keeps the existing per-blob 64 MiB maximum.
      while (end < small.length && end - start < 256 && (end === start || bytes + small[end].size <= 8 * 1024 * 1024)) {
        bytes += small[end++].size;
      }
      const batch = small.slice(start, end);
      const response = gitWithInput(repository, ["cat-file", "--batch"], batch.map(entry => entry.hash + "\n").join(""), scratch);
      let offset = 0;
      for (const entry of batch) {
        const headerEnd = response.indexOf(10, offset);
        const header = `${entry.hash} blob ${entry.size}`;
        if (headerEnd < 0 || !response.subarray(offset, headerEnd).equals(Buffer.from(header))) {
          throw validationError("Snapshot Git blob batch returned an invalid header.");
        }
        const bodyStart = headerEnd + 1, bodyEnd = bodyStart + entry.size;
        if (bodyEnd >= response.length || response[bodyEnd] !== 10) throw validationError("Snapshot Git blob batch returned truncated content.");
        const blob = response.subarray(bodyStart, bodyEnd);
        mkdirSync(path.dirname(entry.target), { recursive: true });
        if (entry.mode === "120000") {
          const linkTarget = blob.toString();
          const resolvedTarget = path.resolve(path.dirname(entry.target), linkTarget);
          if (resolvedTarget !== destination && !resolvedTarget.startsWith(`${destination}${path.sep}`)) {
            throw validationError("Snapshot symlink target escaped its root.");
          }
          symlinkSync(linkTarget, entry.target);
        } else {
          writeFileSync(entry.target, blob, { mode: entry.mode === "100755" ? 0o555 : 0o444 });
        }
        offset = bodyEnd + 1;
      }
      if (offset !== response.length) throw validationError("Snapshot Git blob batch returned unexpected trailing content.");
      start = end;
    }
  } finally { if (!options?.retainScratch?.()) rmSync(scratch, { recursive: true, force: true }); }
}

const MAX_BLOB_BYTES = 64 * 1024 * 1024;

/** Finite, private regular-file stdin avoids the synchronous pipe/EOF deadlock
 * from #1414. Shared by hash/index input, size-bounded blob batch requests, the
 * privileged reader and the patch-equivalence proof. */
export function withRegularFileStdin<T>(input: Buffer | string, scratch: string, run: (stdin: number) => T): T {
  const inputPath = path.join(scratch, "stdin");
  writeFileSync(inputPath, input, { flag: "wx", mode: 0o600 });
  let fd: number | undefined;
  try {
    fd = openSync(inputPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    unlinkSync(inputPath);
    return run(fd);
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(inputPath, { force: true });
  }
}

function gitWithInput(repository: string, args: string[], input: Buffer | string, scratch: string, env = process.env): Buffer {
  return withRegularFileStdin(input, scratch, stdin =>
    bounded("git", args, { cwd: repository, env, maxBuffer: MAX_BLOB_BYTES + 64 * 1024, stdio: [stdin, "pipe", "pipe"] }) as Buffer);
}

// Isolated system interpreter; neither PYTHONPATH nor candidate modules load.
const CAPTURE_FILES = String.raw`
import os, sys, json, stat, base64, hashlib
flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
root = os.open("/", flags | os.O_DIRECTORY)
for component in sys.argv[1].split("/"):
    if component:
        child = os.open(component, flags | os.O_DIRECTORY, dir_fd=root)
        os.close(root)
        root = child
request = json.load(sys.stdin)
limit, base = request["limit"], request["base"]
results, total = [], 0
for name in request["files"]:
    parts = name.split("/")
    if any(p in ("", ".", "..") for p in parts): raise ValueError("Invalid candidate path")
    fd = os.dup(root)
    try:
        for i, part in enumerate(parts):
            child = os.open(part, flags | (os.O_DIRECTORY if i < len(parts)-1 else 0), dir_fd=fd)
            os.close(fd)
            fd = child
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode): raise ValueError("Preservation supports regular candidate files only")
        want = base.get(name)
        if info.st_size > limit:
            if not want or info.st_size != want["size"]: raise ValueError("Candidate file exceeds the preservation capture limit")
            digest = hashlib.new("sha1" if len(want["hash"]) == 40 else "sha256", b"blob %d\0" % info.st_size)
            count = 0
            with os.fdopen(os.dup(fd), "rb") as stream:
                while True:
                    chunk = stream.read(min(1024 * 1024, info.st_size - count + 1))
                    if not chunk: break
                    count += len(chunk)
                    if count > info.st_size: raise ValueError("Candidate file changed during capture")
                    digest.update(chunk)
            if count != info.st_size or digest.hexdigest() != want["hash"]: raise ValueError("Candidate file exceeds the preservation capture limit")
            results.append(dict(path=name, mode=info.st_mode, blob=want["hash"]))
            continue
        with os.fdopen(os.dup(fd), "rb") as stream: data = stream.read(limit+1)
        if len(data) > limit: raise ValueError("Candidate file exceeds the preservation capture limit")
        if want and hashlib.new("sha1" if len(want["hash"]) == 40 else "sha256", b"blob %d\0" % len(data) + data).hexdigest() == want["hash"]:
            results.append(dict(path=name, mode=info.st_mode, blob=want["hash"]))
            continue
        total += len(data)
        if total > limit: raise ValueError("Candidate changed content exceeds the preservation capture limit")
        results.append(dict(path=name, mode=info.st_mode, bytes=base64.b64encode(data).decode("ascii")))
    except FileNotFoundError:
        pass
    except OSError as error:
        raise ValueError("Preservation supports regular candidate files only; symlinks and path escapes are refused") from error
    finally:
        os.close(fd)
os.close(root)
print(json.dumps(results))
`;

// Reads the literal link text of exactly the given paths, never following
// the final symlink and never opening it: every ancestor component is
// anchored with O_NOFOLLOW exactly as in CAPTURE_FILES, then the leaf is
// lstat/readlink'd by name through that anchored parent descriptor. A path
// that is missing, or that is no longer a symlink, is simply absent from
// the result.
const VERIFY_SYMLINKS = String.raw`
import os, sys, json, stat
flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
root = os.open("/", flags | os.O_DIRECTORY)
for component in sys.argv[1].split("/"):
    if component:
        child = os.open(component, flags | os.O_DIRECTORY, dir_fd=root)
        os.close(root)
        root = child
links = {}
for name in json.load(sys.stdin):
    parts = name.split("/")
    if any(p in ("", ".", "..") for p in parts): raise ValueError("Invalid candidate path")
    fd = os.dup(root)
    try:
        for part in parts[:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        info = os.lstat(parts[-1], dir_fd=fd)
        if stat.S_ISLNK(info.st_mode):
            links[name] = os.readlink(parts[-1], dir_fd=fd)
    except FileNotFoundError:
        pass
    except OSError as error:
        raise ValueError("Preservation supports regular candidate files only; symlinks and path escapes are refused") from error
    finally:
        os.close(fd)
os.close(root)
print(json.dumps(links))
`;
