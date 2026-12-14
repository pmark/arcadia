/**
 * A sample of Rowan replies for replySamples.test.ts. `keeps` must break no
 * reply rule; each `breaks` reply must break exactly the rules it lists, so
 * the check is shown to catch each one. Add a reply here when a real one
 * slips past, or when the rules change.
 */
import type { ReplyRule } from "./replyCheck.ts";

export interface ReplySample {
  name: string;
  text: string;
  awayMinutes?: number;
}

export const KEEPS: ReplySample[] = [
  {
    name: "outcome first, operator present",
    text: "The confirmation email fix is merged. New sign-ups now get the email within a minute; I checked three test accounts.",
    awayMinutes: 2
  },
  {
    name: "the ask first",
    text: "I need one choice from you: ship the billing page with monthly prices only, or wait a day for yearly ones too? Monthly only means it goes out today.",
    awayMinutes: 5
  },
  {
    name: "short after a long time away",
    text: "Two things finished and one needs you. The [billing page](#/p/ppn/thread/task:billing) shipped and the email fix merged. The pricing card is waiting for your yes on the monthly price.",
    awayMinutes: 240
  },
  {
    name: "answers a question",
    text: "No, the import didn't drop any clients. All 412 came across, and the three with missing phone numbers are listed on the import task.",
    awayMinutes: 0
  },
  {
    name: "first message ever counts as away and stays short",
    text: "Your Project is set up and its docs are indexed. Tell me the first thing you want built.",
    awayMinutes: Infinity
  },
  {
    name: "a long answer is fine while the operator is here",
    text: Array.from({ length: 9 }, (_, i) => `Point ${i + 1} of the plan covers one part of the launch in plain words.`).join(" "),
    awayMinutes: 10
  }
];

export const BREAKS: (ReplySample & { rules: ReplyRule[] })[] = [
  {
    name: "greeting first",
    text: "Hi! The confirmation email fix is merged.",
    rules: ["opens-with-outcome"]
  },
  {
    name: "restates the operator's message",
    text: "You asked about billing. It shipped this morning.",
    rules: ["opens-with-outcome"]
  },
  {
    name: "lead-in before the answer",
    text: "Sure, let me explain. The import kept every client.",
    rules: ["opens-with-outcome"]
  },
  {
    name: "narrates progress",
    text: "The billing worker is still working on the tests.",
    rules: ["no-progress-narration"]
  },
  {
    name: "status update message",
    text: "Status update: step 2 of 5 is done on the email fix.",
    rules: ["no-progress-narration"]
  },
  {
    name: "80 words after 45 minutes away",
    text: `The billing page shipped. ${Array.from({ length: 19 }, () => "Here is one more detail.").join(" ")} Done.`,
    awayMinutes: 45,
    rules: ["short-when-away"]
  },
  {
    name: "shows a record id",
    text: "The email fix is merged; task_abbeaf7a20 is done.",
    rules: ["names-not-ids"]
  },
  {
    name: "breaks several at once",
    text: `Hello! Quick update: the worker is still running. ${Array.from({ length: 20 }, () => "It has more to do.").join(" ")}`,
    awayMinutes: 30,
    rules: ["opens-with-outcome", "no-progress-narration", "short-when-away"]
  }
];
