import "../a11y/dom.ts";
import { beforeEach, expect, it } from "vitest";
import { DIARY_PREFIX, readDiary, recoverDiaryDraft, saveDiaryEntry } from "./useDiary.ts";

const checkIn = { purpose: " Check where a project stands ", reason: "progress", outcome: "partly", feedback: " Tell me when you last checked. " };

beforeEach(() => localStorage.clear());

it("keeps each visit, including a new reason in the operator's words", async () => {
  await saveDiaryEntry(localStorage, checkIn);
  await saveDiaryEntry(localStorage, { purpose: "Walk through a demo with a friend", reason: "", outcome: "", feedback: "" });
  localStorage.setItem(DIARY_PREFIX + "damaged", "{");
  const diary = readDiary(localStorage);

  expect(diary.unreadable).toBe(1);
  expect(diary.entries).toHaveLength(2);
  expect(diary.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ purpose: checkIn.purpose.trim(), feedback: checkIn.feedback.trim() }),
    expect.objectContaining({ purpose: "Walk through a demo with a friend", reason: "" }),
  ]));
  expect(localStorage.getItem(DIARY_PREFIX + "damaged")).toBe("{");
});

it("keeps the original date and refuses an edit based on an older copy", async () => {
  await saveDiaryEntry(localStorage, checkIn);
  const [before] = readDiary(localStorage).entries;
  const edit = { entry: before, baseline: JSON.stringify(before) };
  await saveDiaryEntry(localStorage, { ...checkIn, feedback: "Make the next update visible" }, edit);
  const [current] = readDiary(localStorage).entries;
  const recovered = recoverDiaryDraft(JSON.stringify({ fields: { ...checkIn, feedback: "Older tab" }, baseline: edit.baseline }), current);

  await expect(saveDiaryEntry(localStorage, recovered.fields, { entry: current, baseline: recovered.baseline })).rejects.toThrow("changed since you started editing");
  expect(readDiary(localStorage).entries).toEqual([{ ...before, feedback: "Make the next update visible" }]);
});

it("falls back to empty fields when a stored draft decodes to null", () => {
  expect(recoverDiaryDraft("null")).toEqual({ fields: { purpose: "", feedback: "", reason: "", outcome: "" }, baseline: null });
});
