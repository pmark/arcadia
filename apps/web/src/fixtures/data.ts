/**
 * Fixture portfolio. Realistic shapes for the app to be built against before
 * the loop serves real ones. Names are pmark's real portfolio; every state,
 * date and task is invented and must never be shown as a live readout.
 */
import type {
  Brand,
  ConversationMessage,
  DecisionCard,
  DesignEntry,
  DocBody,
  DocEntry,
  LoopProject,
  LoopTask,
  Persona,
  PersonaId,
  TaskStatus
} from "../contract/operator.ts";
import { ROOM_THEMES } from "../design/rooms.ts";

export const FIXTURE_NOW = "2026-12-10T06:00:00Z";
const t = (hoursAgo: number) => new Date(Date.parse(FIXTURE_NOW) - hoursAgo * 3_600_000).toISOString();

export const PERSONAS: Persona[] = [
  { id: "rowan", name: "Rowan", role: "lead", title: "Coordinator", purpose: "Decides what matters next and who does it." },
  { id: "ellis", name: "Ellis", role: "implementer", title: "Engineer", purpose: "Designs and builds bounded changes." },
  { id: "mira", name: "Mira", role: "researcher", title: "Investigator", purpose: "Finds why something failed." },
  { id: "nadia", name: "Nadia", role: "plan-critic", title: "Critic", purpose: "Challenges a plan before work starts." },
  { id: "iris", name: "Iris", role: "planner", title: "Designer", purpose: "Shapes proposals into designs." },
  { id: "sage", name: "Sage", role: "code-reviewer", title: "Reviewer", purpose: "Finds defects in an exact candidate." },
  { id: "quinn", name: "Quinn", role: "qa", title: "Verifier", purpose: "Checks acceptance against real behaviour." },
  { id: "clara", name: "Clara", role: "implementer", title: "Writer", purpose: "Turns work into plain language." },
  { id: "vida", name: "Vida", role: "researcher", title: "Health Assessor", purpose: "Says what is healthy right now." }
];

const settings = (paused = false) => ({ maxConcurrent: 2, maxStartsPerDay: 12, maxAttempts: 3, paused });

let taskSeq = 0;
function task(planId: string, title: string, persona: PersonaId, status: TaskStatus, acceptance: string[], extra: Partial<LoopTask> = {}): LoopTask {
  taskSeq += 1;
  const id = `${planId}-t${taskSeq}`;
  const attempts =
    status === "ready"
      ? []
      : [
          {
            id: `${id}-a1`,
            persona,
            startedAt: t(6 - (taskSeq % 5)),
            endedAt: status === "running" ? null : t(5 - (taskSeq % 5)),
            outcome: status === "running" ? null : status === "failed" ? ("failed" as const) : ("done" as const),
            summary: status === "failed" ? "Tests failed twice on the same assertion." : status === "running" ? "In progress." : "Finished and verified.",
            links: [`https://github.com/pmark/example/pull/${3400 + taskSeq}`],
            sessionId: `00000000-0000-4000-8000-${String(taskSeq).padStart(12, "0")}`
          }
        ];
  return { id, planId, title, acceptance, persona, status, dependsOn: [], order: taskSeq, attempts, openCardId: null, ...extra };
}

export const BRANDS: Record<string, Brand> = {
  // The designed rooms (design/rooms.ts), under the fixture's own slugs.
  arcadia: ROOM_THEMES.arcadia,
  ppn: ROOM_THEMES.ppn,
  numbertrek: ROOM_THEMES["number-trek"],
  midi: ROOM_THEMES["midi-opener"],
  rebuster: { name: "Rebuster", accent: "#b8860b", tintAlpha: 0.05, mark: { kind: "emoji", value: "📺" } }
};

export const PORTFOLIO_BRAND: Brand = { name: "pmark's portfolio", accent: "#c43f16", mark: { kind: "emoji", value: "🪐" } };

