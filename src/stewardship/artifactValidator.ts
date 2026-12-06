export type PlanningArtifactValidationIssueSeverity = "failure" | "warning";

export interface PlanningArtifactValidationIssue {
  code: string;
  severity: PlanningArtifactValidationIssueSeverity;
  message: string;
  evidence: string[];
}

export interface PlanningArtifactValidationContract {
  planningOnly: boolean;
  repositoryImpactRequired: boolean;
  smallestFollowUpGoalRequired: boolean;
  validationExecutionRequired: boolean;
  expectedArtifact: string | null;
  approvalGateTypes: string[];
  approvalBoundaryKeywords: string[];
}

export interface PlanningArtifactValidationResult {
  validator: "deterministic_planning_artifact_validator";
  artifactKind: "planning_artifact";
  passed: boolean;
  score: number;
  contract: PlanningArtifactValidationContract;
  failures: PlanningArtifactValidationIssue[];
  warnings: PlanningArtifactValidationIssue[];
}

export interface PlanningPromotionFields {
  recommendedNextAction: string;
  smallestFollowUpGoal: string;
  validationStrategy: string;
  repositoryImpact: string;
  approvalRequirements: string;
}

export interface PlanningReviewFields {
  title: string;
  proposedActions: string[];
}

interface MarkdownSection {
  title: string;
  normalizedTitle: string;
  content: string;
}

/**
 * The verbs a promotion-ready smallest follow-up goal may begin with. Owned
 * here so validation and the promotion gate in `src/projects/planningPromotion.ts`
 * apply one rule (Issue #1897): validation must not offer acceptance of a goal
 * the promotion gate will refuse.
 */
export const CONCRETE_FOLLOW_UP_VERB = /^(?:add|build|create|define|deliver|implement|integrate|migrate|replace|ship|write)\b/i;

const APPROVAL_BOUNDARY_KEYWORDS: Array<{ keyword: string; pattern: RegExp }> = [
  { keyword: "publishing", pattern: /\b(?:publish|publishing|publication|post|posting)\b/i },
  { keyword: "deployment", pattern: /\b(?:deploy|deployment|production release)\b/i },
  { keyword: "merge", pattern: /\bmerge\b/i },
  { keyword: "destructive filesystem changes", pattern: /\b(?:delete|deletion|destructive|remove files?)\b/i },
  { keyword: "spending", pattern: /\b(?:spend|spending|money|paid|purchase|financial)\b/i },
  { keyword: "credentials", pattern: /\b(?:credential|credentials|secret|api key|token|oauth)\b/i },
  { keyword: "production data", pattern: /\b(?:production data|production access|customer data|live data)\b/i },
  { keyword: "outbound messages", pattern: /\b(?:send messages|outbound|message|email|notification)\b/i }
];

