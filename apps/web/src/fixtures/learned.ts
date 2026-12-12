/** An invented Learned store for the app on fixtures (no host). Ids match the marks in fixtures/data.ts. */
import { appliesIn, inForce, MAX_ACTIVE_PER_SCOPE, type LearnedAct, type Learning, type LearningScope } from "../contract/learned.ts";
import type { LearnedClient } from "../client/learned.ts";

const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

function learning(id: string, text: string, kind: Learning["kind"], scope: Learning["scope"], o: Partial<Learning> & { by?: Learning["source"]["by"]; how?: Learning["source"]["how"]; project?: string; ago?: number; used?: number; quote?: string; evidence?: string[] } = {}): Learning {
  const at = day(o.ago ?? 3);
  return {
    id,
    text,
    kind,
    scope,
    audience: kind === "preference" ? "rowan" : "both",
    state: o.state ?? "active",
    ...(o.retiredWhy ? { retiredWhy: o.retiredWhy } : {}),
    source: { by: o.by ?? "operator", how: o.how ?? "asked", ...(o.quote ? { quote: o.quote } : {}), ...(o.evidence ? { evidence: o.evidence } : {}), ref: { project: o.project ?? "ppn", ...(o.source?.ref ?? {}) }, at },
    ...(o.followUp ? { followUp: o.followUp } : {}),
    use: o.used ? { count: o.used, lastAt: day(0.4), lastRef: { project: o.project ?? "ppn", messageId: "ppn-9" } } : { count: 0 },
    history: [{ at, by: o.by ?? "operator", change: o.state === "proposed" ? "proposed" : o.how === "noticed" ? "noted" : "saved on the operator's word" }]
  };
}

export function fixtureLearnings(): Learning[] {
  return [
    learning("L1", "Logs are off for the outbox worker; turn them on under its Settings before checking a night run.", "fact", "project:ppn", { by: "rowan", how: "noticed", evidence: ["Step PPN-2: no Logs tab, only Metrics and Settings"], ago: 0.6, used: 1 }),
    learning("L2", "Keep replies short; lead with the answer.", "preference", "everywhere", { quote: "keep it short, answer first", ago: 9, used: 14 }),
    learning("L3", "Production deploys are manual: run wrangler deploy only after the operator allows it on a card.", "practice", "project:ppn", { by: "rowan", how: "noticed", evidence: ["PR #1022 merged but the worker was never deployed"], ago: 1, used: 3 }),
    learning("L4", "Say up front what you can't do before suggesting a workaround.", "preference", "everywhere", { by: "rowan", how: "noticed", state: "proposed", evidence: ["Corrected on 3 Dec", "Corrected on 9 Dec"], ago: 0.4 }),
    learning("L5", "Run the unit tests, not the whole suite, before opening a PR.", "practice", "project:ppn", { quote: "just the unit tests before a PR", ago: 6, used: 7 }),
    learning("L6", "Staging and production share one database.", "fact", "project:ppn", { by: "rowan", how: "noticed", state: "doubted", evidence: ["wrangler.toml lists one D1 binding"], ago: 20, used: 1 }),
    learning("L7", "Levels are plain JSON files, one per world.", "fact", "project:numbertrek", { project: "numbertrek", ago: 4, used: 6 }),
    learning("L8", "Screenshots at phone and desk size, light and dark.", "practice", "project:numbertrek", { project: "numbertrek", by: "rowan", how: "noticed", state: "proposed", ago: 1 }),
    learning("L9", "Workers can deploy with the operator's Allow", "problem", "arcadia", { project: "ppn", ago: 0.5, followUp: { project: "arcadia", taskId: "arc-problem-1" } }),
    learning("L10", "The intake form had seven steps.", "fact", "project:ppn", { state: "retired", retiredWhy: "replaced", ago: 40 })
  ];
}

export function createFixtureLearned(): LearnedClient {
  const all = fixtureLearnings();
  return {
    async view(project) {
      return { learnings: structuredClone(project ? all.filter((l) => appliesIn(l, project)) : all), at: new Date().toISOString() };
    },
    // The same guards as the host's store (server/learned.ts act), so fixtures behave like the real thing.
    async act(input: LearnedAct) {
      const l = all.find((x) => x.id === input.id);
      if (!l) throw new Error(`No learning ${input.id}.`);
      const at = new Date().toISOString();
      const room = (scope: LearningScope, leaving?: string) => {
        if (all.filter((x) => x.scope === scope && inForce(x) && x.id !== leaving).length >= MAX_ACTIVE_PER_SCOPE) throw new Error(`There are already ${MAX_ACTIVE_PER_SCOPE} learnings here. Forget some in Learned first.`);
      };
      const scopeTo = (scope: LearningScope) => {
        const from = l.source.ref.project;
        if (scope !== "everywhere" && scope !== `project:${from}` && !(scope === "arcadia" && (from === "arcadia" || l.scope === "arcadia"))) throw new Error(`${l.id} was learned in ${from}; it can apply there or everywhere.`);
        l.scope = scope;
      };
      const retire = (x: Learning | undefined, why: NonNullable<Learning["retiredWhy"]>) => {
        if (!x || x.state === "retired") return;
        x.history.push({ at, by: "operator", change: `retired: ${why}`, before: x.state });
        Object.assign(x, { state: "retired", retiredWhy: why });
      };
      const replaced = () => all.find((x) => x.id === l.replaces);
      switch (input.act) {
        case "keep":
          if (l.state !== "proposed") throw new Error(`${l.id} is already ${l.state === "retired" ? "retired" : "kept"}.`);
          if (input.scope) scopeTo(input.scope);
          room(l.scope);
          l.state = "active";
          retire(replaced(), "replaced");
          break;
        case "decline":
          if (l.state !== "proposed") throw new Error(`${l.id} isn't waiting for an answer.`);
          retire(l, "declined");
          break;
        case "forget":
          if (l.state === "retired") throw new Error(`${l.id} is already forgotten.`);
          retire(l, "forgotten");
          break;
        case "restore": {
          if (l.state !== "retired") throw new Error(`${l.id} is in force.`);
          const successor = all.find((x) => x.replaces === l.id && inForce(x));
          if (successor) throw new Error(`${l.id} was replaced by ${successor.id}; forget ${successor.id} first.`);
          room(l.scope, l.replaces);
          l.state = "active";
          delete l.retiredWhy;
          retire(replaced(), "replaced");
          break;
        }
        case "edit":
          if (l.state === "retired") throw new Error(`${l.id} is retired; restore it first.`);
          if (!input.text?.trim()) throw new Error("Say the new words.");
          l.text = input.text.trim();
          if (l.state === "doubted") l.state = "active";
          break;
        case "rescope":
          if (!input.scope) throw new Error("Say where it applies: here or everywhere.");
          if (inForce(l) && input.scope !== l.scope) room(input.scope);
          scopeTo(input.scope);
          break;
      }
      l.history.push({ at, by: "operator", change: input.act });
      return structuredClone(l);
    }
  };
}