function ppn(): LoopProject {
  taskSeq = 0;
  const tasks: LoopTask[] = [
    task("intake-v2", "Model the new intake form fields", "ellis", "done", ["Schema has every field in the spec", "Migration runs on a copy of prod data"], { mergedAt: t(1) }),
    task("intake-v2", "Build the client-facing intake page", "ellis", "running", ["Page loads under 1s on 4G", "Submits to the new schema", "Passes axe with no serious issues"]),
    task("intake-v2", "Send a confirmation email on submit", "ellis", "needs-you", ["Email sends within a minute", "Copy approved by the operator"], { openCardId: "card-ppn-email" }),
    task("intake-v2", "Verify intake end to end on staging", "quinn", "ready", ["A test client completes intake on staging", "Record appears in the practitioner view"]),
    task("billing-sync", "Investigate duplicate Stripe invoices", "mira", "failed", ["Root cause named with evidence", "A failing test reproduces it"]),
    task("billing-sync", "Fix invoice idempotency", "ellis", "ready", ["Same webhook twice creates one invoice", "Existing invoices untouched"]),
    task("scheduling", "Show practitioner availability by week", "ellis", "done", ["Week view renders availability", "Timezone shown on every slot"]),
    task("scheduling", "Let clients book from the week view", "ellis", "done", ["Booking creates an appointment", "Double booking is refused"]),
    task("scheduling", "Write the booking help article", "clara", "done", ["Article published in the help centre"], { mergedAt: t(3) }),
    task("board", "PPN-3: Finish the favicons PR", "sage", "needs-you", ["The PR is review-clean and ready to merge"], { id: "board-ppn-3", openCardId: "card-ppn-icons" }),
    task("talk", "Use the practice's name in the confirmation email", "ellis", "running", ["The email shows the practice's own name, not ours", "A test sends one and checks the name"], {
      id: "talk-email",
      ask: "New clients say the confirmation email shows our company name instead of their therapist's practice. Can you fix it?",
      progress: { done: 2, total: 4, now: "Running the tests" },
      lastOutput: "The template now reads the practice name from settings; running the email tests."
    }),
    // A worker that went quiet a day and a half ago, which no loop tick stopped: the Work list calls it stuck.
    task("talk", "Add the practice's logo to the intake email", "ellis", "running", ["The logo shows at the top of the email"], { id: "talk-logo", activeAt: t(36) }),
    // Finished, with its pull request still waiting to merge.
    task("talk", "Fix the typo on the booking page", "ellis", "done", ["The booking page says 'appointment'"], { id: "talk-typo", pendingMerges: ["https://github.com/pmark/example/pull/3399"] })
  ];
  Object.assign(tasks.find((x) => x.id === "talk-email")!.attempts[0], { startedAt: t(0.4), links: [] });
  Object.assign(tasks.find((x) => x.id === "talk-logo")!.attempts[0], { startedAt: t(38), links: [] });
  tasks[3].dependsOn = [tasks[1].id, tasks[2].id];
  tasks[5].dependsOn = [tasks[4].id];
  // A draft plan with steps, so the Plans view's Start has something to begin.
  const pdf = task("notes-export", "Render a session note as a PDF", "ellis", "ready", ["A note renders to a one-page PDF", "The practice's name and logo are on it"]);
  const share = task("notes-export", "Add Export PDF to the note screen", "ellis", "ready", ["A practitioner exports a note in two taps", "Passes axe with no serious issues"]);
  share.dependsOn = [pdf.id];
  tasks.push(pdf, share);
  // Two started plans waiting their turn: the queue Autopilot takes in order.
  tasks.push(
    task("sms-reminders", "Send a reminder text a day before", "ellis", "ready", ["A client gets one text 24 hours before", "Opting out stops every text"]),
    task("invoice-pdf", "Attach the invoice PDF to the receipt email", "ellis", "ready", ["Every receipt email carries its invoice"])
  );
  return {
    slug: "ppn",
    title: "Private Practice Now",
    repoPath: "~/Dev/ppn",
    memoryIndex: "docs/INDEX.md",
    settings: settings(),
    modules: [
      { id: "intake", title: "Client intake", doc: "docs/modules/intake.md" },
      { id: "billing", title: "Billing", doc: "docs/modules/billing.md" },
      { id: "scheduling", title: "Scheduling", doc: "docs/modules/scheduling.md" },
      { id: "notes", title: "Session notes" },
      { id: "marketing", title: "Marketing site" }
    ],
    proposals: [
      { id: "p-intake-v2", moduleId: "intake", title: "Intake v2: shorter form, saved progress", body: "Clients abandon the long form. Split it in three steps and save progress.", status: "promoted", planId: "intake-v2" },
      { id: "p-ai-notes", moduleId: "notes", title: "Draft session notes from a voice memo", body: "Practitioner records a memo after a session; a local model drafts SOAP notes for review. Must stay on device for privacy.", status: "exploring", planId: null },
      { id: "p-sms", moduleId: "scheduling", title: "SMS reminders a day before", body: "Reduce no-shows with a reminder text.", status: "exploring", planId: null },
      { id: "p-seo", moduleId: "marketing", title: "Rewrite landing page for SEO", body: "Target 'private practice software for therapists'.", status: "dropped", planId: null }
    ],
    plans: [
      { id: "intake-v2", moduleId: "intake", title: "Ship intake v2", outcome: "New clients finish intake in one sitting, and practitioners see it at once.", status: "approved", proposalId: "p-intake-v2", priority: 1, approvedAt: t(48) },
      { id: "billing-sync", moduleId: "billing", title: "Stop duplicate invoices", outcome: "Each payment produces exactly one invoice.", status: "approved", proposalId: null, priority: 2, approvedAt: t(30) },
      {
        id: "scheduling", moduleId: "scheduling", title: "Self-serve booking", outcome: "Clients book their own appointments.", status: "done", proposalId: null, priority: 3, approvedAt: t(200),
        acceptance: ["A client can book a free slot without calling"],
        closeout: {
          closedAt: t(150),
          headline: "3 of 3 steps done; 1 concern; 1 skill learned; 1 idea saved for later.",
          checks: [{ criterion: "A client can book a free slot without calling", met: "yes", evidence: "Booked a slot on staging as a test client" }],
          steps: [
            { taskId: "s1", title: "Show practitioner availability by week", status: "done", checks: [{ criterion: "Week view renders availability", met: "yes", evidence: "pnpm test: 14 passed" }, { criterion: "Timezone shown on every slot", met: "partly", evidence: "missing on the mobile list view" }], concerns: [], deviations: [], links: [] },
            { taskId: "s2", title: "Let clients book from the week view", status: "done", checks: [{ criterion: "Booking creates an appointment", met: "yes", evidence: "e2e booking test" }, { criterion: "Double booking is refused", met: "yes", evidence: "race test" }], concerns: [], deviations: ["Held a slot for 5 minutes during checkout, not in the plan"], links: [] },
            { taskId: "s3", title: "Write the booking help article", status: "done", checks: [{ criterion: "Article published in the help centre", met: "yes", evidence: "help.example.com/booking" }], concerns: [], deviations: [], links: [] }
          ],
          concerns: ['Show practitioner availability by week: "Timezone shown on every slot" partly met'],
          decisions: ["Slots are stored in UTC and shown in the client's time zone"],
          deferred: ["SMS reminders a day before"],
          skills: [{ name: "booking-slots", action: "created", summary: "Store slots in UTC; hold a slot during checkout" }],
          proposalIds: ["p-sms"]
        }
      },
      { id: "board", moduleId: null, title: "Focus Board", outcome: "Agent steps launched from the Focus Board.", status: "paused", proposalId: null, priority: 0, approvedAt: null, source: { kind: "board" } },
      { id: "talk", moduleId: null, title: "From the conversation", outcome: "Work the operator asked for in Private Practice Now's conversation.", status: "paused", proposalId: null, priority: 0, approvedAt: null, source: { kind: "conversation" } },
      { id: "sms-reminders", moduleId: "scheduling", title: "SMS reminders", outcome: "Fewer no-shows.", status: "approved", proposalId: null, priority: 3, approvedAt: t(10) },
      { id: "invoice-pdf", moduleId: "billing", title: "Invoice PDF on receipts", outcome: "Clients have their invoice without asking.", status: "approved", proposalId: null, priority: 5, approvedAt: t(8) },
      { id: "notes-export", moduleId: "notes", title: "Export notes as PDF", outcome: "A practitioner can hand a client their notes as a PDF.", acceptance: ["A practitioner exports any note as a PDF from their phone", "The PDF carries the practice's name, never ours"], status: "draft", proposalId: null, priority: 4, approvedAt: null }
    ],
    tasks
  };
}