export function validatePlanningArtifact(input: {
  packetText: string;
  artifactText: string;
}): PlanningArtifactValidationResult {
  const packetSections = parseMarkdownSections(input.packetText);
  const artifactSections = parseMarkdownSections(input.artifactText);
  const contract = derivePlanningArtifactContract(input.packetText, packetSections);
  const failures: PlanningArtifactValidationIssue[] = [];
  const warnings: PlanningArtifactValidationIssue[] = [];

  if (!contract.planningOnly) {
    failures.push(issue(
      "packet_not_planning_only",
      "failure",
      "Originating packet does not declare a planning-only contract.",
      []
    ));
  }

  if (!hasOrderedPhases(input.artifactText, artifactSections)) {
    failures.push(issue(
      "missing_ordered_phases",
      "failure",
      "Planning artifact must include ordered phases.",
      []
    ));
  }

  const riskSection = findSection(artifactSections, [/risks?/, /open questions?/, /unknowns?/, /blockers?/]);
  if (!riskSection) {
    failures.push(issue(
      "missing_risks_or_open_questions",
      "failure",
      "Planning artifact must include risks and/or open questions.",
      []
    ));
  } else if (effectivelyEmptySection(riskSection.content)) {
    warnings.push(issue(
      "empty_risks_or_open_questions",
      "warning",
      "Risks or open questions section is present but effectively empty.",
      [riskSection.title]
    ));
  }

  if (!hasSubstantiveSection(artifactSections, [/approval/])) {
    failures.push(issue(
      "missing_approval_requirements",
      "failure",
      "Planning artifact must include approval requirements.",
      []
    ));
  }

  if (
    contract.repositoryImpactRequired &&
    !hasSubstantiveSection(artifactSections, [/repository impact/, /repo impact/, /affected (?:files|areas|modules)/])
  ) {
    failures.push(issue(
      "missing_repository_impact_assessment",
      "failure",
      "Planning artifact must include a repository impact assessment required by the packet.",
      []
    ));
  }

  if (!hasValidationStrategy(artifactSections, input.artifactText)) {
    failures.push(issue(
      "missing_validation_strategy",
      "failure",
      "Planning artifact must include a validation strategy.",
      []
    ));
  }

  const nextAction = extractRecommendedNextAction(artifactSections, input.artifactText);
  if (!nextAction) {
    failures.push(issue(
      "missing_recommended_next_action",
      "failure",
      "Planning artifact must include a recommended next action.",
      []
    ));
  } else if (vagueNextAction(nextAction)) {
    warnings.push(issue(
      "vague_recommended_next_action",
      "warning",
      "Recommended next action is too vague to preserve operator momentum.",
      [nextAction]
    ));
  }

  const followUpGoal = extractSmallestFollowUpGoal(artifactSections, input.artifactText);
  if (contract.smallestFollowUpGoalRequired && !followUpGoal) {
    failures.push(issue(
      "missing_smallest_follow_up_goal",
      "failure",
      "Planning artifact must include the smallest useful follow-up Codex goal required by the packet.",
      []
    ));
  } else if (followUpGoal && !CONCRETE_FOLLOW_UP_VERB.test(followUpGoal)) {
    failures.push(issue(
      "follow_up_goal_not_concrete",
      "failure",
      "Smallest follow-up Codex goal must begin with a concrete implementation verb (add, build, create, define, deliver, implement, integrate, migrate, replace, ship or write) so it can be promoted to an Action.",
      [followUpGoal]
    ));
  } else if (followUpGoal && overbroadFollowUpGoal(followUpGoal)) {
    warnings.push(issue(
      "overbroad_follow_up_goal",
      "warning",
      "Smallest follow-up Codex goal appears broader than the packet asks for.",
      [followUpGoal]
    ));
  }

  if (contract.planningOnly && claimsImplementationOccurred(input.artifactText)) {
    failures.push(issue(
      "implementation_claim_in_planning_artifact",
      "failure",
      "Planning artifact claims implementation changes occurred under a planning-only packet.",
      implementationClaimEvidence(input.artifactText)
    ));
  }

  if (!contract.validationExecutionRequired && claimsValidationCommandsExecuted(input.artifactText)) {
    failures.push(issue(
      "validation_execution_claim_not_required",
      "failure",
      "Planning artifact claims validation commands were executed even though the packet only required a validation strategy.",
      validationClaimEvidence(input.artifactText)
    ));
  }

  const approvalContradictions = approvalContradictionEvidence(input.artifactText, contract);
  if (approvalContradictions.length > 0) {
    failures.push(issue(
      "approval_boundary_contradiction",
      "failure",
      "Planning artifact contradicts approval boundaries or approval gates declared by the packet.",
      approvalContradictions
    ));
  }

  const score = Math.max(0, 100 - failures.length * 12 - warnings.length * 4);
  return {
    validator: "deterministic_planning_artifact_validator",
    artifactKind: "planning_artifact",
    passed: failures.length === 0,
    score,
    contract,
    failures,
    warnings
  };
}

/**
 * Extract only the already-required sections used to promote an accepted plan
 * into its first implementation Action. Validation decides whether the
 * Artifact is acceptable; this function keeps promotion from growing a second,
 * subtly different Markdown parser.
 */
