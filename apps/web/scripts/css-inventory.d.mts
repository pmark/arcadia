/** Types for css-inventory.mjs, so tests can import it under strict TypeScript. */
export interface CssRule {
  file: string;
  line: number;
  conditions: string[];
  keyframes?: string;
  selectors: string[];
  declarations: string[];
}
export interface ParsedSheet {
  file: string;
  rules: CssRule[];
  atRules: { file: string; line: number; name: string; prelude: string; depth: number }[];
  imports: { file: string; line: number; href: string }[];
  sections: { title: string; line: number }[];
}
export interface Inventory {
  entry: string[];
  order: string[];
  imports: { file: string; line: number; href: string }[];
  counts: { rules: number; selectors: number; declarations: number; atRules: number; classes: number };
  fingerprints: { expanded: string; cascade: string };
  sheetSections: Record<string, { title: string; line: number }[]>;
  perFile: Record<string, { rules: number; sections: number }>;
  sections: { name: string; firstLine: number; rules: number; conditional: number; components: string[] }[];
  conditions: { condition: string; count: number; at: string[] }[];
  keyframes: { name: string; at: string; usedAt: string[] }[];
  states: { state: string; count: number; first: string; sections: number }[];
  customProperties: { defined: Record<string, string[]>; readBySections: Record<string, string[]>; readButNotDefined: string[] };
  classes: Record<string, { styledIn: string[]; mentionedIn: string[]; consumers: string[] }>;
  crossSection: { class: string; sections: string[] }[];
  unconsumed: string[];
  expanded: string[];
}
export function parseCss(text: string, file: string): ParsedSheet;
export type Reader = (relativeToWeb: string) => string | null;
export interface Cascade {
  entry: string[];
  sheets: ParsedSheet[];
}
export function loadCascade(read?: Reader): Cascade;
export function atRevision(rev: string): Reader;
export function compareCascades(
  before: Cascade,
  after: Cascade,
  limit?: number,
): { equal: boolean; rules: { before: number; after: number }; diffs: { index: number; before: string | null; after: string | null }[] };
export function expandRule(r: CssRule, options?: { withSource?: boolean }): string;
export function inventory(): Inventory;
export function summary(inv: Inventory): string;