function arcadia(): LoopProject {
  taskSeq = 100;
  return {
    slug: "arcadia",
    title: "Arcadia",
    repoPath: "~/Dev/MR/Arcadia/arcadia",
    memoryIndex: "docs/INDEX.md",
    settings: settings(),
    modules: [
      { id: "loop", title: "Production loop", doc: "docs/loop.md" },
      { id: "web", title: "Operator app", doc: "DESIGN.md" },
      { id: "relay", title: "Relay conversation" }
    ],
    proposals: [
      { id: "p-loop", moduleId: "loop", title: "Simplified production loop", body: "One queue per project, cards for anything that needs the operator.", status: "promoted", planId: "loop-v1" },
      { id: "p-xr", moduleId: "web", title: "Spatial portfolio view for XR", body: "Projects as rooms; cards brought to hand.", status: "exploring", planId: null }
    ],
    plans: [
      { id: "loop-v1", moduleId: "loop", title: "Loop v1", outcome: "Tasks run unattended within caps, and anything stuck becomes a card.", status: "approved", proposalId: "p-loop", priority: 1, approvedAt: t(3) },
      { id: "web-v1", moduleId: "web", title: "Operator app v1", outcome: "The operator runs every project from one app.", status: "approved", proposalId: null, priority: 2, approvedAt: t(1) }
    ],
    tasks: [
      task("loop-v1", "Loop types and JSON store", "ellis", "done", ["Types exported", "Store round-trips"]),
      task("loop-v1", "Tick: start ready tasks within caps", "ellis", "running", ["Never exceeds maxConcurrent", "Respects paused"]),
      task("loop-v1", "Critique the cap model", "nadia", "done", ["Named the two riskiest assumptions"]),
      task("web-v1", "Typed seam and fixtures", "ellis", "running", ["UI builds against fixtures only"]),
      task("web-v1", "Decide the default landing view", "rowan", "needs-you", ["Operator picks one"], { openCardId: "card-arcadia-landing" })
    ]
  };
}