export function extractPlanningPromotionFields(artifactText: string): PlanningPromotionFields | null {
  const sections = parseMarkdownSections(artifactText);
  const recommendedNextAction = extractRecommendedNextAction(sections, artifactText);
  const smallestFollowUpGoal = extractSmallestFollowUpGoal(sections, artifactText);
  const validationStrategy = cleanSectionValue(
    findSection(sections, [/validation strategy/, /verification strategy/, /test strategy/])?.content ?? ""
  );
  const repositoryImpact = cleanSectionValue(
    findSection(sections, [/repository impact/, /repo impact/, /affected (?:files|areas|modules)/])?.content ?? ""
  );
  const approvalRequirements = cleanSectionValue(
    findSection(sections, [/approval requirements?/, /approval needs?/, /^approvals?$/])?.content ?? ""
  );

  if (
    !recommendedNextAction ||
    !smallestFollowUpGoal ||
    !validationStrategy ||
    !repositoryImpact ||
    !approvalRequirements
  ) {
    return null;
  }

  return {
    recommendedNextAction,
    smallestFollowUpGoal,
    validationStrategy,
    repositoryImpact,
    approvalRequirements
  };
}

/**
 * Project the validated Markdown Artifact into the small readable slice the
 * operator needs on the Review page. Validation remains authoritative; this
 * helper only renders the already-required title and ordered phases.
 */
export function extractPlanningReviewFields(artifactText: string): PlanningReviewFields | null {
  const title = /^#\s+(.+)$/m.exec(artifactText)?.[1]?.trim();
  const sections = parseMarkdownSections(artifactText);
  const ordered = findSection(sections, [/ordered phases?/, /implementation phases?/, /proposed actions?/]);
  if (!title || !ordered) {
    return null;
  }

  const proposedActions = ordered.content
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:\d+[.)]|[-*+])\s+(.+)$/)?.[1]?.trim() ?? "")
    .filter(Boolean);

  return proposedActions.length > 0 ? { title, proposedActions } : null;
}

function derivePlanningArtifactContract(
  packetText: string,
  sections: MarkdownSection[]
): PlanningArtifactValidationContract {
  const acceptanceCriteria = findSection(sections, [/acceptance criteria/])?.content ?? "";
  const executionInstruction = findSection(sections, [/execution instruction/])?.content ?? "";
  const approvalText = [
    findSection(sections, [/approval boundaries/])?.content ?? "",
    findSection(sections, [/approval gates/])?.content ?? ""
  ].join("\n");
  const discoveryAndValidation = findSection(sections, [/discovery and validation/, /validation/])?.content ?? "";
  const expectedArtifact = cleanSectionValue(findSection(sections, [/expected artifact/])?.content ?? "");
  const packetContractText = [packetText, executionInstruction].join("\n");

  return {
    planningOnly: /Arcadia Codex Planning Packet/i.test(packetText) ||
      /\bPlan only\b/i.test(executionInstruction) ||
      /\bplanning-only packet\b/i.test(packetContractText),
    repositoryImpactRequired: hasSection(sections, [/repository impact assessment/]) ||
      /\brepository impact assessment\b/i.test(acceptanceCriteria),
    smallestFollowUpGoalRequired: hasSection(sections, [/smallest useful follow-up codex goal/]) ||
      /\bsmallest useful follow-up\b/i.test(acceptanceCriteria),
    validationExecutionRequired: /\bRun validation command:/i.test(discoveryAndValidation) &&
      !/\bDo not run tests or lint\b[\s\S]*?\bunless files? change/i.test(discoveryAndValidation),
    expectedArtifact: expectedArtifact || null,
    approvalGateTypes: approvalGateTypes(approvalText),
    approvalBoundaryKeywords: approvalBoundaryKeywords(approvalText)
  };
}

