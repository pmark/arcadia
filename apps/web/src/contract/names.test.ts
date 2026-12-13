/**
 * Names, not ids (contract/names.ts): what Rowan writes never shows a raw
 * task_ or card_ id; a known one is its thread's name as a link.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, plainText } from "../components/Markdown.tsx";
import { coordinatorBrief } from "../../server/agentSdkRuntime.ts";
import { mdLink, nameIds, threadHref, type NameContext } from "./names.ts";

const ctx: NameContext = {
  slug: "ppn",
  tasks: [
    { id: "task_c4801fc88a", title: "Name the practice in the email" },
    { id: "task_0a1b2c3d4e", title: "Fix PPN-1 [login]" }
  ],
  cards: [{ id: "card_13a3dbd7a7", title: "Which wording for the reminder?" }],
  steps: [{ code: "PPN-1", title: "Sign in" }]
};

const EMAIL = "[Name the practice in the email](#/p/ppn/thread/task%3Atask_c4801fc88a)";
const CARD = "[Which wording for the reminder?](#/p/ppn/thread/card%3Acard_13a3dbd7a7)";

/** Replies the way a model writes them, with every shape of id seen in the room. */
const REPLIES = [
  "Started it with Ellis (task task_c4801fc88a). Done when the email names the practice.",
  "Ellis is on `task_c4801fc88a`; I raised card card_13a3dbd7a7 for the wording.",
  "Answered card_13a3dbd7a7. Next: task_0a1b2c3d4e, then PPN-1.",
  "task_ffffffffff isn't one I know, nor card_ffffffffff.",
  "TASK_C4801FC88A, again (task_c4801fc88a)."
];

describe("nameIds", () => {
  it("turns a known task or card id into its thread's name as a link, swallowing its kind word and backticks", () => {
    expect(nameIds(REPLIES[0], ctx)).toBe(`Started it with Ellis (${EMAIL}). Done when the email names the practice.`);
    expect(nameIds(REPLIES[1], ctx)).toBe(`Ellis is on ${EMAIL}; I raised ${CARD} for the wording.`);
  });

  it("says an id it doesn't know in plain words", () => {
    expect(nameIds(REPLIES[3], ctx)).toBe("a task isn't one I know, nor a card.");
  });

  it("links a known step code, but not one inside a title it already linked", () => {
    expect(nameIds(REPLIES[2], ctx)).toBe(`Answered ${CARD}. Next: [Fix PPN-1 (login)](#/p/ppn/thread/task%3Atask_0a1b2c3d4e), then [PPN-1](#/p/ppn/thread/step%3APPN-1).`);
    expect(nameIds("PPN-10 and XPPN-1 stay", ctx)).toBe("PPN-10 and XPPN-1 stay");
  });

  it("leaves an id inside an address alone, and is idempotent", () => {
    const url = "See https://example.com/runs/task_c4801fc88a and #/p/ppn/thread/task%3Atask_c4801fc88a.";
    expect(nameIds(url, ctx)).toBe(url);
    const once = nameIds(REPLIES.join("\n"), ctx);
    expect(nameIds(once, ctx)).toBe(once);
  });

  it("makes the in-app thread address the router opens", () => {
    expect(threadHref("ppn", { kind: "task", id: "task_c4801fc88a" })).toBe("#/p/ppn/thread/task%3Atask_c4801fc88a");
    expect(threadHref("ppn", { kind: "step", code: "ppn-1" })).toBe("#/p/ppn/thread/step%3APPN-1");
    expect(mdLink("A [b]", "#/x")).toBe("[A (b)](#/x)");
  });
});

describe("replies rendered from fixtures with ids show no task_ or card_ text", () => {
  it.each(REPLIES)("%s", (reply) => {
    const named = nameIds(reply, ctx);
    // What the operator reads and what is spoken: the words of the rendered reply.
    const html = renderToStaticMarkup(createElement(Markdown, { text: named, compact: true }));
    const shown = html.replace(/<[^>]+>/g, " ");
    expect(shown).not.toMatch(/task_|card_/i);
    expect(plainText(named)).not.toMatch(/task_|card_/i);
    // Each known one is a link to its thread.
    for (const href of html.matchAll(/href="([^"]+)"/g)) expect(href[1]).toMatch(/^#\/p\/ppn\/thread\/(task|card|step)%3A/);
  });
});

describe("the coordinator brief", () => {
  it("tells Rowan to name work, not ids", () => {
    expect(coordinatorBrief("PPN")).toContain("Name work, never ids");
    expect(coordinatorBrief("PPN", true)).toMatch(/never a task_, card_ or other record id/);
  });
});
