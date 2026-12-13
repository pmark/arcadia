/** Browser side of asking about something (contract/ask.ts): holding pictures and working out the Project. */
import { OPERATOR_API_PREFIX, OperatorError, type About, type BoardStep, type DecisionCard, type LoopTask } from "../contract/operator.ts";
import { ASK_ROUTE_PATH, MAX_PICTURE_BYTES, PICTURES_PATH, PICTURE_TYPES, type AskRoute, type HeldPicture } from "../contract/ask.ts";

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    const code = (["not_found", "invalid", "conflict", "unavailable"] as const).find((c) => c === json.error) ?? "unavailable";
    throw new OperatorError(code, json.message ?? res.statusText);
  }
  return json as T;
}

/** Why the browser refuses a file before sending it, or null. */
export function pictureProblem(file: { type: string; size: number }): string | null {
  if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) return "Only PNG, JPEG, WebP or GIF pictures can be added.";
  if (file.size > MAX_PICTURE_BYTES) return `That picture is over ${MAX_PICTURE_BYTES / 1024 / 1024} MB.`;
  return null;
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("The picture couldn't be read."));
    reader.readAsDataURL(file);
  });
}

/** Sends one picture to the host, which holds it until the message goes. */
export async function holdPicture(file: Blob): Promise<HeldPicture> {
  const problem = pictureProblem(file);
  if (problem) throw new OperatorError("invalid", problem);
  return post<HeldPicture>(PICTURES_PATH, { type: file.type, data: await base64(file) });
}

export function routeAsk(text: string, pictures: string[]): Promise<AskRoute> {
  return post<AskRoute>(ASK_ROUTE_PATH, { text, pictures });
}

/** The pictures in a paste or a drop. */
export function picturesIn(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = [...data.files];
  if (files.length) return files.filter((f) => f.type.startsWith("image/"));
  return [...data.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).flatMap((i) => (i.getAsFile() ? [i.getAsFile()!] : []));
}

/** A short name for what a message is about, for its chip: "PPN-2 · part 2 of 4". */
export function aboutLabel(about: About, look: { step?: BoardStep; card?: DecisionCard; task?: LoopTask } = {}): string {
  if (about.kind === "step") {
    const n = look.step?.instructions?.length ?? 0;
    return n && about.at !== undefined ? `${about.code} · part ${about.at + 1} of ${n}` : about.code;
  }
  if (about.kind === "card") return look.card ? `Card: ${look.card.title}` : "A card";
  if (about.kind === "topic") return about.id === "general" ? "General" : `Thread: ${about.id}`;
  return look.task ? `Task: ${look.task.title}` : "A task";
}

/** The same step (any part), task or card. */
export const sameItem = (a: About, b: About) =>
  a.kind === b.kind && (a.kind === "step" ? b.kind === "step" && a.code.toUpperCase() === b.code.toUpperCase() : b.kind !== "step" && a.id === b.id);
