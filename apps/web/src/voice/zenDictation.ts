/**
 * What the Zen composer does with one spoken phrase (components/ZenComposer.tsx):
 * a short command when the whole phrase is one, otherwise words for the page.
 * Commands are whole phrases only, so "send it to Mira" is dictation, never a send.
 */
export type ZenSpoken =
  | { kind: "send" }
  | { kind: "read" }
  | { kind: "scratch" }
  | { kind: "clear" }
  | { kind: "newline" }
  | { kind: "paragraph" }
  | { kind: "stop" }
  | { kind: "close" }
  | { kind: "words"; text: string };

const COMMANDS: [RegExp, ZenSpoken["kind"]][] = [
  [/^(send|send it|send that|send this|send now)$/, "send"],
  [/^(read it back|read that back|read it|read back|read it to me)$/, "read"],
  [/^(scratch that|delete that|undo that|take that back)$/, "scratch"],
  [/^(clear all|start over|clear everything)$/, "clear"],
  [/^(new line|next line)$/, "newline"],
  [/^(new paragraph|next paragraph)$/, "paragraph"],
  [/^(stop listening|pause|stop)$/, "stop"],
  [/^(close|exit|done|leave zen|close zen)$/, "close"]
];

export function zenSpoken(phrase: string): ZenSpoken {
  const said = phrase
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+$/g, "")
    .replace(/\s+/g, " ");
  for (const [re, kind] of COMMANDS) if (re.test(said)) return { kind } as ZenSpoken;
  return { kind: "words", text: phrase.trim() };
}

/** Adds dictated words to the page: a space between, a capital after a sentence end or a new line. */
export function appendWords(page: string, words: string): string {
  if (!words) return page;
  if (!page) return capital(words);
  const end = page.at(-1)!;
  if (end === "\n") return page + capital(words);
  const sentenceEnded = /[.!?]\s*$/.test(page);
  return `${page}${/\s$/.test(page) ? "" : " "}${sentenceEnded ? capital(words) : words}`;
}

/**
 * "Scratch that" when the composer can't undo the last phrase it added: takes off the last
 * sentence or line, or in one unfinished sentence the last clause (after a comma), or the
 * last word. Never the whole page in one go.
 */
export function scratchLast(page: string): string {
  const t = page.replace(/\s+$/, "");
  let cut = -1;
  for (let i = t.length - 2; i >= 0; i -= 1) {
    if (t[i] === "\n" || (/[.!?]/.test(t[i]) && t[i + 1] === " ")) {
      cut = i + 1;
      break;
    }
  }
  if (cut > 0) return t[cut - 1] === "\n" ? t.slice(0, cut) : `${t.slice(0, cut)} `;
  const comma = t.lastIndexOf(", ");
  if (comma > 0) return t.slice(0, comma);
  const space = t.lastIndexOf(" ");
  return space > 0 ? t.slice(0, space) : "";
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
