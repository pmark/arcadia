import "../a11y/dom.ts";
import { beforeEach, expect, it } from "vitest";
import { DIARY_PREFIX, readDiary, saveDiaryEntry } from "./useDiary.ts";

const checkIn = { purpose: " Check where a project stands ", reason: "progress", outcome: "partly", feedback: " Tell me when you last checked. " };

beforeEach(() => localStorage.clear());

it("keeps each visit, including a new reason in the operator's words", () => {
  saveDiaryEntry(localStorage, checkIn);
  saveDiaryEntry(localStorage, { purpose: "Walk through a demo with a friend", reason: "", outcome: "", feedback: "" });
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

it("keeps the original date and refuses an edit based on an older copy", () => {
  saveDiaryEntry(localStorage, checkIn);
  const [before] = readDiary(localStorage).entries;
  saveDiaryEntry(localStorage, { ...checkIn, feedback: "Make the next update visible" }, before);

  expect(() => saveDiaryEntry(localStorage, { ...checkIn, feedback: "Older tab" }, before)).toThrow("changed in another tab");
  expect(readDiary(localStorage).entries).toEqual([{ ...before, feedback: "Make the next update visible" }]);
});
