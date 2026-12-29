/** Types for css-sources.mjs, so tests can import it under strict TypeScript. */
export type Reader = (relativeToWeb: string) => string | null;
export const web: string;
export const stylesDir: string;
export const workingTree: Reader;
export function importsIn(text: string): { href: string; index: number; length: number; line: number }[];
export function entryPoints(read?: Reader): string[];
export function cascadeOrder(entries?: string[], read?: Reader): { file: string; text: string }[];
export function effectiveText(file: string, options?: { skip?: string[]; read?: Reader }): string;
export function appCss(read?: Reader): string;
