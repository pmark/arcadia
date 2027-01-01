export const DIARY_PREFIX = "arcadia.operator-diary.v1:";

export const diaryReasons = {
  check: "See what needs me",
  start: "Start or resume work",
  decide: "Make a decision",
  progress: "Check a project",
  review: "Review a result",
  other: "Something else",
};

export const diaryOutcomes = {
  done: "I did what I came to do",
  partly: "I got partway",
  blocked: "I couldn't do it",
  later: "I chose to come back later",
};

export interface DiaryEntry {
  id: string;
  at: string;
  purpose: string;
  reason: string;
  outcome: string;
  feedback: string;
}

function readEntry(raw: string, id: string): DiaryEntry {
  const entry = JSON.parse(raw) as Partial<DiaryEntry> | null;
  if (!entry || entry.id !== id || typeof entry.at !== "string" || !Number.isFinite(Date.parse(entry.at)) ||
    typeof entry.purpose !== "string" || typeof entry.reason !== "string" ||
    typeof entry.outcome !== "string" || typeof entry.feedback !== "string") {
    throw new Error("Unreadable diary entry");
  }
  return { id, at: entry.at, purpose: entry.purpose, reason: entry.reason, outcome: entry.outcome, feedback: entry.feedback };
}

/** Each visit has its own key, so two tabs adding visits can't overwrite the whole diary. */
export function readDiary(storage: Storage): { entries: DiaryEntry[]; unreadable: number } {
  const entries: DiaryEntry[] = [];
  let unreadable = 0;
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(DIARY_PREFIX)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      entries.push(readEntry(raw, key.slice(DIARY_PREFIX.length)));
    } catch {
      unreadable++;
    }
  }
  entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { entries, unreadable };
}

export type DiaryFields = Omit<DiaryEntry, "at" | "id">;
export interface DiaryDraft {
  fields: DiaryFields;
  baseline: string | null;
}

export const emptyDiaryFields: DiaryFields = { purpose: "", reason: "", outcome: "", feedback: "" };

export function recoverDiaryDraft(raw: string, entry?: DiaryEntry): DiaryDraft {
  const fallback = { fields: entry ?? emptyDiaryFields, baseline: entry ? JSON.stringify(entry) : null };
  try {
    const decoded = JSON.parse(raw) as (Partial<DiaryDraft> & Partial<DiaryFields>) | null;
    const fields = decoded?.fields ?? decoded;
    if (fields && typeof fields.purpose === "string" && typeof fields.feedback === "string" &&
      typeof fields.reason === "string" && typeof fields.outcome === "string") {
      // Older preview drafts have no baseline. Keep their words available, but do not let them replace an edit.
      const { purpose, feedback, reason, outcome } = fields;
      const baseline = typeof decoded?.baseline === "string" ? decoded.baseline : "";
      return { fields: { purpose, feedback, reason, outcome }, baseline: entry ? baseline : null };
    }
  } catch {
    // Fall back to the entry or empty fields when the stored draft cannot be read.
  }
  return fallback;
}

export class DiaryEditConflict extends Error {
  constructor() {
    super("This visit changed since you started editing. Your draft is still here.");
  }
}

export async function saveDiaryEntry(storage: Storage, input: DiaryFields, edit?: { entry: DiaryEntry; baseline: string | null }): Promise<void> {
  const purpose = input.purpose.trim();
  if (!purpose) throw new Error("Enter what you came to do.");
  const id = edit?.entry.id ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
  const key = DIARY_PREFIX + id;

  function write() {
    if (edit) {
      const raw = storage.getItem(key);
      if (raw === null || JSON.stringify(readEntry(raw, id)) !== edit.baseline) throw new DiaryEditConflict();
    }
    const entry: DiaryEntry = {
      id,
      at: edit?.entry.at ?? new Date().toISOString(),
      purpose,
      reason: input.reason,
      outcome: input.outcome,
      feedback: input.feedback.trim(),
    };
    storage.setItem(key, JSON.stringify(entry));
  }

  // Secure browsers serialize the entire comparison and write across tabs for this entry.
  if (edit && navigator.locks) await navigator.locks.request(key, write);
  else write();
}

export function diaryLabel(labels: Record<string, string>, value: string): string {
  return Object.hasOwn(labels, value) ? labels[value] : value;
}
