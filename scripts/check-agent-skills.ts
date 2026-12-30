import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/** Portable frontmatter problems of one SKILL.md (name must equal `name`). */
function frontmatterProblems(label: string, name: string, content: string): string[] {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!frontmatter) return [`${label}: missing YAML frontmatter`];
  const metadata = parse(frontmatter[1]);
  const problems: string[] = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64 || metadata?.name !== name) {
    problems.push(`${label}: frontmatter name must match a portable directory name`);
  }
  if (typeof metadata?.description !== "string" || !metadata.description.trim() || metadata.description.length > 1024) {
    problems.push(`${label}: description must contain 1–1024 characters`);
  }
  return problems;
}

/**
 * Validate the managed personal-skill templates (`src/agentSetup/<name>.SKILL.md`)
 * that `go-broker install` renders into `~/.codex/skills/<name>` and links from
 * `~/.claude/skills/<name>` (Claude Code and OpenCode). Each must carry portable
 * frontmatter naming its file and the installer's managed marker, so a template
 * change never reaches an install the installer can't recognise as its own.
 */
export function inspectManagedSkillTemplates(root: string): string[] {
  const directory = path.join(root, "src/agentSetup");
  if (!existsSync(directory)) return [];
  const problems: string[] = [];
  for (const file of readdirSync(directory).filter((entry) => entry.endsWith(".SKILL.md")).sort()) {
    const name = file.slice(0, -".SKILL.md".length);
    const label = `src/agentSetup/${file}`;
    const content = readFileSync(path.join(directory, file), "utf8");
    problems.push(...frontmatterProblems(label, name, content));
    if (!/<!-- ARCADIA_MANAGED_[A-Z_]*SKILL -->/.test(content)) problems.push(`${label}: missing the installer's managed marker`);
  }
  return problems;
}

/** A built-in plugin keeps its skills in its own folder (docs/plugins.md); here they are a relative link to exactly that skill. */
function fromBuiltInPlugin(root: string, source: string, name: string): boolean {
  if (!lstatSync(source).isSymbolicLink()) return false;
  const target = /^\.\.\/\.\.\/plugins\/([a-z0-9]+(?:-[a-z0-9]+)*)\/skills\/([a-z0-9-]+)$/.exec(readlinkSync(source));
  if (!target || target[2] !== name) return false;
  const own = path.join(root, "plugins", target[1], "skills", name);
  return existsSync(own) && lstatSync(own).isDirectory();
}

/** Validate shared skill entrypoints and the Claude alias to that exact source. */
export function inspectAgentSkills(root: string): string[] {
  const problems: string[] = inspectManagedSkillTemplates(root);
  const shared = path.join(root, ".agents/skills");
  if (!existsSync(shared)) return [...problems, "Missing .agents/skills directory"];
  for (const name of readdirSync(shared).sort()) {
    const source = path.join(shared, name);
    if (!lstatSync(source).isDirectory() && !fromBuiltInPlugin(root, source, name)) {
      problems.push(`${name}: shared source must be a maintained directory`);
      continue;
    }
    const entrypoint = path.join(source, "SKILL.md");
    try {
      const content = readFileSync(entrypoint, "utf8");
      const found = frontmatterProblems(name, name, content);
      if (found[0]?.endsWith("missing YAML frontmatter")) throw new Error("missing YAML frontmatter");
      problems.push(...found);
      const alias = path.join(root, ".claude/skills", name);
      if (!lstatSync(alias).isSymbolicLink() || path.isAbsolute(readlinkSync(alias)) || realpathSync(alias) !== realpathSync(source)) {
        problems.push(`${name}: Claude discovery must link to the shared source`);
      }
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const provider of [".claude", ".opencode", ".codex"]) {
    const directory = path.join(root, provider, "skills");
    if (!existsSync(directory)) continue;
    for (const name of readdirSync(directory)) {
      const source = path.join(shared, name);
      const alias = path.join(directory, name);
      try {
        if (!lstatSync(alias).isSymbolicLink() || path.isAbsolute(readlinkSync(alias)) || realpathSync(alias) !== realpathSync(source)) {
          problems.push(`${provider}/skills/${name}: provider entry must link to a shared skill`);
        }
      } catch {
        problems.push(`${provider}/skills/${name}: missing or broken shared skill link`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = inspectAgentSkills(process.cwd());
  process.stdout.write(`${JSON.stringify({ schema: "arcadia-skill-discovery-v1", agents: ["codex", "claude", "opencode"], problems }, null, 2)}\n`);
  if (problems.length) process.exitCode = 1;
}
