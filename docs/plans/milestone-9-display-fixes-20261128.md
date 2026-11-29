---
arcadia: v1
type: plan
slug: milestone-9-display-fixes-20261128
project: arcadia
status: active
milestone: Milestone 9 display fixes 20261128
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-11-29
actions:
  - id: orientation-packet-due-today-wording
    title: Make the orientation packet say "due today" instead of "due 0d ago" or "due in 0d" for entries due within half a day, and keep every wording of one day or more unchanged.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the orientation packet say "due today" instead of "due 0d ago" or "due in 0d" for entries due within half a day, and keep every wording of one day or more unchanged.
    expected_artifact: Evidence satisfying Agent Ask orientation-packet-due-today-wording
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g13-plan-m9-display-fixes-20261128
    why: "Issue #3215: daysUntilDue returns fractional days but today is tested only as exactly 0, so entries due within half a day print due 0d ago or due in 0d."
    acceptance_criteria:
      - "tests/orientation-composer.test.ts gains a test in the existing \"orientation packet composition\" describe, using the file's own entry() helper and its now (2026-07-21T12:00:00Z), that asserts composePacket([...], now).body for time_bound, high-priority entries: title \"Pay rent\" due 7 hours before now contains the line \"- Pay rent (due today)\" and does not contain \"0d ago\"; title \"Send form\" due 6 hours after now contains the line \"- Send form — due today\" (em dash U+2014) and does not contain \"due in 0d\". On main these two read \"- Pay rent (due 0d ago)\" and \"- Send form — due in 0d\", so the test fails before the fix."
      - "The same file pins the unchanged wording of one day or more, asserting these exact lines for time_bound, high-priority entries: due 2 days after now \"- Renew passport — due in 2d\"; due 2 days before now \"- File taxes (due 2d ago)\"; due 36 hours before now \"- Book (due 1d ago)\"; due 25 hours after now \"- Book soon — due in 1d\"."
      - "src/orientation/composer.ts changes only formatUrgentLine and formatApproachingLine: an entry whose Math.round(remaining) days is 0 reads \"due today\" in both lines, the effort suffix still follows unchanged, and no other function, export or import in the file changes. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3215. daysUntilDue (src/orientation/staleness.ts:37) returns fractional days, but formatUrgentLine and formatApproachingLine (src/orientation/composer.ts:160-172) test \"today\" only as remaining === 0, so an entry due 7 hours ago prints \"(due 0d ago)\" and one due in 6 hours prints \"— due in 0d\" (both confirmed by running composePacket on main d8205f348). Boundary rule, read from the code: the two lines already print Math.round(remaining) days, so the wrong text is exactly the set where Math.round(remaining) === 0, that is remaining in [-0.5, 0.5); naming that set \"today\" changes no output of one day or more (an entry due in 23 hours or 25 hours still reads \"due in 1d\"; a stricter Math.abs(remaining) < 1 rule would have changed those). Fix direction (the sketched logic was run against the same inputs and gave the strings in the criteria): ; formatUrgentLine, inside `if (remaining !== undefined && remaining <= 0)`: ; const daysAgo = Math.abs(Math.round(remaining)); ; return `${entry.title} (due ${daysAgo === 0 ? \"today\" : `${daysAgo}d ago`})${effortSuffix(entry)}`; ; formatApproachingLine, replacing the final return: ; return `${entry.title} — due ${days === 0 ? \"today\" : `in ${days}d`}${effortSuffix(entry)}`;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/orientation/composer.ts (an existing source file, no new source file) and tests/orientation-composer.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/orientation/composer.ts", "tests/orientation-composer.test.ts", "https://github.com/pmark/arcadia/issues/3215"]
  - id: todo-clip-keeps-surrogate-pairs
    title: Make the operator to-do packet lines clip text by code points so an emoji is never split into a lone surrogate before the ellipsis.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the operator to-do packet lines clip text by code points so an emoji is never split into a lone surrogate before the ellipsis.
    expected_artifact: Evidence satisfying Agent Ask todo-clip-keeps-surrogate-pairs
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g13-plan-m9-display-fixes-20261128
    why: "Issue #3217: slicing by UTF-16 units can cut an emoji in half and leave a lone surrogate before the ellipsis in operator to-do lines."
    acceptance_criteria:
      - "tests/orientation-operator-todo.test.ts gains a test that asserts operatorTodoUnavailableLine(\"x\".repeat(118) + \"🚦 tail\") toBe \"to-do unavailable: \" + \"x\".repeat(118) + \"🚦…\" (U+1F6A6 then U+2026) and that encodeURIComponent of that line does not throw (it throws URIError on a lone surrogate). On main the line ends in a lone \\ud83d before the ellipsis, so the test fails before the fix."
      - "The same file asserts, using its existing todo() and item() helpers, that formatOperatorTodoLines(todo([item(1, { title: \"x\".repeat(78) + \"🚦 tail\" })]))[1] toBe \"x\".repeat(78) + \"🚦… → arcadia decision approve 1\", and that for item(1, { answer: \"y\".repeat(118) + \"🚦 tail\" }) the text after \" → \" in line [1] toBe \"y\".repeat(118) + \"🚦…\"."
      - "The meaning of the maximum is stated and kept: it counts code points, an ASCII reason of 300 characters still gives \"to-do unavailable: \" + \"x\".repeat(119) + \"…\" (a new assertion), and every existing test in tests/orientation-operator-todo.test.ts (including the 120-character answer clip and the under-160 title clip) is unchanged and still passes. src/orientation/operatorTodoLines.ts changes only clip and operatorTodoUnavailableLine. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3217. clip (src/orientation/operatorTodoLines.ts:20-23) and operatorTodoUnavailableLine (lines 10-12) cut with slice(0, max - 1) on UTF-16 code units, so a cut inside an emoji leaves a lone high surrogate before the \"…\" (confirmed: operatorTodoUnavailableLine(\"x\".repeat(118) + \"🚦 tail\") ends in \"xxxx\\ud83d…\" on main). After the change \"max\" counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same inputs; the 118-x case gave \"to-do unavailable: \" + 118 x + \"🚦…\"): ; clip, replacing its return: ; const points = Array.from(flat); ; return points.length > max ? `${points.slice(0, max - 1).join(\"\")}…` : flat; ; operatorTodoUnavailableLine, replacing the inline clip so the reason uses the same helper: ; return `to-do unavailable: ${clip(flat, MAX_REASON_CHARS)}`;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/orientation/operatorTodoLines.ts (an existing source file, no new source file) and tests/orientation-operator-todo.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/orientation/operatorTodoLines.ts", "tests/orientation-operator-todo.test.ts", "https://github.com/pmark/arcadia/issues/3217"]
  - id: digest-window-label-local-dates
    title: Make the digest window label use the same local calendar dates that the window edges represent, so it is no longer a day off outside UTC.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the digest window label use the same local calendar dates that the window edges represent, so it is no longer a day off outside UTC.
    expected_artifact: Evidence satisfying Agent Ask digest-window-label-local-dates
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g13-plan-m9-display-fixes-20261128
    why: "Issue #3216: describeWindow formats UTC dates although the window edges are local midnight, so digest labels are a day off outside UTC."
    acceptance_criteria:
      - tests/narrative-digest-schedule.test.ts gains a test that runs completedWindow and describeWindow in a child process per zone, with cwd set to the repository root (path.resolve(import.meta.dirname, "..")) and env TZ set, using execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script]) where script is `const m = await import("./src/digests/schedule.ts"); const now = new Date(2026, 10, 28, 12, 0, 0, 0); console.log(JSON.stringify(["day", "week", "month"].map((p) => m.describeWindow(m.completedWindow(p, now)))));`. It asserts the parsed output toEqual ["2026-11-27", "2026-11-16 to 2026-11-22", "2026-10-01 to 2026-10-31"] for TZ America/Los_Angeles, and the same array for TZ Australia/Sydney. On main these zones give "2026-11-16 to 2026-11-23" with "2026-10-01 to 2026-11-01" (Los Angeles) and "2026-11-26" with "2026-11-15 to 2026-11-22" and "2026-09-30 to 2026-10-31" (Sydney), so the test fails before the fix even on a UTC CI runner (no workflow, vitest.config.ts or package.json script sets TZ; the CI jobs run on ubuntu-24.04).
      - "The same file also gains an in-process test that needs no zone switch: describeWindow of hand-built windows whose start and end come from the file's own localMidnight() helper returns \"2026-11-27\" for { period: \"day\", start: localMidnight(2026, 10, 27), end: localMidnight(2026, 10, 28) }, \"2026-11-16 to 2026-11-22\" for the week localMidnight(2026, 10, 16) to localMidnight(2026, 10, 23), and \"2026-10-01 to 2026-10-31\" for the month localMidnight(2026, 9, 1) to localMidnight(2026, 10, 1). This test fails before the fix on any machine whose zone is not UTC and passes in UTC both before and after; the child-process test above is the one that proves the defect on CI."
      - "src/digests/schedule.ts changes only describeWindow and adds one import of the existing localDateStamp from ../utils/time.js; completedWindow, dueDigestWindows and every other export keep their behaviour, and the skipped label test stays skipped. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3216. completedWindow (src/digests/schedule.ts:25-29) builds its edges at local midnight, but describeWindow (lines 44-50) reads them back as UTC dates (start.slice(0, 10) and toISOString of end minus 1 ms), so the label is a day off west or east of UTC. Confirmed by running both functions in child processes with local now 2026-11-28 12:00: TZ=UTC gives [\"2026-11-27\", \"2026-11-16 to 2026-11-22\", \"2026-10-01 to 2026-10-31\"] (day, week, month); America/Los_Angeles gives [\"2026-11-27\", \"2026-11-16 to 2026-11-23\", \"2026-10-01 to 2026-11-01\"]; Australia/Sydney gives [\"2026-11-26\", \"2026-11-15 to 2026-11-22\", \"2026-09-30 to 2026-10-31\"]. The existing label test in this file is it.skip (commit f37dee4f8, \"skip some flaky narrative digest schedule tests\"); leave it skipped and unchanged. Fix direction (the fixed logic was run in all three zones and gave the UTC row in each): ; import { localDateStamp } from \"../utils/time.js\";   // existing helper, src/utils/time.ts:13-16, unchanged ; describeWindow, replacing its first two lines: ; const start = localDateStamp(new Date(window.start)); ; const endInclusive = localDateStamp(new Date(new Date(window.end).getTime() - 1));"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/digests/schedule.ts (an existing source file, no new source file) and tests/narrative-digest-schedule.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/digests/schedule.ts", "tests/narrative-digest-schedule.test.ts", "https://github.com/pmark/arcadia/issues/3216"]
  - id: activity-urgency-reason-wording
    title: Make the activity report urgency reasons say "due today" for items due within half a day and use the singular "1 day", with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Make the activity report urgency reasons say "due today" for items due within half a day and use the singular "1 day", with a new test file.
    expected_artifact: Evidence satisfying Agent Ask activity-urgency-reason-wording
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g13-plan-m9-display-fixes-20261128
    why: "Issue #3218: urgencyReason tests today only as exactly 0 days and always says days, so it prints 0 days overdue, due in 0 days and 1 days."
    acceptance_criteria:
      - "tests/activity-urgency-wording.test.ts is a new test file that reaches urgencyReason through the exported buildActivityReport, with no change to src exports: it makes a temporary workspace (mkdtempSync under tmpdir(), initWorkspace from ../src/workspace/initWorkspace.js, removed in a finally or afterEach), and inside withDatabase from ../src/db/connection.js creates time_bound entries with createOrientationEntry from ../src/orientation/repository.js (source \"cli\", the stated priority, dueAt = now plus the stated hours, where now = new Date()), then calls buildActivityReport(db, { kind: \"daily\", startLocalDate: d, endLocalDate: d, now }) with d = now.toISOString().slice(0, 10). It maps the titles of report.urgent and report.becomingUrgent to their why and asserts: \"Overdue 7h\" (high, -7 h) is \"due today\"; \"Due in 6h\" (high, +6 h) is \"due today\"; \"Overdue 30h\" (high, -30 h) is \"1 day overdue\"; \"Due in 30h\" (normal, +30 h) is \"due in 1 day\". On main these read \"0 days overdue\", \"due in 0 days\", \"1 days overdue\" and \"due in 1 days\", so the test fails before the fix."
      - The same file asserts the unchanged plural wording for the entries "Overdue 3d" (high, -72 h) "3 days overdue", "Overdue 2d" (high, -48 h) "2 days overdue", "Due in 2d" (high, +48 h) "due in 2 days" and "Due in 3d" (high, +72 h) "due in 3 days", created in the same workspace, and asserts no why in the report matches /0 days|1 days/.
      - "src/activity/report.ts changes only the two return statements of urgencyReason named in the Fix direction (and the two small constants they use); urgencyReason stays unexported, and collectUrgency, the scoring and every other function in the file are unchanged. The new test file imports only vitest, node built-ins and existing src modules, and no tests/helpers/ or tests/fixtures/ file is edited. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3218. urgencyReason (src/activity/report.ts:315-324) tests \"today\" only as remaining === 0 although daysUntilDue returns fractional days, and its templates always say \"days\". Confirmed by running buildActivityReport against a temporary workspace on main: due 7 hours ago reads \"0 days overdue\", due in 6 hours \"due in 0 days\", due 30 hours ago \"1 days overdue\", due in 30 hours \"due in 1 days\"; two and three days read \"2 days overdue\", \"due in 2 days\", \"3 days overdue\", \"due in 3 days\". Same boundary rule as the packet wording: Math.round(remaining) === 0 reads \"due today\". Fix direction (run against the same entries and gave the strings in the criteria): ; in the `remaining <= 0` branch: ; const daysOver = Math.abs(Math.round(remaining)); ; return daysOver === 0 ? \"due today\" : `${daysOver} ${daysOver === 1 ? \"day\" : \"days\"} overdue`; ; in the approaching branch: ; const daysLeft = Math.round(remaining ?? 0); ; return daysLeft === 0 ? \"due today\" : `due in ${daysLeft} ${daysLeft === 1 ? \"day\" : \"days\"}`;"
      - "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/activity/report.ts (an existing source file, no new source file) and tests/activity-urgency-wording.test.ts, a new test file; no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation."
    depends_on: []
    decisions: []
    references: ["src/activity/report.ts", "tests/activity-urgency-wording.test.ts", "https://github.com/pmark/arcadia/issues/3218"]
questions: []
decisions: []
current_action: orientation-packet-due-today-wording
recommended_model: heavy
recommended_reasoning_effort: high
---

# Milestone 9 display fixes 20261128

Created as an inactive draft from accepted Agent Ask rowan-g13-plan-m9-display-fixes-20261128; creation changed no pointer. Current activation is recorded in frontmatter.
