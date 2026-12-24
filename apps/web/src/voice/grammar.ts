/**
 * The spoken command grammar (docs/design/UX-VISION.md §5): a small set of
 * phrases over the operator's existing verbs. Pure and synchronous, so it can
 * be tested without a browser, and the same parser serves the mic and the
 * typed command line.
 *
 * Parsing grants nothing. Anything that seals a record (answering a Card,
 * adding a task, sending words to the coordinator) is only *proposed* here;
 * the voice controller reads it back and waits for "yes".
 */

import { coordinatorAddresses } from "../contract/personaNames.ts";

export type Target = { kind: "portfolio" } | { kind: "new-project" } | { kind: "project"; slug: string } | { kind: "tab"; tab: "map" | "docs" | "crew" | "talk" } | { kind: "remote" };

export type OptionRef = { index: number } | { label: string } | { recommended: true };

export type Command =
  | { kind: "summary" }
  | { kind: "brief" }
  | { kind: "project-summary"; slug: string | null }
  | { kind: "read-card" }
  | { kind: "next-card" }
  | { kind: "previous-card" }
  | { kind: "choose"; option: OptionRef }
  | { kind: "seen" }
  | { kind: "confirm" }
  | { kind: "cancel" }
  | { kind: "undo" }
  | { kind: "stop" }
  | { kind: "repeat" }
  | { kind: "help" }
  | { kind: "pause"; slug: string | null }
  | { kind: "resume"; slug: string | null }
  /** A one-line task for a project: the named one (slug), else the one open on screen. */
  | { kind: "add-task"; text: string; slug: string | null }
  /** Start a plan by (part of) its title, in the named project (slug) or the open one; no name means the only one that can start. */
  | { kind: "start-plan"; name: string | null; slug: string | null }
  | { kind: "tell"; text: string }
  /** "Start something: …" (Zen design §5.3): ask the planner for a draft plan; read back, then sent on "yes". */
  | { kind: "plan"; text: string }
  | { kind: "go"; target: Target }
  /** "Show it on the big screen", "bring it to my phone", "show it here" (client/handoff.ts): move the current view between paired screens. */
  | { kind: "move-view"; to: "stage" | "phone" | "here" | "other" }
  /** Open or fold the floating companion (components/Companion.tsx). */
  | { kind: "companion"; open: boolean }
  /** "Ask about this": the open step or task's, onto its room composer's chip; else the composer on screen or the companion. */
  | { kind: "ask-about" }
  /** Threads (views/ThreadView.tsx): open one by name, read it, hear what came earlier, reply in it, go back to the room. */
  | { kind: "open-thread"; name: string }
  | { kind: "read-thread" }
  | { kind: "earlier" }
  | { kind: "reply"; text: string }
  | { kind: "back-to-room" }
  /** The message just filed from the room (client/route.ts): move it (to a thread by name), start a new thread for it, or hear where it went. Undo is "undo". */
  | { kind: "move-message"; to: string | null }
  | { kind: "new-thread" }
  | { kind: "where-message" }
  | { kind: "unknown"; text: string };

export interface ProjectName {
  slug: string;
  title: string;
}

/** Lower case, no punctuation (apostrophes dropped), single spaces, no "please". */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\bplease\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * "Tell Relay …", "ask Rowan …", "message the coordinator …": the
 * coordinator by its shown name (Settings › Agent names), its shipped name
 * or its role, so a rename never breaks the old words.
 */
export function addressesCoordinator(t: string): boolean {
  const names = coordinatorAddresses().map((n) => normalize(n).replace(/ /g, "\\s+")).filter(Boolean);
  return new RegExp(`^(?:tell|ask|message|say to)\\s+(?:${names.join("|")})(?:\\s|$)`).test(t);
}

