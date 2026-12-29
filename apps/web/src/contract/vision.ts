import type { VisionRecovery, RecoveredIntention, RecoveredLandmark } from "../../../../src/ask/visionRecovery.ts";
import type { BenefitAnswer, IntentionTraceView, PortfolioTraceView, SynthesisView } from "../../../../src/loop/visionTrace.ts";
import type { VisionView } from "../../../../src/loop/visions.ts";
import type { VisionFollowUp } from "../../../../src/loop/visionCheckpoint.ts";
import type { ProductRecovery } from "../../../../src/loop/productRecovery.ts";
import type { TradeOffView } from "../../../../src/loop/tradeOffShape.ts";

export const LANDMARKS = ["M0", "M1", "M2", "M3", "M4", "M5"] as const;
export const INTENTIONS = Array.from({ length: 14 }, (_, i) => `F${String(i + 1).padStart(2, "0")}`);

export interface VisionEvidence {
  status: VisionRecovery["status"];
  vision: VisionRecovery["vision"];
  sources: VisionRecovery["sources"];
  landmarks: RecoveredLandmark[];
  intentions: RecoveredIntention[];
  trace: IntentionTraceView;
  decisionCards: Record<string, string>;
}

export interface VisionBoard {
  declaration: VisionView;
  evidence: VisionEvidence | null;
  portfolio: Omit<PortfolioTraceView, "suppressed">;
  synthesis: Omit<SynthesisView, "suppressed">;
  milestones: LinkedMilestone[];
  followUps?: VisionFollowUp[];
  productRecoveries?: ProductRecovery[] | null;
  /** F11: with a Project, its one view (on or off); without, the Projects turned on. Absent on older hosts. */
  tradeOffs?: TradeOffView[];
}

export interface LinkedMilestone {
  project: string;
  milestone: string;
  status: "blocked" | "pending" | "unknown";
  target: { kind: "task" | "plan"; id: string } | null;
}

export interface SaveVision {
  requestId: string;
  baseRevision: number;
  text: string;
  shareable?: boolean;
}

/** The answer to a milestone's optional question, about the observations it showed. */
export interface AnswerMilestone {
  requestId: string;
  milestone: string;
  answer: BenefitAnswer;
  observations: string[];
}

export interface ReviewSuggestion {
  requestId: string;
  suggestion: string;
  choice: "adopt" | "edit" | "dismiss";
  text?: string;
}
