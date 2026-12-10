/**
 * An in-memory OperatorSource over the fixtures. Writes change memory only and
 * are lost on reload. It behaves like the loop where the app depends on it
 * (answering a card resolves the task's open card), and no further.
 */
import {
  OperatorError,
  isOpenCard,
  type Brand,
  type ConversationMessage,
  type LoopProject,
  type OperatorSource,
  type ProjectSummary,
  type TaskStatus
} from "../contract/operator.ts";
import { projectHealth } from "../design/status.ts";
import { withCards } from "../contract/conversation.ts";
import {
  BRANDS,
  FIXTURE_NOW,
  PERSONAS,
  PORTFOLIO_BRAND,
  fixtureCards,
  fixtureConversation,
  fixtureDoc,
  fixtureDocs,
  fixtureProjects
} from "./data.ts";

const clone = <T>(v: T): T => structuredClone(v);

export interface FixtureSourceOptions {
  latencyMs?: number;
  now?: () => string;
  /** Receives a function that appends to the in-memory conversations (the live coordinator's log). */
  exposeLog?: (append: (message: ConversationMessage) => void) => void;
}

export function createFixtureSource(opts: FixtureSourceOptions = {}): OperatorSource {
  const projects = new Map(fixtureProjects().map((p) => [p.slug, p]));
  const cards = fixtureCards();
  const conversations = new Map<string, ConversationMessage[]>();
  const now = opts.now ?? (() => new Date().toISOString());
  let seq = 0;
  const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq += 1)}`;

  const wait = async <T>(value: T): Promise<T> => {
    if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
    return clone(value);
  };
  const get = (slug: string): LoopProject => {
    const p = projects.get(slug);
    if (!p) throw new OperatorError("not_found", `No project ${slug}`);
    return p;
  };
  const convo = (slug: string) => {
    get(slug);
    let list = conversations.get(slug);
    if (!list) conversations.set(slug, (list = fixtureConversation(slug)));
    return list;
  };
  const brand = (slug: string): Brand | null => BRANDS[slug] ?? null;
  opts.exposeLog?.((message) => void convo(message.project).push(message));

  function summary(p: LoopProject): ProjectSummary {
    const counts = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 } as Record<TaskStatus, number>;
    for (const task of p.tasks) counts[task.status] += 1;
    const open = cards.filter((c) => c.project === p.slug && isOpenCard(c));
    const health = open.some((c) => c.kind === "needs-you") ? "attention" : projectHealth(p);
    const active = p.plans.find((pl) => pl.status === "approved");
    const times = p.tasks.flatMap((t) => t.attempts.map((a) => a.endedAt ?? a.startedAt));
    return {
      slug: p.slug,
      title: p.title,
      brand: brand(p.slug),
      summary: p.settings.paused ? "Paused." : active ? active.outcome : "Nothing planned.",
      health,
      openCards: open.length,
      counts,
      paused: p.settings.paused,
      lastActivityAt: times.sort().at(-1) ?? null
    };
  }

  return {
    weather: () => {
      const open = cards.filter((c) => isOpenCard(c) && c.kind === "needs-you");
      const failed = [...projects.values()].flatMap((p) => p.tasks).filter((t) => t.status === "failed").length;
      return wait({
        health: open.length ? ("attention" as const) : failed ? ("failed" as const) : ("working" as const),
        line: open.length ? `${open.length} ${open.length === 1 ? "card waits" : "cards wait"} for you.` : "Everything is moving.",
        reasons: [`${open.length} open cards`, `${failed} failed tasks`],
        at: FIXTURE_NOW
      });
    },
    portfolio: () =>
      wait({ id: "pmark", title: "Portfolio", brand: PORTFOLIO_BRAND, projects: [...projects.values()].map(summary) }),
    project: (slug) => wait({ ...get(slug), brand: brand(slug) }),
    personas: () => wait(PERSONAS),
    conversation: (slug, o) => {
      let list = withCards(convo(slug), cards.filter((c) => c.project === slug), slug);
      if (o?.before) {
        const i = list.findIndex((m) => m.id === o.before);
        if (i >= 0) list = list.slice(0, i);
      }
      return wait(o?.limit ? list.slice(-o.limit) : list);
    },
    say: (slug, text) => {
      const list = convo(slug);
      const message: ConversationMessage = { id: id("msg"), project: slug, at: now(), from: { kind: "operator" }, parts: [{ kind: "text", text }] };
      list.push(message);
      // Fixture coordinator: acknowledge so the UI has a reply to render.
      list.push({
        id: id("msg"),
        project: slug,
        at: now(),
        from: { kind: "persona", persona: "rowan" },
        parts: [{ kind: "text", text: "Noted. (Fixture reply: the coordinator isn't connected yet.)" }]
      });
      return wait(message);
    },
    cards: (o) =>
      wait(
        cards
          .filter((c) => (o?.project ? c.project === o.project : true))
          .filter((c) => (o?.open === undefined ? true : o.open ? isOpenCard(c) : !!c.answer))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      ),
    answerCard: (cardId, input) => {
      const card = cards.find((c) => c.id === cardId);
      if (!card) throw new OperatorError("not_found", `No card ${cardId}`);
      if (card.answer) throw new OperatorError("conflict", "Card already answered");
      const optionId = card.options.length ? input.optionId : null;
      if (card.options.length && !card.options.some((o) => o.id === optionId)) throw new OperatorError("invalid", "Unknown option");
      card.answer = { optionId, note: input.note ?? null, answeredAt: now(), by: "operator" };
      const task = card.taskId ? projects.get(card.project)?.tasks.find((t) => t.id === card.taskId) : undefined;
      if (task && task.openCardId === card.id) {
        task.openCardId = null;
        // Fixture convention: options with these ids skip the task, as their consequences say.
        if (optionId === "skip" || optionId === "none") task.status = "skipped";
        else if (task.status === "needs-you") task.status = "ready";
      }
      return wait(card);
    },
    addTask: (slug, oneLine) => {
      const p = get(slug);
      const plan = p.plans.find((pl) => pl.status === "approved") ?? p.plans[0];
      if (!plan) throw new OperatorError("conflict", "Project has no plan to add a task to");
      const task = {
        id: id(`${plan.id}-t`),
        planId: plan.id,
        title: oneLine,
        acceptance: [],
        persona: "rowan" as const,
        status: "ready" as const,
        dependsOn: [],
        order: Math.max(0, ...p.tasks.map((t) => t.order)) + 1,
        attempts: [],
        openCardId: null
      };
      p.tasks.push(task);
      return wait(task);
    },
    addProposal: (slug, draft) => {
      const p = get(slug);
      if (draft.moduleId && !p.modules.some((m) => m.id === draft.moduleId)) throw new OperatorError("invalid", "Unknown module");
      const proposal = { id: id("p"), ...draft, status: "exploring" as const, planId: null };
      p.proposals.push(proposal);
      return wait(proposal);
    },
    promoteProposal: (slug, proposalId) => {
      const p = get(slug);
      const proposal = p.proposals.find((x) => x.id === proposalId);
      if (!proposal) throw new OperatorError("not_found", "No such proposal");
      if (proposal.status !== "exploring") throw new OperatorError("conflict", "Only an exploring proposal can be promoted");
      const plan = {
        id: id("plan"),
        moduleId: proposal.moduleId,
        title: proposal.title,
        outcome: proposal.body.split(". ")[0] ?? proposal.title,
        status: "draft" as const,
        proposalId,
        priority: p.plans.length + 1,
        approvedAt: null
      };
      p.plans.push(plan);
      proposal.status = "promoted";
      proposal.planId = plan.id;
      return wait(plan);
    },
    approvePlan: (slug, planId) => {
      const plan = get(slug).plans.find((x) => x.id === planId);
      if (!plan) throw new OperatorError("not_found", "No such plan");
      if (plan.status !== "draft" && plan.status !== "paused") throw new OperatorError("conflict", `Plan is ${plan.status}`);
      plan.status = "approved";
      plan.approvedAt = now();
      return wait(plan);
    },
    setPaused: (slug, paused) => {
      const p = get(slug);
      p.settings.paused = paused;
      return wait(p.settings);
    },
    docs: (slug) => {
      const p = get(slug);
      return wait({ project: slug, indexPath: p.memoryIndex, entries: fixtureDocs(slug) });
    },
    doc: (slug, path) => {
      get(slug);
      const body = fixtureDoc(slug, path);
      if (!body) throw new OperatorError("not_found", `No doc ${path}`);
      return wait(body);
    }
  };
}
