import type { PersonaId } from "../contract/operator.ts";

// These are chooser labels and search examples. They do not assign work.
const specialties: Record<PersonaId, { label: string; terms: readonly string[] }> = {
  rowan: {
    label: "Coordinator",
    terms: ["coordinate", "assign work", "delegate", "handoff", "triage", "prioritize", "prioritise", "queue", "dispatch", "organize", "project management", "check progress"]
  },
  iris: {
    label: "Designer",
    terms: ["design", "review design", "design review", "mockup", "mock up", "wireframe", "prototype", "sketch", "UX", "UI", "user experience", "interface", "layout", "visuals", "usability", "accessibility"]
  },
  mira: {
    label: "Investigator",
    terms: ["investigate", "investigation", "research", "look into", "look up", "find out", "diagnose", "diagnosis", "root cause", "trace", "analyze", "analyse", "evidence", "proposal", "compare", "findings"]
  },
  ellis: {
    label: "Engineer",
    terms: ["code", "coding", "coder", "program", "programming", "programmer", "software", "developer", "develop", "build", "implement", "implementation", "plan", "fix", "bug fix", "repair", "refactor", "automate", "integrate", "configure", "configuration", "set up", "script", "API", "frontend", "backend"]
  },
  nadia: {
    label: "Plan critic",
    terms: ["challenge a plan", "review plan", "critique", "challenge", "assumptions", "adversarial review", "red team", "devil's advocate", "poke holes", "stress test", "counterexample", "premortem", "review proposal", "risk assessment"]
  },
  sage: {
    label: "Code reviewer",
    terms: ["code review", "review code", "review a diff", "inspect changes", "pull request", "PR", "diff", "regressions", "bugs", "defects", "audit code"]
  },
  quinn: {
    label: "Acceptance verifier",
    terms: ["verify", "verification", "test", "testing", "QA", "quality assurance", "acceptance criteria", "check behavior", "check behaviour", "validate", "validation", "smoke test", "reproduce", "end to end", "manual test", "check result"]
  },
  clara: {
    label: "Technical writer",
    terms: ["write", "writing", "article", "blog post", "draft", "copy", "copywriting", "documentation", "docs", "readme", "guide", "tutorial", "edit", "release notes", "prose", "content"]
  },
  vida: {
    label: "Health assessor",
    terms: ["check health", "system health", "service health", "status", "monitor", "monitoring", "uptime", "availability", "reliability", "incident", "outage", "degraded", "operations", "performance"]
  }
};
const personas = Object.keys(specialties) as PersonaId[];
const filler = new Set(["a", "an", "the", "this", "my", "to", "for", "at", "can", "you", "please", "who", "should", "someone", "agent"]);
const wordsOf = (words: string) => words.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const taskWords = (words: string) => wordsOf(words).filter((word) => !filler.has(word));

function oneTypo(query: string, word: string): boolean {
  if (query.length < 5 || Math.abs(word.length - query.length) > 1) return false;
  const [shorter, longer] = query.length <= word.length ? [query, word] : [word, query];
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  if (shorter.length < longer.length) return shorter.slice(i) === longer.slice(i + 1);
  if (shorter.slice(i + 1) === longer.slice(i + 1)) return true;
  return shorter[i] === longer[i + 1] && shorter[i + 1] === longer[i] && shorter.slice(i + 2) === longer.slice(i + 2);
}

export function agentsMatching(query: string, nameOf: (persona: PersonaId) => string) {
  const queryWords = taskWords(query);
  const phrase = queryWords.join(" ");
  const candidates = personas.map((persona) => {
    const name = nameOf(persona);
    const { label, terms } = specialties[persona];
    const names = wordsOf(name);
    const aliases = terms.map(taskWords);
    const words = new Set([...names, ...wordsOf(label), ...aliases.flat()]);
    return { persona, name, label, names, aliases, words };
  });

  const ranked = candidates.flatMap((agent) => {
    if (agent.names.join(" ") === phrase) return [{ agent, rank: 4 }];
    if (agent.aliases.some((alias) => alias.join(" ") === phrase)) return [{ agent, rank: 3 }];
    if (queryWords.every((word) => agent.words.has(word))) return [{ agent, rank: 2 }];
    if (queryWords.every((word) => [...agent.words].some((candidate) => candidate.startsWith(word)))) return [{ agent, rank: 1 }];
    return [];
  });
  if (ranked.length) return ranked.sort((a, b) => b.rank - a.rank).map(({ agent }) => agent);
  return candidates.filter(({ words }) => queryWords.every((word) =>
    words.has(word) || [...words].some((candidate) => oneTypo(word, candidate))
  ));
}
