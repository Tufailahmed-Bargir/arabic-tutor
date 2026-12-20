import { test, expect } from "bun:test";
import { findPictures, vocabulary, topics, homeExamples } from "./vocabulary";
import { buildPictureQuiz } from "@/features/learn/exercises";
test("house is discoverable in Arabic, English and transliteration", () => {
  for (const term of ["بَيْت", "بيت", "house", "baith", "bayt"]) {
    expect(findPictures(vocabulary, term).some((w) => w.en === "house")).toBe(
      true,
    );
  }
  expect(topics[0].words).toHaveLength(8);
  for (const w of topics[0].words) expect(homeExamples[w.en]).toBeDefined();
});
test("a filtered quiz keeps its targets within the selection", () => {
  const chosen = topics[0].words.slice(0, 2);
  const quiz = buildPictureQuiz(chosen, 1, 10);
  expect(quiz).toHaveLength(2);
  for (const q of quiz) {
    expect(chosen.some((w) => w.id === q.answerId)).toBe(true);
    expect(q.options).toHaveLength(4);
  }
});