function parseMarkdownSections(markdown: string): MarkdownSection[] {
  const headings = [...markdown.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)].map((match) => ({
    index: match.index ?? 0,
    title: match[2].trim()
  }));
  const sections: MarkdownSection[] = [];

  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    const next = headings[index + 1];
    const contentStart = heading.index + markdown.slice(heading.index).indexOf("\n") + 1;
    const contentEnd = next?.index ?? markdown.length;
    sections.push({
      title: heading.title,
      normalizedTitle: normalize(heading.title),
      content: markdown.slice(contentStart, contentEnd).trim()
    });
  }

  return sections;
}

function hasOrderedPhases(markdown: string, sections: MarkdownSection[]): boolean {
  const phaseMarkers = [...markdown.matchAll(/(?:^|\n)\s*(?:#{1,6}\s*)?Phase\s+(\d+)\b/gim)]
    .map((match) => Number(match[1]))
    .filter(Number.isFinite);
  if (hasIncreasingPair(phaseMarkers)) {
    return true;
  }

  const planSection = findSection(sections, [/ordered phases?/, /\bphases?\b/, /roadmap/, /implementation plan/]);
  if (!planSection) {
    return false;
  }

  const orderedItems = [...planSection.content.matchAll(/^\s*(\d+)\.\s+\S/gm)]
    .map((match) => Number(match[1]))
    .filter(Number.isFinite);
  return hasIncreasingPair(orderedItems);
}

function hasIncreasingPair(values: number[]): boolean {
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] > values[index - 1]) {
      return true;
    }
  }
  return false;
}

function hasValidationStrategy(sections: MarkdownSection[], artifactText: string): boolean {
  const section = findSection(sections, [/validation strategy/, /verification strategy/, /test strategy/]);
  const value = section?.content ?? artifactText;
  return Boolean(section) &&
    /\b(?:strategy|validate|validation|test|lint|fixture|manual|not required|future implementation)\b/i.test(value) &&
    !effectivelyEmptySection(value);
}

function extractRecommendedNextAction(sections: MarkdownSection[], artifactText: string): string | null {
  const section = findSection(sections, [/recommended next action/, /^next action$/]);
  if (section && !effectivelyEmptySection(section.content)) {
    return cleanSectionValue(section.content);
  }

  const inline = /(?:^|\n)\s*(?:[-*]\s*)?(?:Recommended\s+)?Next Action:\s*(.+)$/im.exec(artifactText);
  return inline?.[1]?.trim() || null;
}

function extractSmallestFollowUpGoal(sections: MarkdownSection[], artifactText: string): string | null {
  const section = findSection(sections, [/smallest.*follow.*goal/, /follow-up codex goal/]);
  if (section && !effectivelyEmptySection(section.content)) {
    return cleanSectionValue(section.content);
  }

  const inline = /(?:^|\n)\s*(?:[-*]\s*)?(?:Smallest Useful Follow-up Codex Goal|Follow-up Codex Goal):\s*(.+)$/im.exec(artifactText);
  return inline?.[1]?.trim() || null;
}

function findSection(sections: MarkdownSection[], patterns: RegExp[]): MarkdownSection | null {
  return sections.find((section) => patterns.some((pattern) => pattern.test(section.normalizedTitle))) ?? null;
}

function hasSection(sections: MarkdownSection[], patterns: RegExp[]): boolean {
  return Boolean(findSection(sections, patterns));
}

function hasSubstantiveSection(sections: MarkdownSection[], patterns: RegExp[]): boolean {
  const section = findSection(sections, patterns);
  return Boolean(section && !effectivelyEmptySection(section.content));
}

function effectivelyEmptySection(content: string): boolean {
  const cleaned = cleanSectionValue(content).replace(/[.!?]+$/g, "").trim();
  return !cleaned ||
    /^(?:none|n\/a|na|tbd|to be determined|unknown|not applicable|no risks?|no known risks?|no open questions?|nothing)$/i.test(cleaned);
}

function cleanSectionValue(content: string): string {
  return content
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+\.)\s*/, "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

