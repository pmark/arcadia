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

export function saveDiaryEntry(storage: Storage, input: Omit<DiaryEntry, "at" | "id">, previous?: DiaryEntry): void {
  const purpose = input.purpose.trim();
  if (!purpose) throw new Error("Enter what you came to do.");
  const id = previous?.id ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
  const key = DIARY_PREFIX + id;
  if (previous) {
    const raw = storage.getItem(key);
    if (raw === null || JSON.stringify(readEntry(raw, id)) !== JSON.stringify(previous)) {
      throw new Error("This visit changed in another tab. Your draft is still here.");
    }
  }
  const entry: DiaryEntry = {
    id,
    at: previous?.at ?? new Date().toISOString(),
    ...input,
    purpose,
    feedback: input.feedback.trim(),
  };
  storage.setItem(key, JSON.stringify(entry));
}

export function diaryLabel(labels: Record<string, string>, value: string): string {
  return Object.hasOwn(labels, value) ? labels[value] : value;
}
