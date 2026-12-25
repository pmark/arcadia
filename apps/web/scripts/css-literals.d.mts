/** Types for css-literals.mjs, so tests can import it under strict TypeScript. */
import type { Cascade } from "./css-inventory.mjs";
export type Literals = Record<string, Record<string, string[]>>;
export const exceptionsFile: string;
export function literalsInValue(value: string): string[];
export function findLiterals(cascade?: Cascade): Literals;
export function loadLiteralCascade(): Cascade;
export function compareLiterals(
  found: Literals,
  exceptions: Literals,
): { fresh: { file: string; key: string; literal: string }[]; stale: { file: string; key: string; literal: string }[] };
export function readExceptions(): Literals & { $comment?: string };
export function pruned(found: Literals, exceptions: Literals & { $comment?: string }): Literals & { $comment?: string };