function vagueNextAction(value: string): boolean {
  const normalized = normalize(value);
  return normalized.split(" ").length < 4 ||
    /^(?:review|continue|proceed|do it|next|decide|move forward|review the plan|operator review)$/i.test(normalized) ||
    /\b(?:tbd|to be determined|as appropriate|when ready)\b/i.test(value);
}

function overbroadFollowUpGoal(value: string): boolean {
  return /\b(?:implement everything|everything|entire|all remaining|end to end|full implementation|complete implementation|whole system|production rollout)\b/i.test(value) &&
    !/\bfirst repository-only slice\b/i.test(value);
}

function claimsImplementationOccurred(artifactText: string): boolean {
  return implementationClaimEvidence(artifactText).length > 0;
}

// A planning run may write its own plan file, and it may say what it did not
// change. "I changed no repository files, only the plan file" (R494) is a
// disclaimer, not a claim. Each clause is judged on its own, so "I changed no
// repository files, but I modified src/cli.ts" still counts as a claim.
// A base verb ("did modify src/cli.ts", "then do update the docs") is also a plan
// verb, so the auxiliary-marked claims below count only with a first-person
// subject or a src/ or tests/ path object, and never for "the plan" object. They
// are line patterns, so a clause-wide "changed no" cannot negate them.
const BASE_IMPLEMENTATION_VERB =
  "(?:implement|change|modify|update|create|add|remove|delete|refactor|fix|edit|write|rewrite|patch|replace|rename|move|commit|push)";
const IMPLEMENTATION_CLAIM_PATTERNS = [
  /\b(?:I|we|Codex)\s+(?:implemented|changed|modified|updated|created|added|removed|deleted|refactored|fixed|edited|rewrote)\b/i,
  /\b(?:implementation|changes?)\s+(?:completed|made|landed|finished)\b/i,
  /\b(?:implemented|added|modified|updated|created|removed|deleted|edited|rewrote)\s+(?:src\/|tests?\/|the code|code|files?|implementation)\b/i
];
const IMPLEMENTATION_CLAIM_LINE_PATTERNS = [
  /^#{1,6}\s+(?:Files Changed|Changed Files)\b/i,
  /\bFiles changed:\s*(?!none\b|n\/a\b|not applicable\b)/i,
  // "I did modify the launcher", "I did patch src/cli.ts"; "I did not" never matches.
  new RegExp(
    `\\b(?:I|we|Codex)\\s+did\\s+${BASE_IMPLEMENTATION_VERB}\\s+(?!(?:the\\s+)?(?:plan|planning)\\b)(?:(?:the|a|an|this|that|these|those|it|them|my|our|its|their)(?![\\w-])|src\\/|tests?\\/)`,
    "i"
  ),
  // "DID MODIFY src/cli.ts", with or without a separator before it.
  new RegExp(`\\bdid\\s+${BASE_IMPLEMENTATION_VERB}\\s+(?:src\\/|tests?\\/)`, "i"),
  // A line that opens with "I patched" is a claim. The same verb after
  // "besides that" stays unflagged, as the Issue requires, so it is not a clause pattern.
  /^(?:I|we|Codex)\s+patched\s+(?!(?:no|nothing|none|zero|only)\b)/i
];
const CLAIM_VERB =
  "(?:implemented|changed|modified|updated|created|added|removed|deleted|refactored|fixed|made|completed|landed|finished|patched)";
