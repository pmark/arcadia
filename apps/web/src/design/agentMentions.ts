import type { PersonaId } from "../contract/operator.ts";

// These are chooser labels and search examples. They do not assign work.
const specialties: Record<PersonaId, { label: string; cues: readonly string[]; terms: readonly string[] }> = {
  rowan: {
    label: "Coordinator",
    cues: ["coordinate", "assign work", "delegate", "handoff", "triage", "project management", "check progress"],
    terms: ["prioritize", "prioritise", "queue", "dispatch", "organize"]
  },
  iris: {
    label: "Designer",
    cues: ["design", "review design", "design review", "mockup", "mock up", "wireframe", "prototype", "user experience"],
    terms: ["sketch", "UX", "UI", "interface", "layout", "visuals", "usability", "accessibility"]
  },
  mira: {
    label: "Investigator",
    cues: ["investigate", "research", "look into", "look up", "find out", "diagnose", "root cause", "write a proposal"],
    terms: ["investigation", "diagnosis", "trace", "analyze", "analyse", "evidence", "proposal", "compare", "findings"]
  },
  ellis: {
    label: "Engineer",
    cues: ["code", "coding", "program", "programming", "programmer", "write code", "write a program", "write software", "build", "implement", "create a plan", "bug fix", "refactor", "configure"],
    terms: ["coder", "software", "developer", "develop", "implementation", "plan", "fix", "repair", "automate", "integrate", "configuration", "set up", "script", "API", "frontend", "backend"]
  },
  nadia: {
    label: "Plan critic",
    cues: ["challenge a plan", "challenge this plan", "review plan", "review the plan", "adversarial review", "red team", "poke holes", "stress test"],
    terms: ["critique", "challenge", "assumptions", "devil's advocate", "counterexample", "premortem", "review proposal", "risk assessment"]
  },
  sage: {
    label: "Code reviewer",
    cues: ["code review", "review code", "review a diff", "review pull request", "audit code"],
    terms: ["inspect changes", "pull request", "PR", "diff", "regressions", "bugs", "defects"]
  },
  quinn: {
    label: "Acceptance verifier",
    cues: ["verify", "acceptance criteria", "check behavior", "check behaviour", "smoke test", "manual test", "QA"],
    terms: ["verification", "test", "testing", "quality assurance", "validate", "validation", "reproduce", "end to end", "check result"]
  },
  clara: {
    label: "Technical writer",
    cues: ["write", "blog post", "copywriting", "documentation", "readme", "tutorial", "release notes"],
    terms: ["writing", "article", "draft", "copy", "docs", "guide", "edit", "prose", "content"]
  },
  vida: {
    label: "Health assessor",
    cues: ["check health", "system health", "service health", "monitor", "uptime", "outage"],
    terms: ["status", "monitoring", "availability", "reliability", "incident", "degraded", "operations", "performance"]
  }
};
const personas = Object.keys(specialties) as PersonaId[];
const filler = new Set(["a", "an", "the", "this", "my", "some", "to", "for", "at", "can", "you", "please", "who", "should", "someone", "agent"]);
const wordsOf = (words: string) => words.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const taskWords = (words: string) => wordsOf(words).filter((word) => !filler.has(word));
const taskCues = personas.flatMap((persona) =>
  specialties[persona].cues.map((cue) => ({ persona, words: taskWords(cue) }))
).sort((a, b) => b.words.length - a.words.length);

function oneTypo(query: string, word: string): boolean {
  if (query.length < 5 || Math.abs(word.length - query.length) > 1) return false;
  const [shorter, longer] = query.length <= word.length ? [query, word] : [word, query];
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  if (shorter.length < longer.length) return shorter.slice(i) === longer.slice(i + 1);
  if (shorter.slice(i + 1) === longer.slice(i + 1)) return true;
  return shorter[i] === longer[i + 1] && shorter[i + 1] === longer[i] && shorter.slice(i + 2) === longer.slice(i + 2);
}

export function agentsMatching(query: string, nameOf: (persona: PersonaId) => string, mode: "name" | "task" = "task") {
  const queryWords = mode === "name" ? wordsOf(query) : taskWords(query);
  const phrase = queryWords.join(" ");
  const candidates = personas.map((persona) => {
    const name = nameOf(persona);
    const { label, cues, terms } = specialties[persona];
    const names = wordsOf(name);
    const aliases = [...cues, ...terms].map(taskWords);
    const words = new Set([...names, ...wordsOf(label), ...aliases.flat()]);
    return { persona, name, label, names, aliases, words };
  });

  if (mode === "name") {
    return candidates.filter(({ names }) => queryWords.every((word) => names.some((name) => name.startsWith(word))));
  }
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

const phraseAt = (words: readonly string[], phrase: readonly string[], start: number) =>
  phrase.length > 0 && phrase.every((word, i) => word === words[start + i]);

/** Local cues while writing. A name wins within its clause; longer work phrases win over overlapping words. */
export function draftAgentSuggestions(text: string, nameOf: (persona: PersonaId) => string) {
  const names = personas.map((persona) => ({ persona, words: wordsOf(nameOf(persona)) }));
  const ids = new Set<PersonaId>();
  for (const clause of text.split(/[.!?;\n]+|\bseparately\b/i)) {
    const originalWords = wordsOf(clause);
    const named = names.filter(({ words: name }) => originalWords.some((_, i) => phraseAt(originalWords, name, i)));
    if (named.length) {
      named.forEach(({ persona }) => ids.add(persona));
      continue;
    }
    const words = originalWords.filter((word) => !filler.has(word));
    for (let i = 0; i < words.length;) {
      const cue = taskCues.find(({ words: phrase }) => phraseAt(words, phrase, i));
      if (cue) ids.add(cue.persona);
      i += cue?.words.length ?? 1;
    }
  }
  return [...ids].map((persona) => ({ persona, name: nameOf(persona), label: specialties[persona].label }));
}