function numbertrek(): LoopProject {
  taskSeq = 200;
  return {
    slug: "numbertrek",
    title: "NumberTrek",
    repoPath: "~/Dev/numbertrek",
    memoryIndex: "docs/INDEX.md",
    settings: {
      ...settings(),
      links: [
        { kind: "live", name: "NumberTrek site", url: "https://numbertrek.com/" },
        { kind: "preview", name: "TestFlight build", url: "https://testflight.apple.com/join/EXAMPLE1" },
        { kind: "dev", name: "Vite dev server", url: "http://localhost:5173/" }
      ]
    },
    found: [{ kind: "tool", name: "GitHub repository", url: "https://github.com/example/numbertrek", found: true }],
    modules: [
      { id: "game", title: "Game" },
      { id: "store", title: "App Store" }
    ],
    proposals: [{ id: "p-daily", moduleId: "game", title: "Daily puzzle streaks", body: "A streak counter and a daily seed.", status: "exploring", planId: null }],
    plans: [{ id: "levels-40", moduleId: "game", title: "Levels 31 to 40", outcome: "Ten new levels ship in the next build.", status: "approved", proposalId: null, priority: 1, approvedAt: t(72) }],
    tasks: [
      task("levels-40", "Design levels 31 to 35", "iris", "done", ["Each level solvable", "Difficulty rises"]),
      task("levels-40", "Design levels 36 to 40", "iris", "done", ["Each level solvable"]),
      task("levels-40", "Build and verify the new levels", "quinn", "done", ["All ten pass the solver"])
    ]
  };
}

function midi(): LoopProject {
  taskSeq = 300;
  return {
    slug: "midi",
    title: "MIDI Opener",
    repoPath: "~/Dev/midi-opener",
    memoryIndex: "docs/INDEX.md",
    settings: settings(),
    modules: [
      { id: "app", title: "iOS app" },
      { id: "aso", title: "App Store page" }
    ],
    proposals: [{ id: "p-aso", moduleId: "aso", title: "New screenshots and keywords", body: "Lead with the file-preview use case.", status: "promoted", planId: "aso-refresh" }],
    plans: [{ id: "aso-refresh", moduleId: "aso", title: "App Store refresh", outcome: "Store page converts more visitors to installs.", status: "approved", proposalId: "p-aso", priority: 1, approvedAt: t(20) }],
    tasks: [
      task("aso-refresh", "Research competitor keywords", "vida", "done", ["Ten candidate keywords with volume"]),
      task("aso-refresh", "Write new store copy", "clara", "done", ["Copy under the character limits"], { openCardId: null }),
      task("aso-refresh", "Upload screenshots to App Store Connect", "ellis", "failed", ["Screenshots live on the store page"])
    ]
  };
}

