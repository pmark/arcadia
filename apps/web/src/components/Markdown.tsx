import { useRef, useState, type ReactNode } from "react";
import { usePersonaNames } from "../client/personaNames.tsx";
import { withNames } from "../contract/personaNames.ts";

/**
 * A small, safe Markdown reader for Project docs and for what the coordinator
 * and other agents write: headings, paragraphs, ordered and bulleted lists
 * (nested by indent), quotes, rules, tables, fenced code, links, bold,
 * italics, strikethrough and inline code. It builds React elements (never
 * HTML strings), so text can't inject markup, and only http(s), mailto and
 * in-app `#` links become anchors.
 *
 * `compact` is for chat bubbles and cards: headings stay at heading size and
 * the reading measure follows the bubble.
 */
export function Markdown({ text, compact = false, className }: { text: string; compact?: boolean; className?: string }) {
  // Text written before a rename reads with the operator's agent names now; code keeps its words.
  usePersonaNames();
  const lines = normalize(namesOutsideCode(text)).split("\n");
  const cls = ["md", compact ? "md-compact" : "", className ?? ""].filter(Boolean).join(" ");
  return <div className={cls}>{blocks(lines, compact)}</div>;
}

/** `text` with the current agent names (contract/personaNames.ts), outside fenced and inline code. */
export function namesOutsideCode(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : withNames(part)))
    .join("");
}

/** A fenced block with a copy button in its corner: one tap, no selecting. */
function CodeBlock({ text }: { text: string }) {
  const code = useRef<HTMLElement>(null);
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      // No clipboard (an insecure origin): select it, so the system's own Copy takes it.
      const range = document.createRange();
      if (code.current) {
        range.selectNodeContents(code.current);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }
      setSaid("Selected: copy it now");
    }
    window.setTimeout(() => setSaid(""), 2_400);
  };
  return (
    <div className="md-code-wrap">
      <pre className="md-code">
        <code ref={code}>{text}</code>
      </pre>
      <button type="button" className="btn btn-quiet md-copy" onClick={() => void copy()} aria-label="Copy code" title={said || "Copy code"}>
        {said === "Copied" ? (
          <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 3 V2.5 A0.5 0.5 0 0 0 10.5 2 H3 A1 1 0 0 0 2 3 V10.5 A0.5 0.5 0 0 0 2.5 11 H3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </div>
  );
}

/** The words of a Markdown text with its marks taken out: for one-line peeks, live regions and speech. */
export function plainText(text: string): string {
  let fence: string | null = null;
  return normalize(text)
    .split("\n")
    .map((line) => {
      // Code is for reading on screen, not for a peek or for speech.
      if (fence) {
        if (closesFence(line, fence)) fence = null;
        return "";
      }
      const open = FENCE.exec(line);
      if (open) {
        fence = open[1];
        return "";
      }
      if (RULE.test(line) || TABLE_RULE.test(line)) return "";
      return line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/\s+#+\s*$/, "")
        .replace(/^\s*>\s?/, "")
        .replace(/^\s*([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/, "")
        .replace(/^\s*\|(.*)\|\s*$/, (_, cells: string) => cells.split("|").map((c) => c.trim()).join(", "));
    })
    .map(plainInline)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function plainInline(s: string): string {
  return s
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!?\[([^\]]+)\]\([^)\s]+(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "$1")
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w|\.\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, "$1$2");
}

const normalize = (text: string) => text.replace(/\r\n?|[\u2028\u2029]/g, "\n");

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;

/** A fence closes on a bare run of the same mark at least as long as the one that opened it. */
function closesFence(line: string, open: string): boolean {
  const m = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1][0] === open[0] && m[1].length >= open.length;
}
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * Does this line break off the paragraph above it? As in CommonMark, only an
 * ordered item numbered 1 can, so a wrapped line that starts "2019." stays text.
 */
function startsBlock(line: string, next: string | undefined): boolean {
  const item = ITEM.exec(line);
  const listStart = !!item && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1);
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || listStart || QUOTE.test(line) || (TABLE_ROW.test(line) && next !== undefined && TABLE_RULE.test(next));
}

