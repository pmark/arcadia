/**
 * Rowan's reads for a coding agent whose own read tools Arcadia can't hold
 * inside the Project (Codex reads with shell commands). The three tools here
 * do what Claude Code's Read, Grep and Glob do, and every path goes through
 * the same check Claude Code's reads go through (canReadInside): inside the
 * Project's repository, symlinks resolved, no absolute or `..` patterns. A
 * file a search finds is checked too, so a link inside the repo that points
 * out of it is never read.
 *
 * They are CoordinatorActions, so a runtime offers them exactly as it offers
 * the operator verbs. Each one only reads.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { canReadInside } from "./agentSdkRuntime.ts";
import type { CoordinatorAction } from "./coordinatorActions.ts";

/** What each read tool is called, and the Claude Code tool whose check it shares. */
export const READ_TOOLS = { read_file: "Read", grep: "Grep", list_files: "Glob" } as const;

const MAX_FILE_BYTES = 512 * 1024;
const MAX_LINES = 2000;
const MAX_HITS = 200;
const MAX_FILES = 20_000;
/** Never searched: large and never the answer. A named path inside one is still read. */
const SKIP_DIRS = new Set([".git", "node_modules", "dist", ".next", ".turbo", "coverage"]);

const toInt = (value: unknown, fallback: number): number => {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

/** A glob (`**`, `*`, `?`, `{a,b}`) as a regular expression over a repo-relative path with forward slashes. */
export function globRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      // `**/` matches any number of folders, including none.
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (char === "*") out += "[^/]*";
    else if (char === "?") out += "[^/]";
    else if (char === "{") {
      const end = glob.indexOf("}", i);
      if (end === -1) out += "\\{";
      else {
        out += `(?:${glob.slice(i + 1, end).split(",").map((part) => part.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("|")})`;
        i = end;
      }
    } else out += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Every file under `dir`, as repo-relative paths, skipping SKIP_DIRS and never following a link to a folder. */
function walk(root: string, dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) return out;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, full, out);
    } else if (entry.isFile() || entry.isSymbolicLink()) out.push(relative(root, full).split(sep).join("/"));
  }
  return out;
}

const looksBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8000).includes(0);