function rebuster(): LoopProject {
  taskSeq = 400;
  return {
    slug: "rebuster",
    title: "Rebuster",
    repoPath: "~/Dev/rebuster",
    memoryIndex: "docs/INDEX.md",
    settings: settings(true),
    modules: [{ id: "admin", title: "Channel admin" }],
    proposals: [],
    plans: [{ id: "uploads", moduleId: "admin", title: "Batch upload scheduler", outcome: "Videos publish on schedule without the operator.", status: "paused", proposalId: null, priority: 1, approvedAt: t(400) }],
    tasks: [task("uploads", "Schedule uploads from a sheet", "ellis", "ready", ["Uploads publish at the listed time"])]
  };
}

export function fixtureProjects(): LoopProject[] {
  return [ppn(), arcadia(), numbertrek(), midi(), rebuster()];
}

export function fixtureCards(): DecisionCard[] {
  return [
    {
      id: "card-ppn-icons",
      project: "ppn",
      taskId: "board-ppn-3",
      kind: "needs-you",
      questionKey: "ppn.site-icons.look",
      title: "Do the new site icons look right?",
      body:
        "PPN-3: Finish the favicons PR (Focus Board): Reviewed the PR at its current head: it merges cleanly with no blocking findings. All checks passed, the icon tests passed and the export wrote a valid favicon.ico, apple-touch-icon.png and favicon.svg for each site. It is still a draft, so marking it ready falls to you. How the icons look in a real browser tab and on a phone home screen was not checked.",
      links: ["https://github.com/example/fixture/pull/7"],
      artifacts: [
        {
          kind: "icons",
          caption: "The three new marks, at real size.",
          items: [
            { label: "Harbor", file: "harbor.svg", alt: "Harbor: an orange sun over a pale blue wave on a navy rounded square." },
            { label: "Meadow", file: "meadow.svg", alt: "Meadow: a dark green sprout with two leaves on a cream rounded square." },
            { label: "Lantern", file: "lantern.svg", alt: "Lantern: a yellow lantern with cream cap and base on a dark brown rounded square." }
          ]
        },
        { kind: "link", url: "https://github.com/example/fixture/pull/7", title: "The pull request", caption: "Files, checks and the review." }
      ],
      options: [
        { id: "merge", label: "They look right: mark it ready and merge", consequence: "Every site gets its icon on its next release; nothing deploys until then." },
        { id: "revise", label: "Redraw some first", consequence: "It stays a draft; a worker redraws the ones you name, which restarts review." },
        { id: "hold", label: "Hold it", consequence: "The sites keep showing the old icon, or none." }
      ],
      recommended: "merge",
      createdAt: t(1),
      batchId: "batch-morning",
      answer: null
    },
    {
      id: "card-ppn-email",
      project: "ppn",
      taskId: "intake-v2-t3",
      kind: "needs-you",
      questionKey: "ppn.intake.confirmation-copy",
      title: "Which confirmation email should new clients get?",
      body: "Ellis drafted two versions. The short one is friendlier; the detailed one cuts support questions.",
      links: ["https://example.invalid/ppn/drafts"],
      options: [
        { id: "short", label: "Short and warm", consequence: "Sends the three-line version. Fewer words, more replies to support." },
        { id: "detailed", label: "Detailed", consequence: "Sends the version with what happens next and a calendar link." },
        { id: "none", label: "No email yet", consequence: "Skips the task; intake ships without a confirmation." }
      ],
      recommended: "detailed",
      createdAt: t(2),
      batchId: "batch-morning",
      answer: null
    },
    {
      // A worker's permission ask, as the loop raises it (src/loop/tick.ts serviceAsks), with its everyday words (src/loop/plain.ts).
      id: "card-ppn-permit",
      project: "ppn",
      taskId: "intake-v2-t3",
      kind: "needs-you",
      questionKey: "permit:w-ppn-1:ask_1",
      title: "Ellis wants to run a shell command (cd, pnpm)",
      body: 'While working on "Intake form v2", Ellis asked to run a shell command (cd, pnpm). It isn\'t on the worker\'s allow list, so it is waiting for you.\n\n```\ncd apps/web && pnpm test && pnpm build\n```',
      links: [],
      options: [
        { id: "allow", label: "Allow once", consequence: "The worker may run a shell command (cd, pnpm) this once, then carries on." },
        { id: "always", label: "Allow for this run", consequence: "The worker may run this exact command again without asking until it finishes." },
        { id: "deny", label: "Don't allow", consequence: "The worker is told no and finishes without it, or asks you on a card." }
      ],
      recommended: null,
      plain: {
        sentence: "The builder wants to test and build its work on Private Practice Now.",
        happens: "It runs its checks in its own copy",
        undo: "Nothing changes",
        cost: "Free",
        seenBy: "Nobody",
        tier: "routine",
        safe: { label: "Allow once", optionId: "allow" },
        request: "cd apps/web && pnpm test && pnpm build"
      },
      createdAt: t(0.5),
      batchId: null,
      answer: null
    },
    {
      id: "card-arcadia-landing",
      project: "arcadia",
      taskId: "web-v1-t105",
      kind: "needs-you",
      questionKey: "arcadia.web.landing",
      title: "Where should the app open?",
      body: "The portfolio shows every project at a glance; the last conversation gets you straight back to work.",
      links: [],
      options: [
        { id: "portfolio", label: "All projects", consequence: "Opens on all your projects, with the ones that need you first." },
        { id: "last", label: "Last conversation", consequence: "Opens where you left off. All your projects are one tap away." }
      ],
      recommended: "portfolio",
      createdAt: t(1),
      batchId: "batch-morning",
      answer: null
    },
    {
      id: "card-midi-failed",
      project: "midi",
      taskId: "aso-refresh-t303",
      kind: "failed",
      questionKey: "midi.aso.upload",
      title: "Screenshot upload failed twice",
      body: "App Store Connect refused the 6.9-inch set. Mira thinks the size is off by a few pixels.",
      links: ["https://example.invalid/midi/log"],
      options: [
        { id: "retry", label: "Let Mira fix and retry", consequence: "One more attempt after resizing; stops if it fails again." },
        { id: "skip", label: "I'll upload by hand", consequence: "Marks the task skipped; nothing else changes." }
      ],
      recommended: "retry",
      createdAt: t(4),
      batchId: null,
      answer: null
    },
    {
      id: "card-numbertrek-done",
      project: "numbertrek",
      taskId: null,
      kind: "done",
      questionKey: "numbertrek.levels-40.done",
      title: "Levels 31 to 40 are ready",
      body: "All ten pass the solver. Ready to go into the next TestFlight build.",
      links: ["https://example.invalid/numbertrek/notes"],
      options: [],
      recommended: null,
      createdAt: t(9),
      batchId: null,
      answer: null
    },
    {
      id: "card-ppn-old",
      project: "ppn",
      taskId: null,
      kind: "needs-you",
      questionKey: "ppn.scheduling.timezone",
      title: "Show times in the client's timezone or the practice's?",
      body: "",
      links: [],
      options: [
        { id: "client", label: "Client's", consequence: "Each client sees their own local time." },
        { id: "practice", label: "Practice's", consequence: "Everyone sees the practice's time." }
      ],
      recommended: "client",
      createdAt: t(220),
      batchId: null,
      answer: { optionId: "client", note: null, answeredAt: t(219), by: "operator" }
    },
    {
      id: "card-ppn-closed",
      project: "ppn",
      taskId: "intake-v2-t2",
      kind: "needs-you",
      questionKey: "ppn.intake.copy",
      title: "Keep the old intake wording?",
      body: "",
      links: [],
      options: [
        { id: "keep", label: "Keep it", consequence: "The form reads as it does today." },
        { id: "new", label: "Use the new wording", consequence: "The form uses the shorter questions." }
      ],
      recommended: "new",
      createdAt: t(30),
      batchId: null,
      answer: { optionId: null, note: "The worker that asked has ended, so nobody can act on an answer.", answeredAt: t(29), by: "arcadia" }
    }
  ];
}