const indentOf = (line: string) => (/^\s*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;

function blocks(lines: string[], compact: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      // An unclosed fence (a reply still streaming) runs to the end.
      while (i < lines.length && !closesFence(lines[i], fence[1])) body.push(lines[i++]);
      i += 1;
      out.push(
        <CodeBlock key={key++} text={body.join("\n")} />
      );
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const big = !compact && h[1].length <= 2;
      const Tag = big ? "h3" : "h4";
      out.push(
        <Tag key={key++} className={big ? "t-title" : "t-heading"}>
          {inline(h[2])}
        </Tag>
      );
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={key++} className="md-rule" />);
      i += 1;
      continue;
    }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : undefined));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(
        <div key={key++} className="md-table-wrap" tabIndex={0}>
          <table className="md-table">
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j} scope="col" style={{ textAlign: align[j] }}>
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {head.map((_, j) => (
                    <td key={j} style={{ textAlign: align[j] }}>
                      {inline(r[j] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const base = indentOf(line);
      const ordered = /\d/.test(first[2]);
      const items: string[][] = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]);
        if (!m || indentOf(lines[i]) !== base || /\d/.test(m[2]) !== ordered) break;
        const body = [m[3]];
        const content = indentOf(lines[i]) + m[2].length + 1;
        i += 1;
        // The item runs on through indented lines, lazy continuation lines and blank lines before more of it.
        while (i < lines.length) {
          const l = lines[i];
          if (l.trim() === "") {
            const next = lines.slice(i + 1).find((x) => x.trim() !== "");
            if (next === undefined || indentOf(next) <= base) break;
            body.push("");
            i += 1;
            continue;
          }
          if (indentOf(l) > base) {
            body.push(l.replace(/\t/g, "    ").slice(Math.min(indentOf(l), content)));
            i += 1;
            continue;
          }
          // A sibling item at any number ends this one; otherwise plain text carries on.
          if (!ITEM.test(l) && !startsBlock(l, lines[i + 1])) {
            body.push(l.trim());
            i += 1;
            continue;
          }
          break;
        }
        items.push(body);
        // A blank line between items keeps one list.
        let j = i;
        while (j < lines.length && lines[j].trim() === "") j += 1;
        const again = j < lines.length ? ITEM.exec(lines[j]) : null;
        if (j > i && again && indentOf(lines[j]) === base && /\d/.test(again[2]) === ordered) i = j;
      }
      const start = ordered ? parseInt(first[2], 10) : undefined;
      const List = ordered ? "ol" : "ul";
      out.push(
        <List key={key++} className="md-list" start={start !== undefined && start !== 1 ? start : undefined}>
          {items.map((body, j) => (
            <li key={j}>{itemContent(body, compact)}</li>
          ))}
        </List>
      );
      continue;
    }
    if (QUOTE.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) quote.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      out.push(
        <blockquote key={key++} className="md-quote">
          {blocks(quote, compact)}
        </blockquote>
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && (para.length === 0 || !startsBlock(lines[i], lines[i + 1]))) para.push(lines[i++]);
    out.push(<p key={key++}>{withBreaks(para, compact)}</p>);
  }
  return out;
}

/** A list item: plain words stay inline; anything more (a nested list, a second paragraph) reads as blocks. */
function itemContent(body: string[], compact: boolean): ReactNode {
  const [lead, ...rest] = body;
  const task = /^\[([ xX])\]\s+(.*)$/.exec(lead);
  const words = task ? task[2] : lead;
  const box = task ? (
    <span className="md-task" role="img" aria-label={task[1] === " " ? "Not done" : "Done"}>
      {task[1] === " " ? "☐" : "☑"}{" "}
    </span>
  ) : null;
  if (rest.every((l) => l.trim() === "")) {
    return (
      <>
        {box}
        {inline(words)}
      </>
    );
  }
  // Lines that carry on the lead's paragraph belong to it.
  let k = 0;
  while (k < rest.length && rest[k].trim() !== "" && !startsBlock(rest[k], rest[k + 1])) k += 1;
  return (
    <>
      <span className="md-item-lead">
        {box}
        {withBreaks([words, ...rest.slice(0, k)], compact)}
      </span>
      {blocks(rest.slice(k), compact)}
    </>
  );
}

/**
 * Lines of one paragraph. In a doc they join with a space, unless a line ends
 * in two spaces or a backslash. In chat, cards and steps (compact) every line
 * break stays, as people and agents type them there.
 */
function withBreaks(lines: string[], keepBreaks = false): ReactNode[] {
  const out: ReactNode[] = [];
  lines.forEach((l, n) => {
    const hard = n < lines.length - 1 && (keepBreaks || / {2,}$/.test(l) || /\\$/.test(l));
    const words = l.trim().replace(/\\$/, "");
    out.push(...inline(words, `${n}-`));
    if (n < lines.length - 1) out.push(hard ? <br key={`br${n}`} /> : " ");
  });
  return out;
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Inline marks, earliest first; bold, italics and strikethrough may hold other marks. */
const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*(?=\S)([\s\S]*?\S)\*\*|(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w|\.\w)|~~(?=\S)([\s\S]*?\S)~~|(?<![\w*])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?![\w*])|(?<!\w)_(?=[^\s_])([\s\S]*?[^\s_])_(?!\w)|\bhttps?:\/\/[^\s<>()]*[^\s<>().,;:!?'"\]]/;

export function inline(text: string, prefix = ""): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const key = `${prefix}${n++}`;
    if (m[1]) out.push(<code key={key}>{m[2].trim() || m[2]}</code>);
    else if (m[3]) out.push(link(m[4], inline(m[3], `${key}-`), key));
    else if (m[5] !== undefined || m[6] !== undefined) out.push(<strong key={key}>{inline(m[5] ?? m[6], `${key}-`)}</strong>);
    else if (m[7] !== undefined) out.push(<del key={key}>{inline(m[7], `${key}-`)}</del>);
    else if (m[8] !== undefined) out.push(<em key={key}>{inline(m[8], `${key}-`)}</em>);
    else if (m[9] !== undefined) out.push(<em key={key}>{inline(m[9], `${key}-`)}</em>);
    else out.push(link(m[0], [m[0]], key));
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

function link(href: string, label: ReactNode[], key: string): ReactNode {
  const safe = /^(https?:|mailto:|#)/i.test(href);
  if (!safe) {
    return (
      <span key={key} title={href}>
        {label}
      </span>
    );
  }
  const outside = !href.startsWith("#");
  return (
    <a key={key} href={href} target={outside ? "_blank" : undefined} rel={outside ? "noreferrer" : undefined}>
      {label}
    </a>
  );
}
