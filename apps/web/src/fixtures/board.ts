/**
 * An invented Focus Board for the fixture source, in the shape of the
 * operator's real one: a few projects, each with agent steps and steps only
 * the operator can do. Every fact here is made up.
 */
import type { Board, BoardStep } from "../contract/operator.ts";

type Seed = Omit<BoardStep, "task">;

const STEPS: Seed[] = [
  {
    code: "PPN-1",
    project: "ppn",
    group: "Announce the website",
    kind: "agent",
    title: "Bring the announcement draft up to today's offer",
    detail: "Update the launch announcement draft to the current offer and link to Get Started. Opens a PR for you to read.",
    acceptance: ["The draft names the current offer and price", "It links to Get Started", "A PR is open for review"],
    persona: "clara"
  },
  {
    code: "PPN-2",
    project: "ppn",
    group: "Announce the website",
    kind: "you",
    title: "Check the nightly cleanup job ran",
    detail: "A two-minute look at one log line, so the launch checklist can be ticked.",
    minutes: 2,
    instructions: [
      { text: "Open the hosting dashboard and sign in.", link: "https://example.com/dashboard" },
      { text: "Go to Workers, then the outbox worker, then Logs." },
      { text: "Look for the line that starts with this, from last night:", command: "retention: deleted" },
      { text: "Tell the coordinator yes or no. It records the answer in the launch checklist." }
    ]
  },
  {
    code: "PPN-3",
    project: "ppn",
    group: "Announce the website",
    kind: "agent",
    title: "Finish the favicons PR",
    detail: "It merges cleanly and is still a draft. The agent reviews it, marks it ready and hands you a one-tap merge.",
    taskId: "board-ppn-3"
  },
  {
    code: "PPN-4",
    project: "ppn",
    group: "Announce the website",
    kind: "you",
    title: "Read the announcement and choose where it goes",
    detail: "Email list, LinkedIn, groups: your call.",
    minutes: 10,
    instructions: [
      { text: "Open the announcement PR from PPN-1 and read the draft." },
      { text: "Pick the channels it goes to." },
      { text: "Reply in the project room with the channels and the word approved." }
    ]
  },
  {
    code: "PPN-5",
    project: "ppn",
    group: "Announce the website",
    kind: "you",
    title: "Ask Sam two things",
    detail: "Sam's answers finish the contact page.",
    minutes: 2,
    instructions: [
      {
        text: "Send Sam both questions.",
        message: {
          to: "Sam",
          body: "Hi Sam, two quick questions so I can finish your contact page:\n\n1. Should we show your opening hours?\n2. Is the page OK to publish as it is now?\n\nA short yes or no to each is plenty. Thank you!"
        }
      },
      { text: "Tell the coordinator what Sam said." }
    ]
  },
  {
    code: "MO-1",
    project: "midi",
    group: "Ship it",
    kind: "agent-mac",
    title: "Clean build, archive and validate",
    detail: "Builds and archives on the Mac and runs the release script's prepare step. Reports pass or fail.",
    allowTools: ["Bash(xcodebuild:*)"]
  },
  {
    code: "MO-2",
    project: "midi",
    group: "Ship it",
    kind: "you",
    title: "Ten-minute test on your phone",
    detail: "Play, switch, export, buy and restore once.",
    minutes: 10,
    instructions: [
      { text: "Install the TestFlight build on your phone." },
      { text: "Open a file with a sustain pedal on its own track and play it." },
      { text: "Switch the soundbank mid-song." },
      { text: "Export an MP3." },
      { text: "Buy and restore one upgrade with a sandbox account." }
    ]
  },
  {
    code: "NT-1",
    project: "numbertrek",
    group: "Sandbox payments",
    kind: "you",
    title: "Make the payments sandbox API key",
    detail: "Ten minutes in the payments dashboard. Keep both values in your password manager.",
    minutes: 10,
    instructions: [
      { text: "Open the sandbox dashboard.", link: "https://example.com/sandbox" },
      { text: "Developer tools, then Authentication, then API keys. Create one with read access to Transactions and Customers." },
      { text: "Developer tools, then Notifications. Copy the destination's secret key." },
      { text: "Save both in your password manager." }
    ]
  },
  {
    code: "NT-2",
    project: "numbertrek",
    group: "Sandbox payments",
    kind: "agent",
    title: "Add Terms and Refund pages",
    detail: "Adds both pages, links them in the footer and on the unlock page, and opens a PR.",
    doneAt: null,
    prs: ["https://github.com/example/numbertrek-site/pull/21"],
    live: {
      readAt: "2026-12-11T05:00:00Z",
      prs: [
        { url: "https://github.com/example/numbertrek-site/pull/21", repo: "example/numbertrek-site", number: 21, title: "Add Terms and Refund pages", state: "draft", checks: "pending", mergeable: "clean", mergedAt: null }
      ]
    }
  },
  {
    code: "AR-1",
    project: "arcadia",
    group: "Next",
    kind: "agent",
    title: "Get the open PRs ready to merge",
    detail: "Checks each one is green and review-clean, fixes what isn't, and gives you one merge list.",
    prs: ["https://github.com/example/arcadia/pull/12", "https://github.com/example/arcadia/pull/13"],
    live: {
      readAt: "2026-12-11T05:00:00Z",
      prs: [
        { url: "https://github.com/example/arcadia/pull/12", repo: "example/arcadia", number: 12, title: "Add the park switch", state: "open", checks: "failing", mergeable: "conflicts", mergedAt: null },
        { url: "https://github.com/example/arcadia/pull/13", repo: "example/arcadia", number: 13, title: "Write the loop verbs doc", state: "merged", checks: "none", mergeable: "unknown", mergedAt: "2026-12-11T03:10:00Z" }
      ]
    }
  },
  {
    code: "AR-2",
    project: "arcadia",
    group: "Next",
    kind: "agent",
    title: "Finish the voice preview PR (#14)",
    detail: "Reviews it, fixes what's left and hands you the merge.",
    prs: ["https://github.com/example/arcadia/pull/14"],
    doneAt: "2026-12-11T04:40:00Z",
    doneBy: "merged",
    live: {
      readAt: "2026-12-11T05:00:00Z",
      prs: [{ url: "https://github.com/example/arcadia/pull/14", repo: "example/arcadia", number: 14, title: "Voice preview", state: "merged", checks: "none", mergeable: "unknown", mergedAt: "2026-12-11T04:40:00Z" }]
    }
  },
  // On the back burner (docs/design/back-burner/README.md): one of each way back but "room".
  {
    code: "AR-3",
    project: "arcadia",
    group: "Later",
    kind: "agent",
    title: "Theme picker",
    detail: "Lets the operator pick a project's daylight from the closed set of skies.",
    parked: { at: "2026-12-12T18:00:00Z", by: "operator", wake: { kind: "date", on: "2099-01-05T08:00:00Z" }, why: "After the beta." },
    parkedTimes: 1
  },
  {
    code: "AR-4",
    project: "arcadia",
    group: "Later",
    kind: "agent",
    title: "Two-screen layout",
    detail: "A phone and a laptop as one workspace.",
    parked: { at: "2026-11-01T18:00:00Z", by: "operator", wake: { kind: "someday" }, why: "Wait until voice is solid." },
    parkedTimes: 2
  },
  {
    code: "NT-3",
    project: "numbertrek",
    group: "Native apps",
    kind: "agent-mac",
    title: "Wrap the web app for the App Store",
    detail: "Capacitor shell, icons and a TestFlight build.",
    parked: { at: "2026-12-13T18:00:00Z", by: "operator", wake: { kind: "after", step: "NT-2" }, why: "After the web takes money." },
    parkedTimes: 1
  }
];

export function fixtureBoard(): { title: string; asOf: string; refreshedAt: string | null; refreshError: string | null; projects: Board["projects"]; steps: Seed[] } {
  return {
    title: "Focus Board",
    asOf: "2026-12-10T21:30:00Z",
    refreshedAt: "2026-12-11T05:00:00Z",
    refreshError: null,
    projects: [
      { slug: "ppn", title: "Private Practice Now", goal: "Announce the website and take the first paid client.", stand: ["The marketing site is live.", "The announcement draft is out of date."], registered: true },
      { slug: "midi", title: "MIDI Opener", goal: "Ship the next version to the App Store.", stand: ["The code is merged; the build and upload are left."], registered: true },
      { slug: "numbertrek", title: "NumberTrek", goal: "Take payments on the web.", stand: ["Checkout is built; the sandbox needs keys."], registered: true },
      { slug: "arcadia", title: "Arcadia", goal: "Make the Focus Board the app's launchpad.", stand: ["The loop and the app are merged and switched off by default."], registered: true }
    ],
    steps: STEPS.map((step) => structuredClone(step))
  };
}