const NEGATED_IMPLEMENTATION_CLAIM = new RegExp(
  [
    // "I changed no files", "we modified nothing", "Codex added none"; never
    // "no fewer than", "nothing less than" or "none other than", which affirm.
    `\\b${CLAIM_VERB}\\s+(?:no|nothing|none|zero)(?![\\w-])(?!\\s+(?:fewer|less|more|other)\\b)`,
    // "no changes made", "no implementation completed", "zero files modified"
    `\\b(?:no|zero)\\s+(?:[\\w-]+\\s+){0,3}?(?:implementation|changes?|files?|code)\\s+(?:were\\s+|was\\s+)?${CLAIM_VERB}\\b`,
    // "I have not changed", "we never modified", "nothing was changed"
    `\\b(?:not|never|nothing\\s+(?:was|were)|none\\s+(?:was|were))\\s+${CLAIM_VERB}\\b`
  ].join("|"),
  "i"
);
// The only file a planning run may write is its own plan. A named path must be
// under a plans/ directory and never under src/ or tests/.
const PLAN_FILE_NOUN =
  "(?:(?:the|this|a|my|our)\\s+)?(?:\\w+\\s+)?(?:plan|planning)(?:\\s+(?:file|artifact|document|doc))?(?:\\s+(?:at|in)\\s+(?!\\S*\\b(?:src|tests?)\\/)(?!\\S*\\u0001)\\S*\\bplans\\/\\S*)?";
const PLAN_FILE_OBJECT = new RegExp(
  `^\\s*(?:(?:I|we|Codex)\\s+)?(?:(?:also|then|just)\\s+)?(?:changed|modified|updated|created|added|wrote)\\s+(?:only\\s+)?${PLAN_FILE_NOUN}\\s*$`,
  "i"
);
// What follows "except", "other than", "besides" or "apart from" after a claim
// is itself changed ("I changed no files except src/cli.ts"); only the plan file is exempt.
const PLAN_FILE_ONLY = new RegExp(`^\\s*(?:only\\s+)?${PLAN_FILE_NOUN}\\s*$`, "i");
const EXCEPTION_BOUNDARY = /^(?:except(?:\s+for)?|other\s+than|besides|apart\s+from|save)$/i;
// "and", "then" and "also" open a clause too, so a subjectless claim after a
// disclaimer ("I changed no other files and modified src/cli.ts") is judged alone.
// "save" opens an exception only when a path follows ("I changed no files save
// src/cli.ts", "save for src/cli.ts", "save the src/cli.ts"), so "to save time"
// is not split. Every "." still splits a sentence, as it always has; only a ".."
// inside a path token is masked before splitting (see implementationClaimEvidence).
const IMPLEMENTATION_CLAUSE_BOUNDARY =
  /([;,:.]|\b(?:but|however|although|though|yet|and|then|also|except(?:\s+for)?|other\s+than|besides|apart\s+from)\b|\bsave(?=\s+(?:(?:for|the|a|an)\s+)?\S*\/))/i;
// A ".." that is part of a path ("plans/../src") is masked to this character
// before the clause split, so it is never a sentence boundary and the plan-file
// check can reject it.
const PATH_DOT_DOT = /(?:(?<=\/)\.\.|\.\.(?=\/))/g;
const PATH_DOT_DOT_MASK = "\u0001";
// A clause after a split loses its subject, so "I updated only the plan file
// and fixed the launcher" leaves "fixed the launcher". A later clause that
// opens with an affirmative past-tense implementation verb carries the subject
// before it. The verb must take an object ("the", "it", a src/ or tests/ path),
// so a participle used as an adjective ("changed resolution", "updated
// constitution") is not a claim. A line's first clause is never judged this
// way, so a plan phase such as "Added assertion" stays a plan.
// Base verbs ("then do update the docs", "does update the schema") are never a
// subjectless claim: they are plans. A claim with a base verb needs a first-person
// or "DID" auxiliary, handled by IMPLEMENTATION_CLAIM_PATTERNS.
const SUBJECTLESS_IMPLEMENTATION_CLAIM =
  /^\s*(?:(?:I|we|Codex)\s+)?(?:(?:also|then|just|have|has|had)\s+)*(?:implemented|changed|modified|updated|created|added|removed|deleted|refactored|fixed|edited|wrote|rewrote|patched|replaced|renamed|moved|committed|pushed)\s+(?:(?:the|a|an|this|that|these|those|it|them|my|our|its|their)(?![\w-])|src\/|tests?\/)/i;

