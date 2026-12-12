import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, plainText } from "./Markdown.tsx";

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe("Markdown", () => {
  it("never stalls on stray line separators", () => {
    for (const text of ["# a\rb", "- a b", "x # y", "> q\r\n- z"]) expect(render(text).length).toBeGreaterThan(0);
  });
  it("renders structure and refuses unsafe links", () => {
    const html = render("# T\n\nSee [ok](https://x.dev) and [bad](javascript:alert(1)).\n\n- one\n- **two**\n\n```\n<b>raw</b>\n```");
    expect(html).toContain('href="https://x.dev"');
    expect(html).not.toContain(`href="javascript`);
    expect(html).toContain("&lt;b&gt;raw&lt;/b&gt;");
    expect(html).toContain("<strong>two</strong>");
  });
});

describe("Markdown in chat", () => {
  const reply = [
    "Two things are waiting, and the first is yours.",
    "",
    "1. **The retention check.** Search the Logs page for `retention` and tell me yes or no.",
    "2. **The announcement.** The checklist (`docs/CHECKLIST.md`) shows it held.",
    "",
    "After those, the next item is the palette task."
  ].join("\n");

  it("renders a coordinator reply's lists, bold and code instead of showing the marks", () => {
    const html = render(reply);
    expect(html).toContain('<ol class="md-list"><li><strong>The retention check.</strong> Search the Logs page for <code>retention</code>');
    expect(html).toContain("<code>docs/CHECKLIST.md</code>");
    expect(html).not.toContain("**");
    expect(html).not.toContain("`");
  });

  it("nests marks and keeps a list together across blank lines", () => {
    const html = render("- **bold `code` inside**\n\n- *em* and ~~gone~~ and _under_\n  - nested\n3. later");
    expect(html).toContain("<strong>bold <code>code</code> inside</strong>");
    expect(html).toContain("<em>em</em>");
    expect(html).toContain("<del>gone</del>");
    expect(html).toContain("<em>under</em>");
    expect(html.match(/<ul/g)?.length).toBe(2);
    expect(html).toContain('<ol class="md-list" start="3">');
  });

  it("leaves snake_case and lone asterisks alone", () => {
    const html = render("set ARCADIA_OPERATOR_APP and 2 * 3 * 4");
    expect(html).toContain("ARCADIA_OPERATOR_APP and 2 * 3 * 4");
    expect(html).not.toContain("<em>");
  });

  it("draws tables, rules and bare links, and escapes raw HTML", () => {
    const html = render("| a | b |\n|---|--:|\n| 1 | <img src=x onerror=alert(1)> |\n\n---\n\nSee https://example.com/x.");
    expect(html).toContain("<table");
    expect(html).toContain('<th scope="col" style="text-align:right">b</th>');
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
    expect(html).toContain('<hr class="md-rule"/>');
    expect(html).toContain('href="https://example.com/x"');
    expect(html).toMatch(/<\/a>\.<\/p>/);
  });

  it("keeps an unfinished stream readable", () => {
    expect(render("Here:\n\n```\nconst a = 1")).toContain("const a = 1");
    expect(render("partly **bold")).toContain("partly **bold");
  });

  it("compact headings never grow to titles", () => {
    expect(renderToStaticMarkup(createElement(Markdown, { text: "# Big", compact: true }))).toContain('<h4 class="t-heading">Big</h4>');
  });
});

describe("plainText", () => {
  it("takes the marks out for peeks and speech", () => {
    expect(plainText("1. **Step two.** Search for `retention`.\n- see [docs](https://x.dev)\n## Next")).toBe("Step two. Search for retention. see docs Next");
    expect(plainText("keep snake_case_name and 2 * 3")).toBe("keep snake_case_name and 2 * 3");
  });
});

describe("Markdown review follow-ups", () => {
  const compact = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, compact: true }));

  it("keeps single line breaks in chat, cards and steps, but joins them in docs", () => {
    expect(compact("First line\nsecond line")).toContain("First line<br/>second line");
    expect(render("First line\nsecond line")).toContain("First line second line");
  });

  it("keeps a closing # that is part of a word", () => {
    expect(render("## Moving to C#")).toContain(">Moving to C#</h3>");
    expect(render("## Closed heading ##")).toContain(">Closed heading</h3>");
  });

  it("leaves __init__.py alone but still bolds __words__", () => {
    expect(render("Edit __init__.py now")).toContain("Edit __init__.py now");
    expect(render("a __bold__ b")).toContain("<strong>bold</strong>");
  });

  it("does not start a list from a wrapped year, but numbered items still follow each other", () => {
    const html = render("We shipped it in\n2019. Then more.");
    expect(html).not.toContain("<ol");
    expect(html).toContain("in 2019. Then more.");
    const list = render("1. one\n2. two\n3. three");
    expect(list.match(/<li>/g)?.length).toBe(3);
  });

  it("closes a fence only on a bare run at least as long as the opener", () => {
    const html = render("````\n```js\ninner\n```\n````\nafter");
    expect(html).toContain("```js\ninner\n```");
    expect(html).toContain("<p>after</p>");
  });

  it("plainText drops numbers, link titles and code blocks", () => {
    expect(plainText('1. Read [the doc](https://x.dev "Title")\n```\nrm -rf x\n```\n2) Done ##')).toBe("Read the doc Done");
    expect(plainText("Edit __init__.py")).toBe("Edit __init__.py");
  });
});