/** The three read tools for one Project, behind canReadInside. */
export function coordinatorReads(root: string): CoordinatorAction[] {
  const gate = canReadInside(root);
  const base = resolve(root);
  /** A found file is read only when the same check passes for it on its own. */
  const readable = async (rel: string): Promise<boolean> => {
    const verdict = await gate("Read", { file_path: join(base, rel) });
    if (verdict.behavior !== "allow") return false;
    try {
      const st = statSync(join(base, rel));
      return st.isFile() && st.size <= MAX_FILE_BYTES;
    } catch {
      return false;
    }
  };
  /** The folder a search starts in, checked; a refusal is the text the tool answers. */
  const startAt = async (tool: "Grep" | "Glob", input: Record<string, unknown>): Promise<{ dir: string } | { refused: string }> => {
    const verdict = await gate(tool, input);
    if (verdict.behavior !== "allow") return { refused: `Refused: ${verdict.message}` };
    const dir = resolve(base, typeof input.path === "string" ? input.path : ".");
    try {
      if (!lstatSync(dir).isDirectory()) return { refused: `${typeof input.path === "string" ? input.path : "."} is not a folder.` };
    } catch {
      return { refused: `${typeof input.path === "string" ? input.path : "."} doesn't exist.` };
    }
    return { dir };
  };

  return [
    {
      name: "read_file",
      description: "Read a file in this Project's repository. path is relative to the repository (or absolute inside it). Lines come numbered; offset and limit (line numbers, as text) read part of a long file.",
      params: {
        path: { type: "string", description: "The file's path inside the repository." },
        offset: { type: "string", description: "First line to read, from 1.", optional: true },
        limit: { type: "string", description: `How many lines, at most ${MAX_LINES}.`, optional: true }
      },
      async run(args) {
        const path = typeof args.path === "string" ? args.path : "";
        if (!path) return "Give the file's path.";
        const verdict = await gate("Read", { file_path: resolve(base, path) });
        if (verdict.behavior !== "allow") return `Refused: ${verdict.message}`;
        let bytes: Buffer;
        try {
          const st = statSync(resolve(base, path));
          if (st.isDirectory()) return `${path} is a folder; list it with list_files.`;
          if (st.size > MAX_FILE_BYTES * 4) return `${path} is too large to read (${st.size} bytes).`;
          bytes = readFileSync(resolve(base, path));
        } catch {
          return `${path} doesn't exist.`;
        }
        if (looksBinary(bytes)) return `${path} is a binary file.`;
        const lines = bytes.toString("utf8").split("\n");
        const from = toInt(args.offset, 1);
        const count = Math.min(toInt(args.limit, MAX_LINES), MAX_LINES);
        const shown = lines.slice(from - 1, from - 1 + count).map((line, i) => `${String(from + i).padStart(6)}\t${line}`);
        const more = from - 1 + count < lines.length ? `\n(${lines.length - (from - 1 + count)} more lines; read on with offset ${from + count}.)` : "";
        return `${shown.join("\n")}${more}`;
      }
    },
    {
      name: "grep",
      description: "Search this Project's repository for a regular expression (JavaScript syntax). Answers path:line: text, at most 200 lines. path narrows to a folder; glob narrows to files like **/*.ts.",
      params: {
        pattern: { type: "string", description: "The regular expression." },
        path: { type: "string", description: "A folder inside the repository to search in.", optional: true },
        glob: { type: "string", description: "Only files matching this glob, relative to the repository.", optional: true },
        ignore_case: { type: "boolean", description: "Match regardless of case.", optional: true }
      },
      async run(args) {
        const input = { pattern: args.pattern, ...(typeof args.path === "string" ? { path: args.path } : {}), ...(typeof args.glob === "string" ? { glob: args.glob } : {}) };
        const start = await startAt("Grep", input);
        if ("refused" in start) return start.refused;
        let re: RegExp;
        try {
          re = new RegExp(String(args.pattern ?? ""), args.ignore_case === true ? "i" : "");
        } catch (error) {
          return `That pattern isn't a regular expression: ${(error as Error).message}`;
        }
        const only = typeof args.glob === "string" ? globRegExp(args.glob) : null;
        const hits: string[] = [];
        for (const rel of walk(base, start.dir)) {
          if (hits.length >= MAX_HITS) break;
          if (only && !only.test(rel)) continue;
          if (!(await readable(rel))) continue;
          const bytes = readFileSync(join(base, rel));
          if (looksBinary(bytes)) continue;
          const lines = bytes.toString("utf8").split("\n");
          for (let i = 0; i < lines.length && hits.length < MAX_HITS; i += 1) if (re.test(lines[i])) hits.push(`${rel}:${i + 1}: ${lines[i].slice(0, 300)}`);
        }
        return hits.length ? `${hits.join("\n")}${hits.length >= MAX_HITS ? "\n(Stopped at 200 lines; narrow the search.)" : ""}` : "No matches.";
      }
    },
    {
      name: "list_files",
      description: "List files in this Project's repository that match a glob (like **/*.md or docs/*), relative to the repository. path narrows to a folder. At most 200 paths.",
      params: {
        pattern: { type: "string", description: "The glob." },
        path: { type: "string", description: "A folder inside the repository to list under.", optional: true }
      },
      async run(args) {
        const input = { pattern: args.pattern, ...(typeof args.path === "string" ? { path: args.path } : {}) };
        const start = await startAt("Glob", input);
        if ("refused" in start) return start.refused;
        const prefix = relative(base, start.dir).split(sep).join("/");
        const re = globRegExp(String(args.pattern ?? "**/*"));
        const found: string[] = [];
        for (const rel of walk(base, start.dir)) {
          if (found.length >= MAX_HITS) break;
          const under = prefix ? rel.slice(prefix.length + 1) : rel;
          if (re.test(under) && (await gate("Read", { file_path: join(base, rel) })).behavior === "allow") found.push(rel);
        }
        return found.length ? `${found.join("\n")}${found.length >= MAX_HITS ? "\n(Stopped at 200 paths; narrow the pattern.)" : ""}` : "No files match.";
      }
    }
  ];
}
