import { ALL_LESSONS } from "@/features/curriculum/lessons";
import type { Word } from "@/features/curriculum/types";
import { pictureWords } from "@/features/learn/exercises";
import { containsArabic, normalizeArabic, normalizeLatin } from "@/lib/arabic";

const groups: [string, number[]][] = [
  ["Home", [16]],
  ["Food and drink", [15, 51, 52]],
  ["Animals", [57]],
  ["Nature", [58, 23]],
  ["City and travel", [21, 46, 47, 48, 53]],
  ["School and work", [54, 55]],
  ["Body and clothes", [22, 49]],
  ["Shopping", [50]],
  ["Plurals", [60]],
  ["Alphabet examples", [1, 2, 3, 4, 5, 6, 7, 8]],
];
export const topics = groups.map(([name, days]) => ({
  name,
  words: pictureWords(
    ALL_LESSONS.filter((l) => days.includes(l.day)).flatMap((l) => l.words),
  ),
}));
export const vocabulary = Array.from(
  new Map(
    topics.flatMap((t) => t.words).map((w) => [normalizeArabic(w.ar), w]),
  ).values(),
);
export function findPictures(words: Word[], query: string) {
  const q = query.trim();
  if (!q) return words;
  if (containsArabic(q))
    return words.filter((w) =>
      normalizeArabic(w.ar).includes(normalizeArabic(q)),
    );
  const key = normalizeLatin(q);
  if (!key) return [];
  return words.filter(
    (w) =>
      normalizeLatin(w.en + " " + w.tr).includes(key) ||
      (w.en === "house" && ["baith", "bait", "bayth"].includes(key)),
  );
}
export const homeExamples: Record<string, [string, string]> = {
  house: ["هَذَا بَيْتِي.", "This is my house."],
  door: ["البَابُ مَفْتُوحٌ.", "The door is open."],
  window: ["النَّافِذَةُ كَبِيرَةٌ.", "The window is big."],
  room: ["هَذِهِ غُرْفَتِي.", "This is my room."],
  kitchen: ["أَنَا فِي المَطْبَخِ.", "I am in the kitchen."],
  table: ["الكِتَابُ عَلَى الطَّاوِلَةِ.", "The book is on the table."],
  chair: ["أَجْلِسُ عَلَى الكُرْسِيِّ.", "I sit on the chair."],
  bed: ["السَّرِيرُ مُرِيحٌ.", "The bed is comfortable."],
};