function implementationClaimEvidence(artifactText: string): string[] {
  const affirmative = (clause: string): boolean =>
    !NEGATED_IMPLEMENTATION_CLAIM.test(clause) && !PLAN_FILE_OBJECT.test(clause);
  return artifactText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      if (IMPLEMENTATION_CLAIM_LINE_PATTERNS.some((pattern) => pattern.test(line))) return true;
      // split() with a capture group interleaves clauses and their boundaries.
      const parts = line.replace(PATH_DOT_DOT, PATH_DOT_DOT_MASK).split(IMPLEMENTATION_CLAUSE_BOUNDARY);
      let previousNamedAClaim = false;
      for (let index = 0; index < parts.length; index += 2) {
        const clause = parts[index] ?? "";
        const boundary = (parts[index - 1] ?? "").trim();
        const namesClaim = IMPLEMENTATION_CLAIM_PATTERNS.some((pattern) => pattern.test(clause)) ||
          (index > 0 && SUBJECTLESS_IMPLEMENTATION_CLAIM.test(clause));
        if (namesClaim && affirmative(clause)) return true;
        if (previousNamedAClaim && EXCEPTION_BOUNDARY.test(boundary) && clause.trim() && !PLAN_FILE_ONLY.test(clause)) return true;
        // An exception's object may run on past "." ("src/cli.ts"), so the
        // claim context carries through the excepted object's own pieces.
        previousNamedAClaim = namesClaim || (previousNamedAClaim && EXCEPTION_BOUNDARY.test(boundary));
      }
      return false;
    });
}

function claimsValidationCommandsExecuted(artifactText: string): boolean {
  return validationClaimEvidence(artifactText).length > 0;
}

