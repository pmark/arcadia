import { useEffect, useRef, useState, type FormEvent } from "react";
import { keepDraft, keptDraft } from "../client/keptWords.ts";
import { DIARY_PREFIX, DiaryEditConflict, diaryLabel, diaryOutcomes, diaryReasons, emptyDiaryFields, readDiary,
  recoverDiaryDraft, saveDiaryEntry, type DiaryEntry, type DiaryFields } from "../client/useDiary.ts";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function loadDiary() {
  try {
    return { ...readDiary(window.localStorage), unavailable: false };
  } catch {
    return { entries: [], unreadable: 0, unavailable: true };
  }
}

export function UseDiary() {
  const [diary, setDiary] = useState(loadDiary);
  const [editing, setEditing] = useState<DiaryEntry>();
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const editorHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    function update(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(DIARY_PREFIX)) setDiary(loadDiary());
    }
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);

  useEffect(() => {
    if (!editing) return;
    editorHeading.current?.focus();
    editorHeading.current?.scrollIntoView({ block: "start" });
  }, [editing]);

  const search = query.trim().toLocaleLowerCase();
  const visible = diary.entries.filter((entry) =>
    (!filter || entry.reason === filter) &&
    (!search || [entry.purpose, entry.feedback].some((text) => text.toLocaleLowerCase().includes(search))),
  );
  const reasons = [...new Set(diary.entries.map((entry) => entry.reason).filter(Boolean))];
  return (
    <div className="use-diary stack">
      <section className="panel stack" aria-labelledby="diary-editor">
        <header className="stack">
          <h1>Operator diary</h1>
          <p>Log why you opened Operator and how it went. Your diary stays in this browser until you export it.</p>
        </header>
        <h2 id="diary-editor" tabIndex={-1} ref={editorHeading}>{editing ? "Edit visit" : "Log a visit"}</h2>
        <VisitForm key={editing?.id ?? "new"} entry={editing} onCancel={() => { setEditing(undefined); editorHeading.current?.focus(); }} onSave={(updated) => {
          setEditing(undefined);
          setDiary(loadDiary());
          setFilter("");
          setQuery("");
          setNotice(updated ? "Visit updated." : "Visit saved.");
          editorHeading.current?.focus();
        }} onChange={() => setNotice("")} />
        <p role="status">{notice}</p>
      </section>
      <section className="panel stack" aria-labelledby="diary-history">
        <header className="use-diary-toolbar">
          <h2 id="diary-history">Past visits</h2>
          {diary.entries.length > 0 && <button type="button" className="btn" onClick={() => exportDiary(diary.entries)}>Export all visits</button>}
        </header>
        {diary.unavailable && <p role="alert">This browser is blocking diary storage.</p>}
        {diary.unreadable > 0 && <p role="alert">Some saved visits couldn’t be read. The export includes the visits shown in this diary.</p>}
        {diary.entries.length > 0 ? <>
          <div className="use-diary-fields">
            <label>Search visits<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
            <label>Reason<select className="select" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="">All reasons</option>
              {reasons.map((reason) => <option key={reason} value={reason}>{diaryLabel(diaryReasons, reason)} ({diary.entries.filter((entry) => entry.reason === reason).length})</option>)}
            </select></label>
          </div>
          <p role="status">{visible.length} of {diary.entries.length} {diary.entries.length === 1 ? "visit" : "visits"} shown</p>
          <ul className="use-diary-visits stack">
            {visible.map((entry) => (
              <li className="stack" key={entry.id}>
                <div className="use-diary-toolbar">
                  <time dateTime={entry.at}>{dateFormat.format(new Date(entry.at))}</time>
                  <button type="button" className="btn btn-quiet" aria-label={`Edit visit: ${entry.purpose}`} onClick={() => {
                    setNotice("");
                    setEditing(entry);
                  }}>Edit</button>
                </div>
                <h3>{entry.purpose}</h3>
                {(entry.reason || entry.outcome) && (
                  <p>{[diaryLabel(diaryReasons, entry.reason), diaryLabel(diaryOutcomes, entry.outcome)].filter(Boolean).join(" · ")}</p>
                )}
                {entry.feedback && <p className="use-diary-feedback">{entry.feedback}</p>}
              </li>
            ))}
          </ul>
        </> : !diary.unavailable && <p>No visits logged yet.</p>}
      </section>
    </div>
  );
}

function exportDiary(entries: DiaryEntry[]) {
  const file = new Blob([JSON.stringify({ version: 1, entries }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "operator-diary.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function VisitForm({ entry, onCancel, onSave, onChange }: {
  entry?: DiaryEntry; onCancel: () => void; onSave: (updated: boolean) => void; onChange: () => void;
}) {
  const key = `operator-diary:${entry?.id ?? "new"}`;
  const [original] = useState(() => {
    const raw = keptDraft(key);
    return { raw, ...recoverDiaryDraft(raw, entry) };
  });
  const [draft, setDraft] = useState(original.fields);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retained, setRetained] = useState(true);

  function update(field: keyof DiaryFields, value: string) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    const packed = JSON.stringify({ fields: next, baseline: original.baseline });
    keepDraft(key, packed);
    setRetained(keptDraft(key) === packed);
    if (!conflict) setError("");
    onChange();
  }

  async function save(updating: boolean) {
    if (saving) return;
    setSaving(true);
    setError("");
    const kept = JSON.stringify({ fields: draft, baseline: original.baseline });
    try {
      await saveDiaryEntry(window.localStorage, draft, updating && entry ? { entry, baseline: original.baseline } : undefined);
    } catch (error) {
      if (error instanceof DiaryEditConflict) {
        setConflict(true);
        keepDraft(key, kept);
        setRetained(keptDraft(key) === kept);
      }
      setError(error instanceof DOMException ? "This browser couldn’t save your visit. Your words are still here." :
        error instanceof Error ? error.message : "Couldn’t save your visit.");
      return;
    } finally {
      setSaving(false);
    }
    const stored = keptDraft(key);
    if (stored === kept || stored === original.raw) keepDraft(key, "");
    setDraft(emptyDiaryFields);
    onSave(updating);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(!!entry && !conflict);
  }

  return (
    <form className="stack" data-keeps-draft={retained ? "" : undefined} onSubmit={submit}>
      <label>What did you come to do?
        <textarea required rows={2} disabled={saving} maxLength={500} value={draft.purpose} onChange={(event) => update("purpose", event.target.value)} />
      </label>
      <div className="use-diary-fields">
        <label>Kind of visit <span className="t-small">(optional)</span>
          <select className="select" disabled={saving} value={draft.reason} onChange={(event) => update("reason", event.target.value)}>
            <option value="">Choose a reason</option>
            {Object.entries(diaryReasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>What happened? <span className="t-small">(optional)</span>
          <select className="select" disabled={saving} value={draft.outcome} onChange={(event) => update("outcome", event.target.value)}>
            <option value="">Choose an outcome</option>
            {Object.entries(diaryOutcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <label>What helped, got in your way, or should change? <span className="t-small">(optional)</span>
        <textarea rows={3} disabled={saving} maxLength={6000} value={draft.feedback} onChange={(event) => update("feedback", event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="use-diary-toolbar">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {conflict ? "Save as a new visit" : entry ? "Save changes" : "Save visit"}
        </button>
        {entry && <button type="button" className="btn btn-quiet" disabled={saving} onClick={onCancel}>Back to new visit</button>}
      </div>
    </form>
  );
}
