/**
 * The one rule for amber (docs/design/calm/README.md §3.1, DESIGN.md §3):
 * the operator is needed now by
 *
 * - a card that is unanswered and has options. A question, a permission, a
 *   given-up failure (Retry / Set aside) and a "Start it?" card all qualify;
 *   a notice with nothing to answer does not. A fix-it card (a broken setup)
 *   qualifies too while open: only the operator can fix it, though Arcadia
 *   closes it once its check passes;
 * - a plan stopped at the operator's own step: the step whose turn has come
 *   in a started plan (the host's `stoppedAtYou`, src/loop/operatorSteps.ts,
 *   carried on each ProjectSummary as `yourSteps`). A paused, held or
 *   back-burner plan, a later step, and a Focus Board step with no plan
 *   behind it are not counted. A step and an open card about the same task
 *   count once, as the card.
 *
 * Every amber surface counts with this rule, so the Focus badge, the
 * weather, Zen, the Focus index, the Portfolio, the brief and the voice never
 * show two numbers. The amber-audit test (attention.test.ts) fails when
 * `"attention"` appears anywhere not listed in docs/design/calm/amber-audit.md.
 */
import { isOpenCard, type DecisionCard, type YourStep } from "../contract/operator.ts";

type CardLike = Pick<DecisionCard, "answer" | "options"> & { kind?: DecisionCard["kind"]; project?: string; taskId?: string | null };

export const needsYouNow = (card: CardLike): boolean => isOpenCard(card);

/** The plan steps that need the operator beyond the open cards: one an open card is already about counts as that card. */
export function stepsNeedingYou(cards: readonly CardLike[], steps: readonly YourStep[] = []): YourStep[] {
  const covered = new Set(cards.filter((card) => needsYouNow(card) && card.taskId).map((card) => `${card.project ?? ""}\u0000${card.taskId}`));
  const seen = new Set<string>();
  return steps.filter((step) => {
    const key = `${step.project}\u0000${step.taskId}`;
    if (covered.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Every project's stopped plans, from the portfolio the host sent (none from an older host). */
export const portfolioSteps = (portfolio: { projects: readonly { yourSteps?: readonly YourStep[] }[] } | null | undefined): YourStep[] =>
  (portfolio?.projects ?? []).flatMap((project) => project.yourSteps ?? []);

/** An item of the host's shared work order (src/loop/workPriority.ts rankReadyWork), as far as ordering steps needs it. */
type Ranked = { project: string; target: { kind: string; id: string } };

/**
 * The stopped plans in the host's shared work order (GET /work-priority), so
 * the brief, the voice, Portfolio and Zen all lead with the same one. A step
 * the order ranks comes first, in its place; steps it doesn't rank follow,
 * the one that frees the most first (the order's own lead fact after
 * importance), then as the host sent them. Without the order, the same
 * fallback orders them all. Pure; the steps themselves are never changed.
 */
export function inWorkOrder<T extends Pick<YourStep, "project" | "taskId" | "code" | "waiting">>(steps: readonly T[], ranked?: readonly Ranked[] | null): T[] {
  const place = (step: T) => {
    const at = (ranked ?? []).findIndex((item) => item.project === step.project && (item.target.id === step.code || item.target.id === step.taskId));
    return at === -1 ? Infinity : at;
  };
  return steps.map((step, i) => ({ step, i, at: place(step) }))
    .sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || b.step.waiting.count - a.step.waiting.count || a.i - b.i)
    .map(({ step }) => step);
}

/** The one number: open cards and stopped plans that need the operator now. */
export const needsYouCount = (cards: readonly CardLike[], steps: readonly YourStep[] = []): number =>
  cards.filter(needsYouNow).length + stepsNeedingYou(cards, steps).length;