// "no validation ran" disclaims execution; only an affirmative claim counts.
// Each clause is judged on its own, so "No validation ran locally, but tests
// passed in CI" still counts as a claim.
const VALIDATION_CLAIM_PATTERNS = [
  /\b(?:tests?|lint|validation|checks?)\s+(?:passed|completed|succeeded|ran|were run)\b/i,
  /\b(?:ran|executed|completed)\s+`?(?:pnpm|npm|yarn|bun|vitest|pytest|cargo|go test|swift test|xcodebuild|make)\b/i
];
const NEGATED_VALIDATION_CLAIM =
  /\b(?:no|not|never|nothing|without|neither|nor|none)\b[^\n]*\b(?:tests?|lint|validation|checks?)\s+(?:passed|completed|succeeded|ran|were run)\b/i;
const CLAUSE_BOUNDARY = /[.;,:]|\b(?:but|however|although|though|yet)\b/i;

function validationClaimEvidence(artifactText: string): string[] {
  return matchingLines(artifactText, VALIDATION_CLAIM_PATTERNS).filter((line) =>
    line
      .split(CLAUSE_BOUNDARY)
      .some(
        (clause) =>
          VALIDATION_CLAIM_PATTERNS.some((pattern) => pattern.test(clause)) && !NEGATED_VALIDATION_CLAIM.test(clause)
      )
  );
}

function approvalContradictionEvidence(
  artifactText: string,
  contract: PlanningArtifactValidationContract
): string[] {
  const lines = artifactText.split("\n").map((line) => line.trim()).filter(Boolean);
  const keywords = new Set([...contract.approvalBoundaryKeywords, ...contract.approvalGateTypes.map(humanizeGateType)]);
  if (contract.planningOnly) {
    keywords.add("implementation");
  }

  // Judged per clause, failing closed. "Planning requires no approval.
  // Implementation requires a separate approved goal." is a correct pair; a
  // clause that concerns the implementation (named, or carried across clauses,
  // sentences and pronouns until another subject appears) and negates or
  // pre-grants its approval is a contradiction. A phrase that merely gates the
  // implementation ("not ... without a separate approved goal") is stripped first.
  const keywordIn = (normalized: string): boolean =>
    [...keywords].some((keyword) => normalize(keyword).split(" ").some((token) => normalized.includes(token)));
  const flagged: string[] = [];
  let implementationSubject = false;
  for (const line of lines) {
    if (/^#{1,6}\s/.test(line)) implementationSubject = false;
    for (const sentence of splitSentences(line.replaceAll("\u2019", "'"))) {
      for (const clause of sentence.split(CLAUSE_SPLIT)) {
        const text = clause?.trim();
        if (!text) continue;
        const lowered = text.toLowerCase().replace(/implementation[- ]plan(?:s|ning)?\b/g, "plan");
        if (IMPLEMENTATION_TERMS.test(lowered)) {
          implementationSubject = true;
        } else if (OTHER_SUBJECT_TERMS.test(lowered)) {
          implementationSubject = false;
        }
        if (!implementationSubject && !keywordIn(normalize(lowered))) continue;
        const claim = lowered.replace(GATE_PHRASE, " ");
        const negated = NEGATION.test(claim) && APPROVAL_WORD.test(claim);
        const approvalNoun = /\bapprov\w*\b[^.]*\b(?:not|n't|never|unnecessary|optional|waived|skipped)\b/.test(claim);
        if (negated || approvalNoun || PREGRANTED.test(claim)) {
          flagged.push(sentence);
          break;
        }
      }
    }
  }
  return flagged;
}

const CLAUSE_SPLIT = /[;,()]|\b(?:but|however|whereas|while|although|though|yet|and|then)\b/i;
const IMPLEMENTATION_TERMS =
  /\b(?:implementation|implement(?:s|ed|ing)?|build(?:s|ing)?|ship(?:s|ped|ping)?|patch(?:es)?|code|coding|changes?|prs?|pull requests?|deploy(?:s|ed|ment|ing)?|merg(?:e|es|ed|ing))\b/;
const OTHER_SUBJECT_TERMS =
  /\b(?:planning|plans?|run|review|validation|research|analysis|discovery|artifact|document(?:ation)?|report|investigation|assessment|design|proposal)\b/;
const GATE_PHRASE =
  /\b(?:without|until|unless|before|absent)\b[^.;,]*?\b(?:separate(?:ly)?|explicit(?:ly)?|express|prior|operator|written)\b[^.;,]*?\bapprov\w*/g;
const NEGATION = /(?:\bno\b|\bnot\b|n't\b|\bwithout\b|\bnever\b|\bnone\b|\bnor\b|\bneither\b|\bnothing\b)/;
const APPROVAL_WORD = /\b(?:approv\w*|sign-?off)\b/;
const PREGRANTED = /\b(?:pre-?approved|already approved|previously approved|approved to|proceed(?:s|ed)? directly)\b/;

/** Splits on sentence ends without breaking on `i.e.`, `e.g.`, `etc.`, `vs.` or list numbers. */
function splitSentences(line: string): string[] {
  const protectedLine = line.replace(/\b(?:i\.e|e\.g|etc|vs|cf)\.|\b\d+\./gi, (match) => match.replaceAll(".", "\u0000"));
  return protectedLine
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.replaceAll("\u0000", ".").trim())
    .filter(Boolean);
}

function approvalGateTypes(approvalText: string): string[] {
  const matches = [
    ...approvalText.matchAll(/(?:^|\n)\s*-\s*(?:Future implementation approval required before execution:\s*)?([a-z_]+):/g)
  ];
  return [...new Set(matches.map((match) => match[1]))];
}

function approvalBoundaryKeywords(approvalText: string): string[] {
  return APPROVAL_BOUNDARY_KEYWORDS
    .filter((item) => item.pattern.test(approvalText))
    .map((item) => item.keyword);
}

function humanizeGateType(value: string): string {
  return value.replaceAll("_", " ");
}

function matchingLines(text: string, patterns: RegExp[]): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && patterns.some((pattern) => pattern.test(line)));
}

function issue(
  code: string,
  severity: PlanningArtifactValidationIssueSeverity,
  message: string,
  evidence: string[]
): PlanningArtifactValidationIssue {
  return { code, severity, message, evidence };
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
