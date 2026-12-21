/** Types for css-moves.mjs, so tests can import it under strict TypeScript. */
import type { CssRule, ParsedSheet } from "./css-inventory.mjs";

export type Specificity = [number, number, number];
export interface Simple {
  kind: "type" | "universal" | "class" | "id" | "attr" | "pseudo-class" | "pseudo-element";
  name: string;
  arg?: string;
  op?: string;
  value?: string;
}
export function parseSelector(sel: string): { compounds: Simple[][]; combinators: string[] };
export function specificity(sel: string): Specificity;
export function cmpSpec(a: Specificity, b: Specificity): number;
export function couldShareElement(a: string, b: string): boolean;
export function conditionsCompatible(a: string[], b: string[]): boolean;
export const INHERITED: Set<string>;
export function atoms(prop: string): string[];
export function propertiesOverlap(a: string, b: string): boolean;
export function declarationsOf(rule: CssRule): { prop: string; value: string; important: boolean }[];
export function customProperties(rule: CssRule): { defines: string[]; reads: string[] };
export interface PairVerdict {
  conflict: boolean;
  reason: string;
  properties?: string[];
}
export function pairConflict(a: CssRule, b: CssRule): PairVerdict;
export interface CrossedRule extends PairVerdict {
  index: number;
  at: string;
  selectors: string;
  conditions: string[];
}
export interface MovedRule {
  index: number;
  from: { at: string; position: number };
  to: { at: string; position: number };
  conditions: string[];
  keyframes: string | null;
  selectors: { selector: string; specificity: Specificity | null }[];
  declarations: string[];
  shorthands: Record<string, string[]>;
  inherited: string[];
  customProperties: { defines: string[]; reads: string[]; definedBy: Record<string, string[]> };
  crossed: number;
  overlapping: CrossedRule[];
  conflicts: CrossedRule[];
}
export interface MovementManifest {
  rules: { before: number; after: number };
  pureMove: boolean;
  removed: string[];
  added: string[];
  moved: MovedRule[];
  safe: boolean;
}
export function movementManifest(before: { sheets: Pick<ParsedSheet, "rules">[] }, after: { sheets: Pick<ParsedSheet, "rules">[] }): MovementManifest;
export function manifestMarkdown(m: MovementManifest, rev: string): string;
