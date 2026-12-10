import type { ReactNode } from "react";

/**
 * A small, safe Markdown reader for Project docs: headings, paragraphs,
 * lists, quotes, fenced code, links, bold, italics and inline code. It builds
 * React elements (never HTML strings), so a doc can't inject markup.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n");
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i += 1;
      blocks.push(
        <pre key={key++} className="md-code">
          <code>{body.join("\n")}</code>
        </pre>
      );
      continue;
    }
    const h = /^(#{1,6})\s+([\s\S]*)$/.exec(line);
    if (h) {
      const cls = h[1].length <= 2 ? "t-title" : "t-heading";
      blocks.push(
        <h3 key={key++} className={cls}>
          {inline(h[2])}
        </h3>
      );
      i += 1;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={key++} className="md-list">
          {items.map((it, j) => (
            <li key={j}>{inline(it)}</li>
          ))}
        </List>
      );
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(
        <blockquote key={key++} className="md-quote">
          {inline(quote.join(" "))}
        </blockquote>
      );
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !/^(#{1,6}\s|```|>|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++]);
    if (para.length === 0) {
      i += 1; // never stall on a line no rule claims
      continue;
    }
    blocks.push(<p key={key++}>{inline(para.join(" "))}</p>);
  }
  return <div className="md">{blocks}</div>;
}

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 1) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2];
      const safe = /^(https?:|mailto:|#)/i.test(href);
      return safe ? (
        <a key={i} href={href} target={href.startsWith("#") ? undefined : "_blank"} rel="noreferrer">
          {link[1]}
        </a>
      ) : (
        <span key={i} title={href}>
          {link[1]}
        </span>
      );
    }
    return part;
  });
}
