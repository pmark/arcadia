/**
 * The operator's thread marks (contract/threads.ts), one append-only JSON-lines
 * file per operator: topics they started, what they have seen, what they
 * cleared and messages they moved. Every client of the host reads the same
 * file, so a thread seen on the phone is seen on the big screen too.
 * Messages themselves stay in the conversation store; this never rewrites them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isThreadEvent, type ThreadEvent } from "../src/contract/threads.ts";

/** The host has one operator today; the name keeps a place for more. */
export const DEFAULT_OPERATOR = "operator";

/** <dir>/<operator>/threads.jsonl */
export function threadsFile(dir: string, operator = DEFAULT_OPERATOR): string {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(operator)) throw new Error(`Invalid operator name ${operator}`);
  return join(dir, operator, "threads.jsonl");
}

export class ThreadStore {
  constructor(readonly file: string) {}

  read(): ThreadEvent[] {
    if (!existsSync(this.file)) return [];
    return readFileSync(this.file, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const value = JSON.parse(line) as unknown;
          return isThreadEvent(value) ? [value] : [];
        } catch {
          return []; // a torn last line from a crash is skipped, not fatal
        }
      });
  }

  append(event: ThreadEvent): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const before = existsSync(this.file) ? readFileSync(this.file, "utf8") : "";
    const torn = before.length > 0 && !before.endsWith("\n");
    appendFileSync(this.file, `${torn ? "\n" : ""}${JSON.stringify(event)}\n`, "utf8");
  }
}
