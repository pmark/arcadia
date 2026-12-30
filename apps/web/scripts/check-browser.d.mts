import type { Browser } from "@playwright/test";

export const SAMPLE_ORIGIN: string;
export const CHECK_ORIGINS: readonly string[];
export function launchCheckBrowser(options?: { origins?: readonly string[]; onEvent?: (entry: { kind: string; url?: string; text: string }) => void }): Promise<Pick<Browser, "newContext" | "close">>;
