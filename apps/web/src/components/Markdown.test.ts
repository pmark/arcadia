import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./Markdown.tsx";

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