// Recognisers hear "option to", "option for" and "won"; accept them.
const NUMBER_WORDS: Record<string, number> = {
  one: 1, won: 1, first: 1, "1": 1, "1st": 1,
  two: 2, to: 2, too: 2, second: 2, "2": 2, "2nd": 2,
  three: 3, third: 3, "3": 3, "3rd": 3,
  four: 4, for: 4, fourth: 4, "4": 4, "4th": 4,
  five: 5, fifth: 5, "5": 5, six: 6, sixth: 6, "6": 6
};

export function numberWord(word: string): number | null {
  return NUMBER_WORDS[word] ?? null;
}

// Options by letter ("answer A"): A is the first. Recognisers hear "bee", "see" and "sea".
const LETTER_WORDS: Record<string, number> = { a: 1, b: 2, bee: 2, be: 2, c: 3, see: 3, sea: 3, d: 4, dee: 4, e: 5, f: 6 };

/** An option said as a number or a letter: "two", "2nd", "B". */
export function optionWord(word: string): number | null {
  return numberWord(word) ?? LETTER_WORDS[word] ?? null;
}

/**
 * Finds the project a phrase names: its slug, its title, a prefix of its
 * title, or its initials ("ppn" for Private Practice Now). Null when none, or
 * when two match equally (the caller asks which).
 */
