/**
 * The operator, 2027-01-01: "I don't want to see the word Zen in the
 * interface." Operator is calm by default; the word names files and code only.
 * Reads every string and every piece of page text in the app, its server and
 * the loop, and fails where the word stands in one.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The word as a person would read it: on its own and capitalised, which no key, class or address is. */
export function shownZen(name: string, code: string): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const text = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;
    const path = ts.isImportDeclaration(node.parent ?? node) || ts.isExportDeclaration(node.parent ?? node);
    if (text && !path && /\bZen\b/.test(text)) found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text.trim()}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

it("sees the word in strings, templates and page text, and not in names, paths or comments", () => {
  expect(shownZen("a.tsx", 'import { Zen } from "./Zen.tsx"; // Zen\nconst a = <p title="Back to Zen">Open Zen {`Zen ${b}`}</p>; const c = <Zen kind="zen" />;')).toHaveLength(3);
});

it("never shows the operator the word Zen", () => {
  const files = execFileSync("git", ["ls-files", "--", "apps/web/src", "apps/web/server", "src/loop"], { cwd: ROOT, encoding: "utf8" }).split("\n")
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((file) => shownZen(file, readFileSync(join(ROOT, file), "utf8")))).toEqual([]);
}, 60_000);