export function fixtureConversation(slug: string): ConversationMessage[] {
  const m = (id: string, hoursAgo: number, from: ConversationMessage["from"], parts: ConversationMessage["parts"]): ConversationMessage => ({
    id,
    project: slug,
    at: t(hoursAgo),
    from,
    parts
  });
  const rowan = { kind: "persona" as const, persona: "rowan" as const };
  if (slug === "ppn") {
    return [
      m("ppn-1", 50, { kind: "operator" }, [{ kind: "text", text: "Clients keep dropping off halfway through intake. Can we make it shorter and save their progress?" }]),
      m("ppn-2", 49.8, rowan, [
        { kind: "text", text: "Captured as a proposal. Iris will shape it; I'll bring you a plan." },
        { kind: "ref", ref: { kind: "proposal", id: "p-intake-v2" } }
      ]),
      m("ppn-3", 48, rowan, [{ kind: "text", text: "Plan ready: four tasks, Ellis builds and Quinn verifies." }, { kind: "ref", ref: { kind: "plan", id: "intake-v2" } }]),
      m("ppn-4", 48, { kind: "operator" }, [{ kind: "text", text: "Approved. Go." }]),
      m("ppn-5a", 14, { kind: "operator" }, [
        { kind: "about", about: { kind: "step", code: "PPN-2", at: 1 } },
        { kind: "text", text: "I'm on the outbox worker but there's no Logs tab, only Metrics and Settings. What now?" }
      ]),
      m("ppn-5b", 13.9, rowan, [
        { kind: "text", text: "Logs are switched off for that worker, so last night's run left nothing to read. Turn on **Logs** under its Settings, and I'll move the check to tomorrow morning, after tonight's run. Then deploy the worker again:\n\n```\nwrangler deploy --env production\n```" },
        { kind: "learned", marks: [{ id: "L1", change: "noted", text: "Logs are off for the outbox worker; turn them on under its Settings before checking a night run.", scope: "project:ppn" }] }
      ]),
      m("ppn-5", 6, { kind: "persona", persona: "mira" }, [
        { kind: "text", text: "The duplicate invoices come from Stripe retrying the webhook. I couldn't reproduce it in a test yet." },
        { kind: "ref", ref: { kind: "task", id: "billing-sync-t5" } },
        {
          kind: "outputs",
          items: [
            { id: "out_fx_pr", kind: "pr", title: "PR 12", by: "mira", at: new Date(Date.now() - 6 * 3600_000).toISOString(), task: "billing-sync-t5", url: "https://github.com/acme/ppn/pull/12" },
            { id: "out_fx_log", kind: "picture", title: "webhook retries", by: "mira", at: new Date(Date.now() - 6 * 3600_000).toISOString(), task: "billing-sync-t5", asset: "qa/webhook-retries.png" },
            { id: "out_fx_report", kind: "report", title: "duplicate invoices", by: "mira", at: new Date(Date.now() - 6 * 3600_000).toISOString(), task: "billing-sync-t5", asset: "reports/duplicate-invoices.md" },
            { id: "out_fx_rec", kind: "recording", title: "retry replay", by: "mira", at: new Date(Date.now() - 6 * 3600_000).toISOString(), task: "billing-sync-t5", asset: "qa/retry-replay.mp4" }
          ]
        }
      ]),
      m("ppn-6", 2, rowan, [{ kind: "text", text: "One question before Ellis can finish intake." }, { kind: "card", cardId: "card-ppn-email" }]),
      m("ppn-7", 0.42, { kind: "operator" }, [{ kind: "text", text: "New clients say the confirmation email shows our company name instead of their therapist's practice. Can you fix it?" }]),
      m("ppn-8", 0.41, { kind: "system" }, [
        { kind: "text", text: "Started “Use the practice's name in the confirmation email” with Ellis (Rowan, on your words: “Can you fix it?”)" },
        { kind: "ref", ref: { kind: "task", id: "talk-email" } }
      ]),
      m("ppn-9", 0.4, rowan, [
        { kind: "text", text: "On it. Ellis is fixing it now. It's done when the email shows the practice's own name and a test proves it." },
        {
          kind: "learned",
          marks: [
            { id: "L4", change: "proposed", text: "Say up front what you can't do before suggesting a workaround.", scope: "everywhere" },
            { id: "L2", change: "applied", text: "Keep replies short; lead with the answer.", scope: "everywhere" },
            { id: "L5", change: "applied", text: "Run the unit tests, not the whole suite, before opening a PR.", scope: "project:ppn" }
          ]
        }
      ])
    ];
  }
  if (slug === "arcadia") {
    return [
      m("arc-1", 3, { kind: "operator" }, [{ kind: "text", text: "Let's build as much of the app as possible in anticipation of the new loop." }]),
      m("arc-2", 2.9, rowan, [
        {
          kind: "text",
          text: "Two lanes, and neither needs you yet.\n\n1. **The loop.** Ellis builds it behind `ARCADIA_LOOP`, off by default.\n2. **The app.** It's built against a typed seam with fixtures, so it runs before the loop does.\n   - The seam lives in `src/contract/operator.ts`.\n   - Every colour comes from *DESIGN.md* tokens.\n\nThe plan and the design rules are below."
        },
        { kind: "ref", ref: { kind: "plan", id: "web-v1" } },
        { kind: "ref", ref: { kind: "doc", path: "DESIGN.md" } }
      ]),
      m("arc-3", 1, rowan, [{ kind: "card", cardId: "card-arcadia-landing" }])
    ];
  }
  return [m(`${slug}-1`, 9, rowan, [{ kind: "text", text: "All quiet here. I'll write when something needs you." }])];
}