export function matchProject(phrase: string, projects: ProjectName[], exact = false): string | null {
  const p = normalize(phrase).replace(/^the /, "").replace(/ (project|room)$/, "");
  if (!p) return null;
  const scored = projects.map((proj) => {
    const title = normalize(proj.title);
    const slug = normalize(proj.slug.replace(/[-_]/g, " "));
    const initials = title.split(" ").map((w) => w[0]).join("");
    const squashed = title.replace(/ /g, "");
    let score = 0;
    if (p === title || p === slug || p === proj.slug.toLowerCase() || p === squashed || p.replace(/ /g, "") === squashed) score = 4;
    else if (p === initials || p.replace(/ /g, "") === initials) score = 3;
    else if (title.startsWith(p + " ") || slug.startsWith(p)) score = 2;
    else {
      const words = new Set(title.split(" "));
      const hits = p.split(" ").filter((w) => w.length > 2 && words.has(w)).length;
      if (hits > 0 && hits >= Math.ceil(p.split(" ").length / 2)) score = 1;
    }
    return { slug: proj.slug, score };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  // Exact: the whole name, slug or initials, so a task's own words are never taken for a project.
  if (best === 0 || (exact && best < 3)) return null;
  const top = scored.filter((s) => s.score === best);
  return top.length === 1 ? top[0].slug : null;
}

const SUMMARY = /^(hows it going|how is it going|tell me|whats new|what is new|anything new|what needs me|what needs my attention|whats up|status|catch me up|summary|how are things|hows everything|how is everything|whats happening|what is happening)$/;
const BRIEF = /^(brief me|morning brief|(?:read|read me|play)(?: the| my)?(?: morning)? brief|todays brief|whats today|what happened overnight)$/;
const READ = /^(read( me)?( the| this| that)? (card|question)|read it|whats the question|what is the question|read)$/;
const CONFIRM = /^(yes|yeah|yep|yup|confirm|confirmed|do it|go ahead|ok|okay|sure|send it|answer it|start it|add it)$/;
const CANCEL = /^(cancel|no|nope|never mind|nevermind|forget it|dont)$/;
const STOP = /^(stop|quiet|be quiet|shush|hush|silence|stop talking|enough)$/;
const NAV = /^(?:go to|go|open|show|show me|switch to|take me to|jump to|bring up)\s+(.+)$/;

export function parse(utterance: string, projects: ProjectName[]): Command {
  const raw = utterance.trim();
  const t = normalize(raw);
  if (!t) return { kind: "unknown", text: raw };

  if (STOP.test(t)) return { kind: "stop" };
  if (CANCEL.test(t)) return { kind: "cancel" };
  if (CONFIRM.test(t)) return { kind: "confirm" };
  if (/^undo( that)?$/.test(t)) return { kind: "undo" };
  if (/^(help|what can i say|commands|what can you do)$/.test(t)) return { kind: "help" };
  if (/^(repeat|repeat that|say that again|again|what did you say)$/.test(t)) return { kind: "repeat" };
  if (SUMMARY.test(t)) return { kind: "summary" };
  if (BRIEF.test(t)) return { kind: "brief" };
  if (/^(?:read|read me|read out)(?: the| this)? thread$/.test(t)) return { kind: "read-thread" };
  if (/^(?:earlier|before that|go back further|(?:show |read )?(?:the )?earlier(?: ones| messages)?|older(?: messages)?)$/.test(t)) return { kind: "earlier" };
  if (/^(?:(?:go )?back to(?: the)? room|close(?: the)? thread|leave(?: the)? thread)$/.test(t)) return { kind: "back-to-room" };
  if (/^where (?:did|has) (?:that|it|my message|this) (?:go|gone|end up)$|^where(?:s| is) (?:that|it|my message)(?: gone)?$/.test(t)) return { kind: "where-message" };
  // Before "move it to <thread>": "move it to the big screen" moves the view, not a message.
  const moved = moveView(t);
  if (moved) return moved;
  const move = /^move(?: (?:it|that|this|my message))?(?: (?:to|into)(?: the)?(?: thread)? (.+))?$/.exec(t);
  if (move) return { kind: "move-message", to: move[1]?.trim() || null };
  if (/^(?:new|new thread|(?:put|move) (?:it|that) in a new thread|start a new thread(?: for (?:it|that))?)$/.test(t)) return { kind: "new-thread" };
  const thread = /^(?:open|go to|show(?: me)?|switch to)(?: the)? thread(?: about| called| named| on)?\s+(.+)$/.exec(t);
  if (thread) return { kind: "open-thread", name: thread[1] };
  if (/^(?:reply|answer back|respond)\b/.test(t)) {
    // Keep the operator's own casing for the words sent.
    const words = /^\s*(?:reply|answer back|respond)(?:\s+(?:with|saying|that))?[\s,:]+(.+)$/i.exec(raw)?.[1]?.trim();
    if (words) return { kind: "reply", text: words };
  }
  if (READ.test(t)) return { kind: "read-card" };
  if (/^(next|next card|next one|skip)$/.test(t)) return { kind: "next-card" };
  if (/^(previous|previous card|last card|prev)$/.test(t)) return { kind: "previous-card" };
  if (/^(seen|mark (it )?seen|got it|dismiss|clear it)$/.test(t)) return { kind: "seen" };

  // "how is PPN", "status of PPN", "how's this project"
  const how = /^(?:how is|hows|how are things (?:in|with|on)|status (?:of|for)|whats happening (?:in|with|on)|tell me about)\s+(.+)$/.exec(t);
  if (how) {
    const here = /^(this|this project|here|it)$/.test(how[1]);
    const slug = here ? null : matchProject(how[1], projects);
    if (here || slug) return { kind: "project-summary", slug };
  }

  // "option two", "choose option 2", "pick the second", "approve ship it", "the recommended one"
  if (/^(?:choose |pick |take |go with |answer )?(?:the )?recommend(?:ed|ation)(?: one| option)?$/.test(t)) return { kind: "choose", option: { recommended: true } };
  const opt = /^(?:(?:choose|pick|select|take|answer|go with)\s+)?(?:option|number|choice)\s+(\S+)$/.exec(t) ?? /^(?:choose|pick|select|take|answer|go with)\s+(?:the\s+)?(\S+)(?: one| option)?$/.exec(t);
  if (opt) {
    const n = optionWord(opt[1]);
    if (n) return { kind: "choose", option: { index: n } };
  }
  const labelled = /^(?:choose|pick|select|go with|approve|answer)\s+(.+)$/.exec(t);
  if (labelled) return { kind: "choose", option: { label: labelled[1] } };

  const pause = /^(pause|resume|unpause|continue)(?:\s+(.+))?$/.exec(t);
  if (pause) {
    const rest = pause[2]?.trim();
    const here = !rest || /^(this|this project|it|here|work|everything here)$/.test(rest);
    const slug = here ? null : matchProject(rest, projects);
    if (here || slug) return { kind: pause[1] === "pause" ? "pause" : "resume", slug };
  }

  const task = /^(?:add|new|create)(?: a)?(?: new)? task(?: to do)?\s*(?:called|named|to|:)?\s+(.+)$/.exec(t);
  if (task) {
    // Keep the operator's own casing for the stored words.
    const words = (/task\s*(?:called|named|to|:)?\s+(.+)$/i.exec(raw)?.[1] ?? task[1]).trim();
    // "add a task to PPN: PDF export", "add a task in Private Practice Now send receipts": the project, then the task.
    const named = /^(?:add|new|create)(?: a)?(?: new)? task (?:to|in|for|on)(?: the)? (.+)$/.exec(t);
    if (named) {
      const rest = named[1].split(" ");
      const rawRest = /task\s+(?:to|in|for|on)\s+(?:the\s+)?(.+)$/i.exec(raw)?.[1] ?? named[1];
      // Words that are only punctuation ("PPN : PDF") aren't words, so the two lists line up.
      const rawWords = rawRest.split(/\s+/).filter((w) => normalize(w));
      // Longest leading phrase that is exactly a project's name; the rest are the task's words.
      for (let n = Math.min(rest.length - 1, 6); n >= 1; n -= 1) {
        const slug = matchProject(rest.slice(0, n).join(" "), projects, true);
        if (!slug) continue;
        const text = rawWords.slice(n).join(" ").replace(/^[\s:,.\-–—]+/, "").trim();
        if (text) return { kind: "add-task", text, slug };
      }
    }
    return { kind: "add-task", text: words, slug: null };
  }

  // "start something: let players save their progress", "plan: …", "make a plan to …"
  if (/^(?:start something|plan|plan this|make a plan(?: to| for)?)\b/.test(t)) {
    const words = /^\s*(?:start something|plan this|plan|make a plan(?: to| for)?)[\s,:]+(.+)$/i.exec(raw)?.[1]?.trim();
    if (words) return { kind: "plan", text: words };
  }

  // "start the billing plan", "start plan export notes", "start the plan", "start the billing plan in PPN"
  const start = /^(?:start|begin|launch|kick off)(?: the| this| a)? plan(?: called| named)?(?: (.+))?$/.exec(t) ?? /^(?:start|begin|launch|kick off)(?: the)? (.+?) plan(?: (?:in|for|on) .+)?$/.exec(t);
  if (start) {
    let name = start[1]?.trim() || null;
    let slug: string | null = null;
    // A trailing "in <project>" names the project, when it is exactly one's name.
    const where = /^(.*) (?:in|for|on) (.+)$/.exec(t);
    if (where) {
      slug = matchProject(where[2], projects, true);
      // The project phrase is normalized words only, so it can sit in a pattern as is.
      if (slug && name) name = name.replace(new RegExp(`(?:^| )(?:in|for|on) ${where[2]}$`), "").trim() || null;
    }
    return { kind: "start-plan", name, slug };
  }

  if (/^(?:new|start|make|create|add)(?: a)?(?: new)? project$/.test(t)) return { kind: "go", target: { kind: "new-project" } };

  if (/^(?:ask|question) (?:about )?(?:this|that|this step|this task|this card)$/.test(t)) return { kind: "ask-about" };
  if (/^(?:close|hide|fold|dismiss) (?:the )?(?:messages|companion)$/.test(t)) return { kind: "companion", open: false };
  if (/^(?:(?:open|show|show me|bring up) )?(?:the )?(?:messages|companion|my messages)$/.test(t)) return { kind: "companion", open: true };

  if (addressesCoordinator(t)) return { kind: "tell", text: raw };

  const nav = NAV.exec(t);
  const where = nav ? nav[1] : t;
  const target = place(where, projects);
  if (target) return { kind: "go", target };

  return { kind: "unknown", text: raw };
}

const STAGE_WORDS = "(?:big screen|large screen|tv|television|telly|laptop|computer|mac|desktop|monitor|stage)";
const MOVE_VERB = "(?:show|put|move|send|throw|cast|bring|take|open)";
const WHAT = "(?: (?:it|this|that|the view|this view|the screen|everything))?";

/** "Show it on the big screen", "on the TV", "bring it to my phone", "bring it here", "show here", "the other screen". */
function moveView(t: string): Command | null {
  if (new RegExp(`^(?:${MOVE_VERB}${WHAT}(?: back)? (?:on|to|onto|up on)(?: the| my)? |(?:on|to)(?: the| my)? )?${STAGE_WORDS}$`).test(t)) return { kind: "move-view", to: "stage" };
  if (new RegExp(`^(?:${MOVE_VERB}${WHAT}(?: back)? (?:on|to|onto)(?: the| my)? |(?:on|to)(?: the| my)? )?phone$`).test(t)) return { kind: "move-view", to: "phone" };
  if (new RegExp(`^${MOVE_VERB}${WHAT}(?: back)? (?:here|to me|over here)$`).test(t)) return { kind: "move-view", to: "here" };
  if (new RegExp(`^(?:${MOVE_VERB}${WHAT}(?: back)? (?:on|to|onto)(?: the)? )?other screen$|^(?:switch|swap) screens$`).test(t)) return { kind: "move-view", to: "other" };
  return null;
}

function place(phrase: string, projects: ProjectName[]): Target | null {
  const p = phrase.replace(/^the /, "");
  if (/^(home|portfolio|everything|all projects|projects|overview|the hall|hall)$/.test(p)) return { kind: "portfolio" };
  if (/^(map|the map|plans|plan map)$/.test(p)) return { kind: "tab", tab: "map" };
  if (/^(docs|documents|notes)$/.test(p)) return { kind: "tab", tab: "docs" };
  if (/^(crew|team|people|personas)$/.test(p)) return { kind: "tab", tab: "crew" };
  if (/^(talk|chat|conversation)$/.test(p)) return { kind: "tab", tab: "talk" };
  if (/^(remote|phone remote)$/.test(p)) return { kind: "remote" };
  if (/^(?:a )?new project$/.test(p)) return { kind: "new-project" };
  const slug = matchProject(p, projects);
  return slug ? { kind: "project", slug } : null;
}

/** Resolves an option reference against a Card's options. Index is 1-based. */
export function resolveOption<T extends { id: string; label: string }>(ref: OptionRef, options: T[], recommended: string | null): T | null {
  if ("recommended" in ref) return options.find((o) => o.id === recommended) ?? null;
  if ("index" in ref) return options[ref.index - 1] ?? null;
  const want = normalize(ref.label);
  const exact = options.find((o) => normalize(o.label) === want);
  if (exact) return exact;
  const n = numberWord(want);
  if (n) return options[n - 1] ?? null;
  const partial = options.filter((o) => normalize(o.label).includes(want) || want.includes(normalize(o.label)));
  return partial.length === 1 ? partial[0] : null;
}

export const HELP_SENTENCE =
  "You can say: what needs me. Brief me. Read the card. Answer A, or option two, then yes. Next card. Go to a project's name. How is a project. Pause, or resume, then undo. Add a task to a project's name, then the task, then yes. Start the plan's name plan, then yes. New project. Tell Rowan, then your message. Start something, then what you'd like done. How's it going. Open messages, or close messages. Show it on the big screen, or bring it to my phone. Ask about this. Open thread, then its name; read thread; earlier; reply, then your words; back to room. After you send from the room: where did that go; move, or move to a thread's name; new; undo. Stop.";
