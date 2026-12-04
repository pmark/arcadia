---
arcadia: v1
type: plan
slug: real-work-display-fixes-20261130
project: arcadia
status: draft
milestone: Real-work display fixes 20261130
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-11-29
actions:
  - id: timeline-summary-clip-keeps-surrogate-pairs
    title: Make timeline event summaries clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make timeline event summaries clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    expected_artifact: Evidence satisfying Agent Ask timeline-summary-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "boundSummary in src/timeline/schema.ts cuts event summaries by UTF-16 units, so a cut inside an emoji leaves a lone surrogate before the ellipsis, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - tests/pin-timeline-summary-and-order.test.ts gains a test in the existing "timeline boundSummary" describe that asserts boundSummary("x".repeat(238) + "🚦 tail") toBe "x".repeat(238) + "🚦…" (U+1F6A6 then U+2026) and that encodeURIComponent of it does not throw (it throws URIError on a lone surrogate). On main the result is "x".repeat(238) + "\ud83d…" (a lone high surrogate before the ellipsis), so the test fails before the fix.
      - The same file asserts that boundSummary("x".repeat(239) + "🚦") returns its input unchanged (240 code points, the maximum; main returns "x".repeat(239) + "…"), and every existing test in the file (the 240-character string returned unchanged and the 241-character string cut to "y".repeat(239) + "…" with toHaveLength(240)) is unchanged and still passes.
      - "src/timeline/schema.ts changes only boundSummary: MAX_SUMMARY stays 240, the whitespace flattening and trim are unchanged, and no other function, export, constant or import in the file changes. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): boundSummary (src/timeline/schema.ts:198-201) cuts with flat.slice(0, MAX_SUMMARY - 1), so boundSummary(\"x\".repeat(238) + \"🚦 tail\") ends in \"x\\ud83d…\" and encodeURIComponent of it throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same inputs; it gave the strings in the criteria): ; const points = Array.from(flat); ; return points.length > MAX_SUMMARY ? `${points.slice(0, MAX_SUMMARY - 1).join(\"\")}…` : flat;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/timeline/schema.ts (an existing source file, no new source file) and tests/pin-timeline-summary-and-order.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/timeline/schema.ts", "tests/pin-timeline-summary-and-order.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: route-step-reason-clip-keeps-surrogate-pairs
    title: Make North Star route step reasons clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make North Star route step reasons clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    expected_artifact: Evidence satisfying Agent Ask route-step-reason-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "oneLineReason in src/northStar/stepReason.ts cuts a declared why by UTF-16 units, so a cut inside an emoji leaves a lone surrogate before the ellipsis, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - tests/pin-north-star-step-reasons.test.ts gains a test in the existing "North Star step reasons" describe that asserts oneLineReason("a".repeat(298) + "🚦 tail") toBe "a".repeat(298) + "🚦…" (U+1F6A6 then U+2026) and that encodeURIComponent of it does not throw (it throws URIError on a lone surrogate). On main the result is "a".repeat(298) + "\ud83d…", so the test fails before the fix.
      - The same file asserts that oneLineReason("a".repeat(299) + "🚦") returns its input unchanged (300 code points, the maximum; main returns "a".repeat(299) + "…") and that oneLineReason("a".repeat(298) + " b c") toBe "a".repeat(298) + "…" (the space before the cut is still trimmed), and every existing test in the file (including the exact-maximum case and the one-over cut with toHaveLength(STEP_REASON_MAX_LENGTH)) is unchanged and still passes.
      - "src/northStar/stepReason.ts changes only the body of oneLineReason (its doc comments may say code points): STEP_REASON_MAX_LENGTH stays 300, the whitespace collapse and the trimEnd before the ellipsis are kept, and stepReason, completesGate, remainderOf and every other export are unchanged. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): oneLineReason (src/northStar/stepReason.ts:26-31) cuts with collapsed.slice(0, STEP_REASON_MAX_LENGTH - 1), so oneLineReason(\"a\".repeat(298) + \"🚦 tail\") ends in \"a\\ud83d…\" and encodeURIComponent of it throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same inputs; it gave the strings in the criteria): ; const points = Array.from(collapsed); ; return points.length > STEP_REASON_MAX_LENGTH ; ? `${points.slice(0, STEP_REASON_MAX_LENGTH - 1).join(\"\").trimEnd()}\\u2026` ; : collapsed;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/northStar/stepReason.ts (an existing source file, no new source file) and tests/pin-north-star-step-reasons.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/northStar/stepReason.ts", "tests/pin-north-star-step-reasons.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: journey-detail-clip-keeps-surrogate-pairs
    title: Make Journey headlines and details clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make Journey headlines and details clip by code points so an emoji is never split into a lone surrogate before the ellipsis.
    expected_artifact: Evidence satisfying Agent Ask journey-detail-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "firstLine in src/journey/derive.ts cuts Journey details by UTF-16 units, so a cut inside an emoji leaves a lone surrogate before the ellipsis, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - tests/journey.test.ts gains a test in the existing "classifyObstacle" describe (where firstLine's existing test lives) that asserts firstLine("r".repeat(398) + "🚦 tail") toBe "r".repeat(398) + "🚦…" and firstLine("q".repeat(198) + "🚦 tail", 200) toBe "q".repeat(198) + "🚦…" (U+1F6A6 then U+2026), and that encodeURIComponent of each does not throw (it throws URIError on a lone surrogate). On main these end in "\ud83d…", so the test fails before the fix.
      - "The same file asserts that firstLine(\"r\".repeat(399) + \"🚦\") returns its input unchanged (400 code points, the default limit; main returns \"r\".repeat(399) + \"…\") and that firstLine(\"z\".repeat(401)) toBe \"z\".repeat(399) + \"…\", and the existing test that firstLine(\"A fail; no attempt remains. Findings (report x):\\n1. y\") is \"A fail; no attempt remains.\" is unchanged and still passes."
      - "src/journey/derive.ts changes only the final return of firstLine: the first-line split, the \" Findings (\" cut and the default limit of 400 are unchanged, and deriveJourney, currentActivity, every caller of firstLine and every other function, export or import in the file are unchanged. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): firstLine (src/journey/derive.ts:598-603) cuts with head.slice(0, limit - 1); its callers pass limits of 200, 300 and 400 for Journey headlines and details. firstLine(\"r\".repeat(398) + \"🚦 tail\") ends in \"r\\ud83d…\" and encodeURIComponent of it throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same inputs; it gave the strings in the criteria): ; const points = Array.from(head); ; return points.length > limit ? `${points.slice(0, limit - 1).join(\"\")}…` : head;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/journey/derive.ts (an existing source file, no new source file) and tests/journey.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/journey/derive.ts", "tests/journey.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: timeline-columns-clip-keeps-surrogate-pairs
    title: Make the timeline's project, work-kind and actor columns clip by code points so an emoji is never split into a lone surrogate.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the timeline's project, work-kind and actor columns clip by code points so an emoji is never split into a lone surrogate.
    expected_artifact: Evidence satisfying Agent Ask timeline-columns-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "pad in src/timeline/render.ts cuts the timeline's project, work-kind and actor columns by UTF-16 units, so a cut inside an emoji leaves a lone surrogate in the line, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - "tests/pin-timeline-actor-label.test.ts imports renderEventLine from ../src/timeline/render.js beside its existing imports and gains a \"renderEventLine\" describe whose events are { time: \"2026-11-29T05:40:26.000Z\", attention: false, alsoSeenAs: [], subjects: { project }, workKind: \"build\", actor: { tool: \"claude\", name, confidence: \"high\", tier: null, role: null, account: null }, summary: \"Merged PR #1\" } as unknown as Parameters<typeof renderEventLine>[0]. It asserts: for project \"p\".repeat(20) + \"🚦 tail\" and name null the line toBe \"  11-29 05:40:26Z  \" + \"p\".repeat(20) + \"🚦…  build\" + \" \".repeat(8) + \"claude\" + \" \".repeat(22) + \"Merged PR #1\"; for project \"arcadia\" and name \"n\".repeat(17) + \"🚦 tail\" it toBe \"  11-29 05:40:26Z  arcadia\" + \" \".repeat(17) + \"build\" + \" \".repeat(8) + \"claude\\u00b7\" + \"n\".repeat(17) + \"🚦…  Merged PR #1\"; and encodeURIComponent of each line does not throw. On main both lines hold a lone \\ud83d before the ellipsis, so the test fails before the fix."
      - "The same describe pins the unchanged ASCII layout: for project \"arcadia-long-project-name-here\" and name \"gamma\" the line toBe \"  11-29 05:40:26Z  arcadia-long-project-…  build\" + \" \".repeat(8) + \"claude\\u00b7gamma\" + \" \".repeat(16) + \"Merged PR #1\", and every existing actorLabel and renderSources test in the file is unchanged and still passes."
      - "src/timeline/render.ts changes only pad: a text of more than width code points is cut to width - 1 code points plus \"…\", a text of width code points or fewer is returned as text.padEnd(width) exactly as today, and stamp, actorLabel, renderEventLine, renderSources, renderPointInTime and every other function, export or import are unchanged. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): pad (src/timeline/render.ts:11-13) cuts with text.slice(0, width - 1), and renderEventLine (line 22) pads the project to 22, the work kind to 11 and the actor label to 26, so a project \"p\".repeat(20) + \"🚦 tail\" renders \"pppppppppppppppppppp\\ud83d…\" and encodeURIComponent of the line throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same events; it gave the lines in the criteria): ; const points = Array.from(text); ; return points.length > width ? `${points.slice(0, width - 1).join(\"\")}…` : text.padEnd(width);"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/timeline/render.ts (an existing source file, no new source file) and tests/pin-timeline-actor-label.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/timeline/render.ts", "tests/pin-timeline-actor-label.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: digest-text-clip-keeps-surrogate-pairs
    title: Make the narrative digest clip goal titles, to-do items and interaction lines by code points so an emoji is never split into a lone surrogate, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the narrative digest clip goal titles, to-do items and interaction lines by code points so an emoji is never split into a lone surrogate, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask digest-text-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "clip in src/digests/report.ts cuts digest goal titles, to-do items and interaction lines by UTF-16 units, so a cut inside an emoji leaves a lone surrogate in the digest, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - "tests/digest-summary-clip.test.ts is a new test file that imports deterministicSummary from ../src/digests/report.js and the type DigestReport from ../src/digests/types.js, and builds report(title) = { totals: { completed: 1, merged: 0, goalsReached: 0, events: 1 }, goals: [{ title, done: 1, total: 4 }], needsYou: { items: [] } } as unknown as DigestReport. It asserts deterministicSummary(report(\"g\".repeat(68) + \"🚦 tail\")) toBe \"1 Action finished across 1 goal. Most progress: \" + \"g\".repeat(68) + \"🚦…, now 1 of 4 done.\" (U+1F6A6 then U+2026) and that encodeURIComponent of it does not throw (it throws URIError on a lone surrogate). On main the summary holds \"g\".repeat(68) + \"\\ud83d…\", so the test fails before the fix."
      - "The same file asserts deterministicSummary(report(\"g\".repeat(69) + \"🚦\")) toBe \"1 Action finished across 1 goal. Most progress: \" + \"g\".repeat(69) + \"🚦, now 1 of 4 done.\" (70 code points kept whole; main gives \"g\".repeat(69) + \"…\") and the unchanged ASCII cut: deterministicSummary(report(\"h\".repeat(80))) toBe \"1 Action finished across 1 goal. Most progress: \" + \"h\".repeat(69) + \"…, now 1 of 4 done.\""
      - "src/digests/report.ts changes only the private clip helper (it stays unexported): the whitespace flattening is unchanged, every caller and its maximum (60, 70, 110, 120, 40, 24) is unchanged, and deterministicSummary, renderDigestSections, buildDigestReport and every other function, export or import are unchanged. The new test file imports only vitest and existing src modules, and no tests/helpers/ or tests/fixtures/ file is edited. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): clip (src/digests/report.ts:602-605) cuts with flat.slice(0, max - 1) and serves the goal titles, the Needs-you items and actions and the operator-interaction lines of the digest, so deterministicSummary of a goal titled \"g\".repeat(68) + \"🚦 tail\" holds \"g\\ud83d…\" and encodeURIComponent of it throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. src/digests/operatorInteractions.ts has its own clip, which is a separate Action in this Plan and is not touched here. Fix direction (run against the same inputs; it gave the strings in the criteria): ; const points = Array.from(flat); ; return points.length > max ? `${points.slice(0, max - 1).join(\"\")}…` : flat;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/digests/report.ts (an existing source file, no new source file) and tests/digest-summary-clip.test.ts (a new test file); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/digests/report.ts", "tests/digest-summary-clip.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: digest-press-text-clip-keeps-surrogate-pairs
    title: Make the digest's card-press lines clip a refusal reason or amendment message by code points so an emoji is never split into a lone surrogate.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the digest's card-press lines clip a refusal reason or amendment message by code points so an emoji is never split into a lone surrogate.
    expected_artifact: Evidence satisfying Agent Ask digest-press-text-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-real-work-display-fixes-20261130
    why: "clip in src/digests/operatorInteractions.ts cuts a press's refusal reason and amendment message by UTF-16 units, so a cut inside an emoji leaves a lone surrogate in the digest, the defect Issue #3217 fixed for to-do lines."
    acceptance_criteria:
      - "tests/digest-report.test.ts gains a test in the existing \"operator interactions\" describe, using its pressFromReceipt import and its IN_WINDOW, that asserts pressFromReceipt({ schema: \"arcadia-start-run-receipt-v1\", mode: \"run\", outcome: \"refused\", reason: \"x\".repeat(78) + \"🚦 tail\", startedAt: IN_WINDOW, record: {} })?.unlocked toBe \"nothing: the press was refused (\" + \"x\".repeat(78) + \"🚦…)\" and pressFromReceipt({ schema: \"arcadia-plan-amendment-receipt-v1\", mode: \"run\", outcome: \"succeeded\", message: \"m\".repeat(98) + \"🚦 tail\", startedAt: IN_WINDOW, record: {} })?.unlocked toBe \"m\".repeat(98) + \"🚦…\" (U+1F6A6 then U+2026), and that encodeURIComponent of each does not throw. On main the first reads \"nothing: the press was refused (\" + \"x\".repeat(78) + \"\\ud83d…)\" and the second \"m\".repeat(98) + \"\\ud83d…\", so the test fails before the fix."
      - "The same test pins the unchanged ASCII results: a refused press with reason \"r\".repeat(90) gives unlocked \"nothing: the press was refused (\" + \"r\".repeat(79) + \"…)\" with necessity \"avoidable\", and an amendment with message \"Amended Plan x\" gives unlocked \"Amended Plan x\" with necessity \"required\"; every existing test in tests/digest-report.test.ts is unchanged and still passes."
      - "src/digests/operatorInteractions.ts changes only the private clip helper (it stays unexported): the whitespace flattening is unchanged, its callers and their maximums (80 and 100) are unchanged, and pressFromReceipt's filtering, necessity, ref and every other field, gatherOperatorInteractions, the waited-minute and stopped-minute arithmetic and every other function, export or import are unchanged. Background and fix direction (evidence run on main c1c6d3ea7, logic verified by running it on the same inputs): clip (src/digests/operatorInteractions.ts:258-261) cuts with flat.slice(0, max - 1), so a refused press whose reason is \"x\".repeat(78) + \"🚦 tail\" reads \"nothing: the press was refused (xxxx\\ud83d…)\" and encodeURIComponent of it throws URIError (confirmed on main c1c6d3ea7). This is the defect Issue #3217 fixed for the operator to-do lines in Milestone 9; no open Issue names this site. After the change the maximum counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. The digest's report.ts clip is a separate Action in this Plan and is not touched here. Fix direction (run against the same receipts; it gave the strings in the criteria): ; const points = Array.from(flat); ; return points.length > max ? `${points.slice(0, max - 1).join(\"\")}…` : flat;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/digests/operatorInteractions.ts (an existing source file, no new source file) and tests/digest-report.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/digests/operatorInteractions.ts", "tests/digest-report.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
questions: []
decisions: []
---

# Real-work display fixes 20261130

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-real-work-display-fixes-20261130; creation changed no pointer. Current activation is recorded in frontmatter.