export function fixtureDocs(slug: string): DocEntry[] {
  const base: DocEntry[] = [
    { path: "docs/INDEX.md", title: "Index", description: "Start here: what each note is for.", section: "Start", updatedAt: t(5) },
    { path: "docs/decisions.md", title: "Decisions", description: "Choices the operator made, newest first.", section: "Start", updatedAt: t(2) }
  ];
  if (slug === "ppn") {
    return [
      ...base,
      { path: "docs/modules/intake.md", title: "Client intake", description: "How intake works and what it stores.", section: "Modules", updatedAt: t(30) },
      { path: "docs/modules/billing.md", title: "Billing", description: "Stripe setup, invoices and refunds.", section: "Modules", updatedAt: t(6) },
      { path: "docs/modules/scheduling.md", title: "Scheduling", description: "Availability, bookings and timezones.", section: "Modules", updatedAt: t(200) },
      { path: "docs/privacy.md", title: "Privacy rules", description: "What client data may leave the device.", section: "Rules", updatedAt: t(500) }
    ];
  }
  return base;
}

/** Designs in docs/design/ (server/designs.ts reads the real ones). Pictures are left out: fixtures have no asset store. */
export function fixtureDesigns(slug: string): DesignEntry[] {
  if (slug === "arcadia")
    return [
      { slug: "zen-mode", path: "docs/design/zen-mode/design.md", title: "Calm mode", state: "choosing", summary: "A calm layer of the app that even a nontechnical operator can use: plain words, a safe pick on every ask.", image: null, planId: null, updatedAt: t(2) },
      { slug: "learning", path: "docs/design/learning/design.md", title: "How Arcadia learns", state: "built", summary: "One store for what Arcadia learns, per project and portfolio, with marks you can undo.", image: null, planId: null, updatedAt: t(30) }
    ];
  if (slug === "ppn")
    return [{ slug: "booking-page", path: "docs/design/booking-page/README.md", title: "New booking page", state: "exploring", summary: "Clients pick a time in two taps, on the practice's own page.", image: null, planId: null, updatedAt: t(5) }];
  return [];
}

export function fixtureDoc(slug: string, path: string): DocBody | null {
  const design = fixtureDesigns(slug).find((d) => d.path === path);
  if (design) return { path, title: design.title, markdown: `# ${design.title}\n\n${design.summary}\n\nThis is fixture text. The host serves the real design from the project's repository.\n` };
  const entry = fixtureDocs(slug).find((d) => d.path === path);
  if (!entry) return null;
  return {
    path,
    title: entry.title,
    markdown: `# ${entry.title}\n\n${entry.description}\n\nThis is fixture text. The host will serve the real file from the project's repository.\n`
  };
}

/** Ellis's own to-do list on the running confirmation-email task (matches its `progress`). */
export const FIXTURE_CHECKLIST: { text: string; state: "done" | "doing" | "todo" }[] = [
  { text: "Find where the confirmation email gets its sender name", state: "done" },
  { text: "Use the practice's name, falling back to ours", state: "done" },
  { text: "Running the tests", state: "doing" },
  { text: "Open the pull request", state: "todo" }
];
