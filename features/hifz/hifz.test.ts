import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { alignWords } from "./align";
import { matchForm, normalizeQuranic, tokenize } from "./normalize";
import { MUQATTAAT_IDS } from "./muqattaat";
import { ayahStrength, recordOutcomes, surahStrengths } from "./progress";
import { SURAHS, surahWords } from "./quran";
import {
  applyFinal,
  CONFIDENCE_THRESHOLD,
  createSession,
  expectedForms,
  finishSession,
  isFinished,
  previewInterim,
  summarize,
} from "./session";
import type { QuranSurahFile } from "./types";

function load(surah: number): QuranSurahFile {
  const file = path.join(
    import.meta.dir,
    "../../public/quran",
    `${surah}.json`,
  );
  return JSON.parse(readFileSync(file, "utf8")) as QuranSurahFile;
}

// What a recogniser typically writes: standard spelling, no tashkeel.
const FATIHA =
  "بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين اياك نعبد واياك نستعين اهدنا الصراط المستقيم صراط الذين انعمت عليهم غير المغضوب عليهم ولا الضالين";
const IKHLAS = "قل هو الله احد الله الصمد لم يلد ولم يولد ولم يكن له كفوا احد";

function statuses(expected: string, heard: string, complete = true) {
  return alignWords(tokenize(expected), tokenize(heard), {
    complete,
  }).results.map((r) => r.status);
}

function heardAyah(
  words: readonly { ayah: number; imlaei: string }[],
  ayah: number,
): string {
  return words
    .filter((word) => word.ayah === ayah)
    .map((word) => matchForm(word.imlaei))
    .join(" ");
}

describe("normalizeQuranic", () => {
  test("strips tashkeel and Quranic marks from Uthmani text", () => {
    expect(normalizeQuranic("ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَـٰلَمِينَ")).toBe(
      "الحمد لله رب العلمين",
    );
    expect(normalizeQuranic("ذَٰلِكَ ٱلْكِتَـٰبُ لَا رَيْبَ ۛ فِيهِ ۛ")).toBe(
      "ذلك الكتب لا ريب فيه",
    );
  });

  test("unifies alef and hamza forms", () => {
    expect(normalizeQuranic("أَإِآٱ")).toBe("اااا");
    expect(normalizeQuranic("مُؤْمِنُونَ")).toBe("مومنون");
    expect(normalizeQuranic("سَيِّئَةٌ")).toBe("سييه");
    expect(normalizeQuranic("السَّمَاءِ")).toBe("السما");
  });

  test("folds ya/alif maqsura and ta marbuta", () => {
    expect(normalizeQuranic("مُوسَىٰ")).toBe(normalizeQuranic("موسي"));
    expect(normalizeQuranic("الصَّلَاةَ")).toBe("الصلاه");
  });

  test("maps Indopak letter forms to Arabic", () => {
    expect(normalizeQuranic("الَّذِیۡ")).toBe("الذي");
    expect(normalizeQuranic("کَانَ")).toBe("كان");
    expect(normalizeQuranic("ہُوَ")).toBe("هو");
  });

  test("drops digits, punctuation and direction marks", () => {
    expect(normalizeQuranic("اللَّهِ ۚ‏ ١٢ ۞")).toBe("الله");
    expect(tokenize("  ")).toEqual([]);
  });

  test("imla'i word matches what a recogniser writes", () => {
    const words = surahWords(load(1), 1, 7);
    expect(expectedForms(words)).toEqual(tokenize(FATIHA));
  });

  test("a two-word imla'i spelling becomes one comparison form", () => {
    expect(matchForm("يَا أَيُّهَا")).toBe("ياايها");
  });
});

describe("alignWords", () => {
  test("a perfect recitation of al-Fatiha is all correct", () => {
    const forms = expectedForms(surahWords(load(1), 1, 7));
    const result = alignWords(forms, tokenize(FATIHA), { complete: true });
    expect(result.matched).toBe(29);
    expect(result.results.every((r) => r.status === "correct")).toBe(true);
  });

  test("marks a wrong word", () => {
    // "يولد" recited as "يلد" is close; "كفوا" recited as "مثل" is not.
    const heard = IKHLAS.replace("كفوا", "مثل");
    const result = statuses(IKHLAS, heard);
    expect(result.filter((s) => s === "wrong")).toHaveLength(1);
    expect(result[13]).toBe("wrong");
  });

  test("marks a skipped word", () => {
    const result = statuses(IKHLAS, IKHLAS.replace("الصمد ", ""));
    expect(result[5]).toBe("skipped");
    expect(result.filter((s) => s !== "correct")).toHaveLength(1);
  });

  test("tolerates repeats and self-corrections", () => {
    const heard =
      "قل هو الله احد الله الصمد لم يلد لم يلد ولم يولد ولم يكن له كفوا احد";
    expect(statuses(IKHLAS, heard).every((s) => s === "correct")).toBe(true);
  });

  test("ignores a ta'awwudh and basmala before the surah", () => {
    const heard = `اعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم ${IKHLAS}`;
    expect(statuses(IKHLAS, heard).every((s) => s === "correct")).toBe(true);
  });

  test("pairs a two-word imla'i spelling with either split", () => {
    const words = surahWords(load(2), 21, 21);
    const forms = expectedForms(words);
    expect(matchForm(words[0]?.imlaei ?? "")).toBe("ياايها");
    const asTwo = alignWords(forms, tokenize("يا ايها الناس اعبدوا ربكم"));
    const asOne = alignWords(forms, tokenize("ياايها الناس اعبدوا ربكم"));
    for (const a of [asTwo, asOne]) {
      expect(a.matched).toBe(4);
      expect(a.results.every((r) => r.status === "correct")).toBe(true);
    }
  });

  test("two expected words heard as one still count", () => {
    expect(statuses("ولم يكن", "ولميكن")).toEqual(["correct", "correct"]);
  });

  test("stops early on partial speech unless complete", () => {
    const partial = alignWords(tokenize(IKHLAS), tokenize("قل هو الله احد"));
    expect(partial.matched).toBe(4);
    // "الله" and "احد" recur later in the surah, so use an opening that cannot be misplaced.
    const complete = alignWords(tokenize(IKHLAS), tokenize("قل هو"), {
      complete: true,
    });
    expect(complete.results.slice(2).every((r) => r.status === "skipped")).toBe(
      true,
    );
  });

  test("handles Ayat al-Kursi with a mistake and a skip", () => {
    const words = surahWords(load(2), 255, 255);
    const forms = expectedForms(words);
    const heard = forms
      .map((f) => f)
      .filter((_, i) => i !== 9) // skip "سنة"
      .map((f) => (f === "القيوم" ? "القدوس" : f)) // wrong word
      .join(" ");
    const result = alignWords(forms, tokenize(heard), { complete: true });
    expect(result.results[6]?.status).toBe("wrong");
    expect(result.results[6]?.heard).toBe("القدوس");
    expect(result.results[9]?.status).toBe("skipped");
    expect(result.results.filter((r) => r.status === "correct")).toHaveLength(
      forms.length - 2,
    );
  });
});

describe("hifz session", () => {
  const words = surahWords(load(112), 1, 4);
  const forms = expectedForms(words);

  test("settles words segment by segment and finishes at the end", () => {
    let session = createSession(words.length);
    session = applyFinal(session, forms, "قل هو الله احد").session;
    expect(session.cursor).toBe(4);
    session = applyFinal(session, forms, "الله الصمد لم يلد ولم يولد").session;
    session = applyFinal(session, forms, "ولم يكن له كفوا احد").session;
    expect(isFinished(session)).toBe(true);
    expect(summarize(words, session).accuracy).toBe(100);
  });

  test("a wrong word at the end of a segment is settled by the next one", () => {
    let session = createSession(words.length);
    const first = applyFinal(session, forms, "قل هو الله احد الله الفرد");
    session = first.session;
    expect(first.newMistakes).toBe(0);
    expect(session.carry).toEqual(["الفرد"]);
    const second = applyFinal(session, forms, "لم يلد ولم يولد");
    expect(second.newMistakes).toBe(1);
    expect(second.session.results[5]).toEqual({
      status: "wrong",
      heard: "الفرد",
    });
  });

  test("interim speech only reveals correct words", () => {
    const session = createSession(words.length);
    expect(previewInterim(session, forms, "قل هو الملك")).toEqual([0, 1]);
  });

  test("a mistaken last word is settled when recitation stops", () => {
    let session = createSession(words.length);
    session = applyFinal(
      session,
      forms,
      IKHLAS.replace(/احد$/, "واحد واحد"),
    ).session;
    session = finishSession(session, forms);
    expect(isFinished(session)).toBe(true);
  });

  test("summary lists mistakes by ayah and only ayat recited to the end", () => {
    let session = createSession(words.length);
    session = applyFinal(
      session,
      forms,
      "قل هو الله احد الله لم يلد ولم",
    ).session;
    session = finishSession(session, forms);
    const summary = summarize(words, session);
    expect(summary.skipped).toBe(1);
    expect(summary.mistakesByAyah).toHaveLength(1);
    expect(summary.mistakesByAyah[0]?.ayah).toBe(2);
    expect(summary.firstMistake?.id).toBe("112:2:2");
    expect(summary.unreached).toBeGreaterThan(0);
    expect(summary.ayahOutcomes).toEqual([
      { ayah: 1, clean: true },
      { ayah: 2, clean: false },
    ]);
  });
});

describe("quran snapshot", () => {
  test("has every surah with the right ayah count", () => {
    expect(SURAHS).toHaveLength(114);
    for (const id of [1, 2, 9, 112, 114]) {
      expect(load(id).ayahs).toHaveLength(SURAHS[id - 1]?.ayahs ?? -1);
    }
  });

  test("word ids are surah:ayah:position", () => {
    const words = surahWords(load(2), 255, 256);
    expect(words[0]?.id).toBe("2:255:1");
    expect(words.at(-1)?.ayahEnd).toBe(true);
    expect(words.every((w) => w.page > 0 && w.line > 0)).toBe(true);
  });
});

describe("hifz progress", () => {
  const AT = "2026-10-28T09:00:00.000Z";

  test("an ayah becomes memorised after two clean recitations", () => {
    let record = recordOutcomes({}, 112, [{ ayah: 1, clean: true }], AT);
    expect(ayahStrength(record["112:1"])).toBe("learning");
    record = recordOutcomes(record, 112, [{ ayah: 1, clean: true }], AT);
    expect(ayahStrength(record["112:1"])).toBe("memorised");
  });

  test("a mistake marks the ayah weak until it is recited cleanly again", () => {
    let record = recordOutcomes({}, 112, [{ ayah: 2, clean: true }], AT);
    record = recordOutcomes(record, 112, [{ ayah: 2, clean: true }], AT);
    record = recordOutcomes(record, 112, [{ ayah: 2, clean: false }], AT);
    expect(record["112:2"]).toEqual({
      clean: 2,
      mistakes: 1,
      lastClean: false,
      lastAt: AT,
    });
    expect(ayahStrength(record["112:2"])).toBe("weak");
  });

  test("lists every ayah of a surah, unrecited ones as new", () => {
    const record = recordOutcomes({}, 112, [{ ayah: 3, clean: false }], AT);
    expect(surahStrengths(record, 112, 4)).toEqual([
      "new",
      "new",
      "weak",
      "new",
    ]);
  });
});

describe("disconnected letters (muqatta'at)", () => {
  function recite(surah: number, from: number, to: number, heard: string) {
    const words = surahWords(load(surah), from, to);
    return alignWords(expectedForms(words), tokenize(heard), { complete: true })
      .results;
  }

  test("are accepted when recited by letter name", () => {
    expect(recite(2, 1, 1, "الف لام ميم")[0]?.status).toBe("correct");
    expect(recite(19, 1, 1, "كاف ها يا عين صاد")[0]?.status).toBe("correct");
    expect(
      recite(36, 1, 2, "يا سين والقران الحكيم").map((r) => r.status),
    ).toEqual(["correct", "correct", "correct"]);
    expect(recite(42, 1, 2, "حا ميم عين سين قاف").map((r) => r.status)).toEqual(
      ["correct", "correct"],
    );
  });

  test("are still accepted as their bare skeleton", () => {
    expect(recite(2, 1, 1, "الم")[0]?.status).toBe("correct");
  });

  test("the same skeleton as an ordinary word still matches plainly", () => {
    expect(
      recite(105, 1, 1, "الم تر كيف فعل ربك باصحاب الفيل").every(
        (r) => r.status === "correct",
      ),
    ).toBe(true);
  });

  test("a three-word imla'i spelling matches", () => {
    const words = surahWords(load(20), 94, 94);
    const results = alignWords(
      expectedForms(words),
      tokenize("قال يا ابن ام لا تاخذ بلحيتي"),
    ).results;
    expect(results.slice(0, 3).map((r) => r.status)).toEqual([
      "correct",
      "correct",
      "correct",
    ]);
  });

  test("the id list matches every opening letter group in the snapshot", () => {
    const found = new Set(["20:1:1"]); // طه carries no maddah sign in this script
    for (let surah = 1; surah <= 114; surah++) {
      for (const word of surahWords(load(surah), 1, 286)) {
        if (
          /\u0653/.test(word.uthmani) &&
          !/[\u064B-\u0652]/.test(word.uthmani)
        ) {
          found.add(word.id);
        }
      }
    }
    expect([...found].sort()).toEqual([...MUQATTAAT_IDS].sort());
  });
});
describe("recitation safeguards", () => {
  test("alignment tolerates recognition errors without giving them credit", () => {
    expect(statuses("لم يلد ولم يولد", "لم يلد ولم يلد")).toEqual([
      "correct",
      "correct",
      "correct",
      "wrong",
    ]);
    expect(statuses("مالك يوم الدين", "ملك يوم الدين")).toEqual([
      "wrong",
      "correct",
      "correct",
    ]);
    expect(statuses("الرحمن الرحيم", "الرحيم الرحيم")).toEqual([
      "wrong",
      "correct",
    ]);
  });
  test("a short word cannot disappear inside a fuzzy split", () => {
    expect(statuses("الله هو", "الله")).toEqual(["correct", "skipped"]);
  });
  test("punctuation separates recognized words", () =>
    expect(tokenize("قل،هو الله")).toEqual(["قل", "هو", "الله"]));
  test("stopping after an unrelated word does not mark the rest skipped", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const partial = applyFinal(
      createSession(words.length),
      forms,
      "قل خطأ",
    ).session;
    const result = summarize(words, finishSession(partial, forms));
    expect(result.unreached).toBeGreaterThanOrEqual(2);
    expect(result.ayahOutcomes).toEqual([]);
  });
});
test("a new word inside a phrase is inserted between words while a repetition is harmless", () => {
  const expected = tokenize("قل هو الله احد");
  const added = alignWords(expected, tokenize("قل هو رب الله احد"), {
    complete: true,
  });
  expect(added.matched).toBe(4);
  expect(added.results.map((r) => r.status)).toEqual([
    "correct",
    "correct",
    "correct",
    "correct",
  ]);
  expect(added.insertions).toEqual([{ before: 2, heard: "رب", kind: "added" }]);

  const repeated = alignWords(expected, tokenize("قل هو هو الله احد"), {
    complete: true,
  });
  expect(repeated.results.map((r) => r.status)).toEqual([
    "correct",
    "correct",
    "correct",
    "correct",
  ]);
  expect(repeated.insertions).toEqual([
    { before: 2, heard: "هو", kind: "repeated" },
  ]);
});
test("all 114 surahs have complete ayat and usable recognition targets", () => {
  for (const { id, ayahs } of SURAHS) {
    const file = load(id);
    expect(file.ayahs).toHaveLength(ayahs);
    const words = surahWords(file, 1, ayahs);
    expect(words.filter((w) => w.ayahEnd)).toHaveLength(ayahs);
    expect(words.filter((w) => !matchForm(w.imlaei)).map((w) => w.id)).toEqual(
      [],
    );
  }
});

describe("word insertions and repetitions", () => {
  const words = surahWords(load(112), 1, 1);
  const forms = expectedForms(words);

  test("an added word between expected words leaves both neighbours correct", () => {
    const alignment = alignWords(forms, tokenize("قل هو رب الله احد"), {
      complete: true,
    });
    expect(alignment.matched).toBe(4);
    expect(alignment.consumed).toBe(5);
    expect(alignment.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "correct", heard: "هو" },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);
    expect(alignment.insertions).toEqual([
      { before: 2, heard: "رب", kind: "added" },
    ]);

    const applied = applyFinal(
      createSession(words.length),
      forms,
      "قل هو رب الله احد",
    );
    expect(applied.newMistakes).toBe(1);
    expect(applied.session.cursor).toBe(4);
    expect(applied.session.insertions).toEqual([
      { before: 2, heard: "رب", kind: "added" },
    ]);
    const summary = summarize(words, applied.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 4,
      reached: 4,
      unreached: 0,
      accuracy: 100,
      firstPassCorrect: 4,
      added: 1,
      repeated: 0,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
    expect(summary.mistakesByAyah).toEqual([]);
    expect(summary.insertions).toEqual([
      {
        afterWordId: "112:1:2",
        beforeWordId: "112:1:3",
        beforeIndex: 2,
        ayah: 1,
        heard: "رب",
        kind: "added",
      },
    ]);
  });

  test("a repeated word is a harmless insertion with no alert or duplicate credit", () => {
    const alignment = alignWords(forms, tokenize("قل هو هو الله احد"), {
      complete: true,
    });
    expect(alignment.matched).toBe(4);
    expect(alignment.consumed).toBe(5);
    expect(alignment.results.map((r) => r.status)).toEqual([
      "correct",
      "correct",
      "correct",
      "correct",
    ]);
    expect(alignment.insertions).toEqual([
      { before: 2, heard: "هو", kind: "repeated" },
    ]);

    const applied = applyFinal(
      createSession(words.length),
      forms,
      "قل هو هو الله احد",
    );
    expect(applied.newMistakes).toBe(0);
    expect(applied.session.cursor).toBe(4);
    const summary = summarize(words, applied.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 4,
      reached: 4,
      unreached: 0,
      accuracy: 100,
      firstPassCorrect: 4,
      added: 0,
      repeated: 1,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
    expect(summary.mistakesByAyah).toEqual([]);
    expect(summary.insertions).toEqual([
      {
        afterWordId: "112:1:2",
        beforeWordId: "112:1:3",
        beforeIndex: 2,
        ayah: 1,
        heard: "هو",
        kind: "repeated",
      },
    ]);
  });

  test("words spoken after the passage end are recorded before the end gap", () => {
    const alignment = alignWords(forms, tokenize("قل هو الله احد تمام"), {
      complete: true,
    });
    expect(alignment.matched).toBe(4);
    expect(alignment.consumed).toBe(5);
    expect(alignment.results.every((r) => r.status === "correct")).toBe(true);
    expect(alignment.insertions).toEqual([
      { before: 4, heard: "تمام", kind: "added" },
    ]);

    const applied = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله احد تمام",
    );
    expect(applied.newMistakes).toBe(1);
    expect(isFinished(applied.session)).toBe(true);
    const summary = summarize(words, applied.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      added: 1,
      repeated: 0,
      unreached: 0,
      firstPassCorrect: 4,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
    expect(summary.insertions).toEqual([
      {
        afterWordId: "112:1:4",
        beforeWordId: null,
        beforeIndex: 4,
        ayah: 1,
        heard: "تمام",
        kind: "added",
      },
    ]);
  });
});

describe("skip confirmation and partial finish", () => {
  const words = surahWords(load(112), 1, 1);
  const forms = expectedForms(words);

  test("confirms a single skipped word only once the next words arrive", () => {
    const complete = alignWords(forms, tokenize("قل الله احد"), {
      complete: true,
    });
    expect(complete.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "skipped", heard: null },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);

    const partial = applyFinal(createSession(words.length), forms, "قل الله");
    expect(partial.newMistakes).toBe(0);
    expect(partial.session.cursor).toBe(1);
    expect(partial.session.carry).toEqual(["الله"]);
    expect(partial.session.results[0]).toEqual({
      status: "correct",
      heard: "قل",
    });
    expect(partial.session.results.slice(1).every((r) => r === undefined)).toBe(
      true,
    );
    expect(partial.session.insertions).toEqual([]);

    const confirmed = applyFinal(partial.session, forms, "احد");
    expect(confirmed.newMistakes).toBe(1);
    expect(confirmed.session.cursor).toBe(4);
    expect(confirmed.session.carry).toEqual([]);
    expect(confirmed.session.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "skipped", heard: null },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);
    const summary = summarize(words, confirmed.session);
    expect(summary).toMatchObject({
      correct: 3,
      wrong: 0,
      skipped: 1,
      uncertain: 0,
      total: 4,
      reached: 4,
      unreached: 0,
      accuracy: 75,
      firstPassCorrect: 3,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
    expect(summary.mistakesByAyah).toHaveLength(1);
    expect(summary.mistakesByAyah[0]?.ayah).toBe(1);
    expect(summary.mistakesByAyah[0]?.mistakes[0]).toMatchObject({
      status: "skipped",
      heard: null,
      outcome: "skipped",
      errorType: "skipped",
    });
    expect(summary.mistakesByAyah[0]?.mistakes[0]?.word.id).toBe("112:1:2");
    expect(summary.firstMistake?.id).toBe("112:1:2");
  });

  test("finishing after the partial skip confirms it and leaves the tail unreached", () => {
    const partial = applyFinal(createSession(words.length), forms, "قل الله");
    const finished = finishSession(partial.session, forms);
    expect(finished.cursor).toBe(3);
    expect(finished.carry).toEqual([]);
    expect(finished.results[2]).toEqual({
      status: "correct",
      heard: "الله",
    });
    expect(finished.results[3]).toBeUndefined();
    const summary = summarize(words, finished);
    expect(summary).toMatchObject({
      correct: 2,
      wrong: 0,
      skipped: 1,
      reached: 3,
      unreached: 1,
      ayahOutcomes: [],
    });
  });

  test("finishing a clean partial recitation never charges the remaining tail as skipped", () => {
    const partial = applyFinal(createSession(words.length), forms, "قل هو");
    expect(partial.session.cursor).toBe(2);
    const finished = finishSession(partial.session, forms);
    expect(finished.cursor).toBe(2);
    expect(finished.carry).toEqual([]);
    expect(finished.results.slice(2).every((r) => r === undefined)).toBe(true);
    const summary = summarize(words, finished);
    expect(summary).toMatchObject({
      correct: 2,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 4,
      reached: 2,
      unreached: 2,
      ayahOutcomes: [],
    });
  });
});

describe("self-correction and final substitutions", () => {
  test("reconciles a self-correction across windows as one corrected event", () => {
    const words = surahWords(load(112), 1, 4);
    const forms = expectedForms(words);
    const first = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله واحد",
    );
    expect(first.newMistakes).toBe(0);
    expect(first.session.cursor).toBe(3);
    expect(first.session.carry).toEqual(["واحد"]);
    expect(first.session.results.slice(3).every((r) => r === undefined)).toBe(
      true,
    );
    expect(first.session.insertions).toEqual([]);

    const second = applyFinal(first.session, forms, "احد");
    expect(second.newMistakes).toBe(0);
    expect(second.newUncertain).toBe(0);
    expect(second.session.cursor).toBe(4);
    expect(second.session.carry).toEqual([]);
    expect(second.session.results[3]).toEqual({
      status: "correct",
      heard: "احد",
      outcome: "self-corrected",
      corrected: true,
    });
    expect(second.session.insertions).toEqual([
      { before: 3, heard: "واحد", kind: "self-corrected" },
    ]);

    const continued = applyFinal(
      second.session,
      forms,
      "الله الصمد لم يلد ولم يولد ولم يكن له كفوا احد",
    );
    expect(continued.newMistakes).toBe(0);
    expect(continued.session.cursor).toBe(15);
    expect(isFinished(continued.session)).toBe(true);
    expect(continued.session.insertions).toEqual([
      { before: 3, heard: "واحد", kind: "self-corrected" },
    ]);
    const summary = summarize(words, continued.session);
    expect(summary).toMatchObject({
      correct: 15,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 15,
      reached: 15,
      unreached: 0,
      accuracy: 100,
      firstPassCorrect: 14,
      added: 0,
      repeated: 0,
      selfCorrected: 1,
    });
    expect(summary.ayahOutcomes).toEqual([
      { ayah: 1, clean: true },
      { ayah: 2, clean: true },
      { ayah: 3, clean: true },
      { ayah: 4, clean: true },
    ]);
    expect(summary.mistakesByAyah).toEqual([]);
    expect(summary.insertions).toEqual([
      {
        afterWordId: "112:1:3",
        beforeWordId: "112:1:4",
        beforeIndex: 3,
        ayah: 1,
        heard: "واحد",
        kind: "self-corrected",
      },
    ]);
  });

  test("reconciles a self-correction inside one segment the same way", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const applied = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله واحد احد",
    );
    expect(applied.newMistakes).toBe(0);
    expect(applied.session.cursor).toBe(4);
    expect(applied.session.results[3]).toEqual({
      status: "correct",
      heard: "احد",
      outcome: "self-corrected",
      corrected: true,
    });
    expect(applied.session.insertions).toEqual([
      { before: 3, heard: "واحد", kind: "self-corrected" },
    ]);
    const summary = summarize(words, applied.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      selfCorrected: 1,
      added: 0,
      repeated: 0,
      firstPassCorrect: 3,
      accuracy: 100,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
    expect(summary.mistakesByAyah).toEqual([]);
  });

  test("settles a final substitution when Finish arrives immediately", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const beforeFinish = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله واحد",
    );
    expect(beforeFinish.newMistakes).toBe(0);
    expect(beforeFinish.session.cursor).toBe(3);
    expect(beforeFinish.session.carry).toEqual(["واحد"]);
    expect(beforeFinish.session.results[3]).toBeUndefined();

    const finished = finishSession(beforeFinish.session, forms);
    expect(finished.cursor).toBe(4);
    expect(isFinished(finished)).toBe(true);
    expect(finished.carry).toEqual([]);
    expect(finished.results[3]).toEqual({
      status: "wrong",
      heard: "واحد",
    });
    const summary = summarize(words, finished);
    expect(summary).toMatchObject({
      correct: 3,
      wrong: 1,
      skipped: 0,
      uncertain: 0,
      total: 4,
      reached: 4,
      unreached: 0,
      accuracy: 75,
      firstPassCorrect: 3,
      selfCorrected: 0,
      added: 0,
      repeated: 0,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
    expect(summary.mistakesByAyah[0]?.mistakes[0]).toMatchObject({
      status: "wrong",
      heard: "واحد",
      outcome: "substituted",
      errorType: "substituted",
    });
    expect(summary.firstMistake?.id).toBe("112:1:4");

    const fullWords = surahWords(load(112), 1, 4);
    const fullForms = expectedForms(fullWords);
    const fullBefore = applyFinal(
      createSession(fullWords.length),
      fullForms,
      "قل هو الله واحد",
    );
    const fullFinished = finishSession(fullBefore.session, fullForms);
    expect(fullFinished.cursor).toBe(4);
    expect(fullFinished.results[3]).toEqual({
      status: "wrong",
      heard: "واحد",
    });
    const fullSummary = summarize(fullWords, fullFinished);
    expect(fullSummary).toMatchObject({
      correct: 3,
      wrong: 1,
      skipped: 0,
      unreached: 11,
      accuracy: 75,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
  });
});

describe("ambiguity, repeats and jumps", () => {
  test("does not latch a repeated Ar-Rahman refrain onto a later duplicate", () => {
    for (const [from, to] of [
      [47, 49],
      [63, 65],
    ] as const) {
      const words = surahWords(load(55), from, to);
      const forms = expectedForms(words);
      const refrain = heardAyah(words, from);
      const first = applyFinal(createSession(words.length), forms, refrain);
      const refrainWords = words.filter((word) => word.ayah === from).length;
      expect(first.newMistakes).toBe(0);
      expect(first.session.cursor).toBe(refrainWords);

      const repeated = applyFinal(first.session, forms, refrain);
      expect(repeated.newMistakes).toBe(0);
      expect(repeated.session.cursor).toBe(refrainWords);
      expect(repeated.session.carry).toEqual([]);
      const inserted = repeated.session.insertions.slice(
        first.session.insertions.length,
      );
      expect(
        inserted.every(
          (ins) => ins.kind === "repeated" && ins.before === refrainWords,
        ),
      ).toBe(true);
      expect(inserted.map((ins) => ins.heard)).toEqual(tokenize(refrain));

      let session = repeated.session;
      for (let ayah = from + 1; ayah <= to; ayah++) {
        const applied = applyFinal(session, forms, heardAyah(words, ayah));
        expect(applied.newMistakes).toBe(0);
        session = applied.session;
      }
      expect(session.cursor).toBe(words.length);
      expect(isFinished(session)).toBe(true);
      const summary = summarize(words, finishSession(session, forms));
      expect(summary).toMatchObject({
        correct: words.length,
        wrong: 0,
        skipped: 0,
        uncertain: 0,
        added: 0,
        repeated: 4,
        unreached: 0,
        accuracy: 100,
        firstPassCorrect: words.length,
      });
      expect(summary.ayahOutcomes).toEqual(
        [from, from + 1, to].map((ayah) => ({ ayah, clean: true })),
      );
    }
  });

  test("keeps the last reliable position when speech jumps to another ayah", () => {
    const words = surahWords(load(112), 1, 4);
    const forms = expectedForms(words);
    const first = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله احد",
    );
    expect(first.session.cursor).toBe(4);

    const jump = applyFinal(first.session, forms, "ولم يكن له كفوا احد");
    expect(jump.session.cursor).toBe(4);
    expect(jump.newMistakes).toBe(0);
    expect(jump.session.carry).toEqual(tokenize("ولم يكن له كفوا احد"));
    expect(jump.session.results.slice(4).every((r) => r === undefined)).toBe(
      true,
    );
    expect(jump.session.insertions).toEqual([]);
    const summary = summarize(words, jump.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 15,
      reached: 4,
      unreached: 11,
    });
    expect(summary.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);
    expect(alignWords(forms, tokenize("ولم يكن له كفوا احد")).matched).toBe(0);
  });

  test("absorbs restarts and overlapping boundary words without double credit or alerts", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const pause = applyFinal(createSession(words.length), forms, "قل هو");
    expect(pause.session.cursor).toBe(2);

    const restart = applyFinal(pause.session, forms, "قل هو الله احد");
    expect(restart.session.cursor).toBe(4);
    expect(restart.newMistakes).toBe(0);
    expect(restart.session.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "correct", heard: "هو" },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);
    expect(restart.session.insertions).toEqual([
      { before: 2, heard: "قل", kind: "repeated" },
      { before: 2, heard: "هو", kind: "repeated" },
    ]);
    expect(summarize(words, restart.session)).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      added: 0,
      repeated: 2,
      unreached: 0,
      firstPassCorrect: 4,
      accuracy: 100,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });

    const mid = applyFinal(createSession(words.length), forms, "قل هو الله");
    expect(mid.session.cursor).toBe(3);
    const overlap = applyFinal(mid.session, forms, "الله احد");
    expect(overlap.session.cursor).toBe(4);
    expect(overlap.newMistakes).toBe(0);
    expect(overlap.session.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "correct", heard: "هو" },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);
    expect(overlap.session.insertions).toEqual([
      { before: 3, heard: "الله", kind: "repeated" },
    ]);
    const overlapSummary = summarize(words, overlap.session);
    expect(overlapSummary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      total: 4,
      reached: 4,
      unreached: 0,
      added: 0,
      repeated: 1,
      firstPassCorrect: 4,
      accuracy: 100,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
  });

  test("follows Ayat al-Kursi across segments with a measured mistake and skip", () => {
    const words = surahWords(load(2), 255, 255);
    const forms = expectedForms(words);
    const spoken = forms
      .map((form, index) => {
        if (index === 9) return null;
        if (index === 6) return "القدوس";
        return typeof form === "string" ? form : (form[0] ?? "");
      })
      .filter((token): token is string => token !== null);
    let session = createSession(words.length);
    let mistakes = 0;
    for (let start = 0; start < spoken.length; start += 8) {
      const applied = applyFinal(
        session,
        forms,
        spoken.slice(start, start + 8).join(" "),
      );
      mistakes += applied.newMistakes;
      session = applied.session;
    }
    expect(mistakes).toBe(2);
    expect(session.cursor).toBe(50);
    expect(isFinished(session)).toBe(true);
    const summary = summarize(words, session);
    expect(summary).toMatchObject({
      correct: 48,
      wrong: 1,
      skipped: 1,
      uncertain: 0,
      total: 50,
      reached: 50,
      unreached: 0,
      accuracy: 96,
      firstPassCorrect: 48,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 255, clean: false }],
    });
    expect(summary.firstMistake?.id).toBe("2:255:7");
    expect(summary.mistakesByAyah[0]?.mistakes.map((m) => m.status)).toEqual([
      "wrong",
      "skipped",
    ]);
  });

  test("unrelated audio does not invent matches or settle a skip", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const noise = applyFinal(createSession(words.length), forms, "خطأ");
    expect(noise.newMistakes).toBe(0);
    expect(noise.session.cursor).toBe(0);
    expect(noise.session.results.every((r) => r === undefined)).toBe(true);
    const stopped = finishSession(noise.session, forms);
    const summary = summarize(words, stopped);
    expect(summary).toMatchObject({
      correct: 0,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 4,
      reached: 0,
      unreached: 4,
      accuracy: 0,
      firstPassCorrect: 0,
      added: 1,
      ayahOutcomes: [],
    });
  });
});

describe("low-confidence audio", () => {
  const words = surahWords(load(112), 1, 4);
  const forms = expectedForms(words);
  const restText = "الله الصمد لم يلد ولم يولد ولم يكن له كفوا احد";

  test("marks low-confidence matches uncertain and invites a repeat", () => {
    const low = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله احد",
      { confidence: 0.2 },
    );
    expect(low.newMistakes).toBe(0);
    expect(low.newUncertain).toBe(4);
    expect(low.session.cursor).toBe(4);
    expect(low.session.carry).toEqual([]);
    expect(low.session.insertions).toEqual([]);
    expect(low.session.results.slice(0, 4)).toEqual([
      {
        status: "uncertain",
        heard: "قل",
        outcome: "uncertain",
        confidence: 0.2,
      },
      {
        status: "uncertain",
        heard: "هو",
        outcome: "uncertain",
        confidence: 0.2,
      },
      {
        status: "uncertain",
        heard: "الله",
        outcome: "uncertain",
        confidence: 0.2,
      },
      {
        status: "uncertain",
        heard: "احد",
        outcome: "uncertain",
        confidence: 0.2,
      },
    ]);
    expect(low.session.results.slice(4).every((r) => r === undefined)).toBe(
      true,
    );

    const partial = summarize(words, low.session);
    expect(partial).toMatchObject({
      correct: 0,
      wrong: 0,
      skipped: 0,
      uncertain: 4,
      total: 15,
      reached: 4,
      unreached: 11,
      accuracy: 0,
      firstPassCorrect: 0,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 1, clean: false }],
    });
    expect(partial.firstMistake?.id).toBe("112:1:1");
    expect(partial.mistakesByAyah).toHaveLength(1);
    expect(partial.mistakesByAyah[0]?.mistakes.map((m) => m.status)).toEqual([
      "uncertain",
      "uncertain",
      "uncertain",
      "uncertain",
    ]);

    const continued = applyFinal(low.session, forms, restText);
    expect(continued.newMistakes).toBe(0);
    expect(continued.newUncertain).toBe(0);
    expect(continued.session.cursor).toBe(15);
    const summary = summarize(words, continued.session);
    expect(summary).toMatchObject({
      correct: 11,
      wrong: 0,
      skipped: 0,
      uncertain: 4,
      total: 15,
      reached: 15,
      unreached: 0,
      accuracy: 73,
      firstPassCorrect: 11,
    });
    expect(summary.ayahOutcomes).toEqual([
      { ayah: 1, clean: false },
      { ayah: 2, clean: true },
      { ayah: 3, clean: true },
      { ayah: 4, clean: true },
    ]);
  });

  test("audio at or above the confidence threshold settles normally", () => {
    const atThreshold = applyFinal(
      createSession(words.length),
      forms,
      "قل هو الله احد",
      { confidence: CONFIDENCE_THRESHOLD },
    );
    expect(atThreshold.newMistakes).toBe(0);
    expect(atThreshold.newUncertain).toBe(0);
    expect(atThreshold.session.results[0]).toEqual({
      status: "correct",
      heard: "قل",
    });

    const clear = applyFinal(createSession(words.length), forms, "قل هو", {
      confidence: 0.9,
    });
    expect(clear.newMistakes).toBe(0);
    expect(clear.newUncertain).toBe(0);
    expect(clear.session.results[0]?.status).toBe("correct");
  });
});

describe("basmala, optional intros, split words and muqatta'at in a session", () => {
  test("counts the basmala as the opening ayah of Al-Fatihah", () => {
    const words = surahWords(load(1), 1, 7);
    const forms = expectedForms(words);
    const fresh = createSession(words.length);
    expect(previewInterim(fresh, forms, "بسم الله الرحمن الرحيم")).toEqual([
      0, 1, 2, 3,
    ]);

    const direct = applyFinal(fresh, forms, "بسم الله الرحمن الرحيم");
    expect(direct.newMistakes).toBe(0);
    expect(direct.newUncertain).toBe(0);
    expect(direct.session.cursor).toBe(4);
    expect(words[direct.session.cursor]?.id).toBe("1:2:1");
    expect(direct.session.results.slice(0, 4).map((r) => r?.status)).toEqual([
      "correct",
      "correct",
      "correct",
      "correct",
    ]);
    expect(direct.session.insertions).toEqual([]);
    expect(summarize(words, direct.session)).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 29,
      reached: 4,
      unreached: 25,
      accuracy: 100,
      firstPassCorrect: 4,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });

    const intro = applyFinal(
      createSession(words.length),
      forms,
      "اعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم",
    );
    expect(intro.newMistakes).toBe(0);
    expect(intro.session.cursor).toBe(4);
    expect(intro.session.insertions).toEqual([]);
    expect(summarize(words, intro.session)).toMatchObject({
      correct: 4,
      total: 29,
      reached: 4,
      unreached: 25,
      accuracy: 100,
      firstPassCorrect: 4,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
  });

  test("ignores optional ta'awwudh and basmala before a later passage", () => {
    const words = surahWords(load(112), 1, 1);
    const forms = expectedForms(words);
    const applied = applyFinal(
      createSession(words.length),
      forms,
      "اعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم قل هو الله احد",
    );
    expect(applied.newMistakes).toBe(0);
    expect(applied.session.cursor).toBe(4);
    expect(applied.session.results).toEqual([
      { status: "correct", heard: "قل" },
      { status: "correct", heard: "هو" },
      { status: "correct", heard: "الله" },
      { status: "correct", heard: "احد" },
    ]);
    expect(applied.session.insertions).toEqual([]);
    expect(summarize(words, applied.session)).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
  });

  test("accepts muqatta'at letter names and split or joined imla'i words", () => {
    const muqattaatWords = surahWords(load(2), 1, 1);
    const muqattaatForms = expectedForms(muqattaatWords);
    const letterNames = applyFinal(
      createSession(muqattaatWords.length),
      muqattaatForms,
      "الف لام ميم",
    );
    expect(letterNames.newMistakes).toBe(0);
    expect(letterNames.session.cursor).toBe(1);
    expect(letterNames.session.results).toEqual([
      { status: "correct", heard: "الف لام ميم" },
    ]);
    expect(summarize(muqattaatWords, letterNames.session)).toMatchObject({
      correct: 1,
      wrong: 0,
      total: 1,
      reached: 1,
      unreached: 0,
      accuracy: 100,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });

    const bare = applyFinal(
      createSession(muqattaatWords.length),
      muqattaatForms,
      "الم",
    );
    expect(bare.session.results).toEqual([{ status: "correct", heard: "الم" }]);

    const words = surahWords(load(2), 21, 21);
    const forms = expectedForms(words);
    const split = applyFinal(
      createSession(words.length),
      forms,
      "يا ايها الناس اعبدوا ربكم",
    );
    const joined = applyFinal(
      createSession(words.length),
      forms,
      "ياايها الناس اعبدوا ربكم",
    );
    for (const applied of [split, joined]) {
      expect(applied.newMistakes).toBe(0);
      expect(applied.session.cursor).toBe(4);
      expect(applied.session.results.slice(0, 4).map((r) => r?.status)).toEqual(
        ["correct", "correct", "correct", "correct"],
      );
      expect(applied.session.insertions).toEqual([]);
    }
    expect(split.session.results[0]).toEqual({
      status: "correct",
      heard: "يا ايها",
    });
    expect(joined.session.results[0]).toEqual({
      status: "correct",
      heard: "ياايها",
    });
  });
});

describe("Al-Fatihah progress and partial runs", () => {
  test("settles Al-Fatihah 1:1-7 continuously with progress after each ayah", () => {
    const words = surahWords(load(1), 1, 7);
    const forms = expectedForms(words);
    const heard = tokenize(FATIHA);
    expect(heard).toHaveLength(29);
    let session = createSession(words.length);
    const cursors: number[] = [];
    let offset = 0;
    for (let ayah = 1; ayah <= 7; ayah++) {
      const count = words.filter((word) => word.ayah === ayah).length;
      const segment = heard.slice(offset, offset + count).join(" ");
      expect(previewInterim(session, forms, segment)).toEqual(
        Array.from({ length: count }, (_, index) => offset + index),
      );
      const applied = applyFinal(session, forms, segment);
      expect(applied.newMistakes).toBe(0);
      expect(applied.newUncertain).toBe(0);
      session = applied.session;
      offset += count;
      cursors.push(session.cursor);
    }
    expect(offset).toBe(29);
    expect(cursors).toEqual([4, 8, 10, 13, 17, 20, 29]);
    expect(isFinished(session)).toBe(true);
    const summary = summarize(words, session);
    expect(summary).toMatchObject({
      correct: 29,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 29,
      reached: 29,
      unreached: 0,
      accuracy: 100,
      firstPassCorrect: 29,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      mistakesByAyah: [],
      firstMistake: null,
    });
    expect(summary.ayahOutcomes).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((ayah) => ({ ayah, clean: true })),
    );
    expect(summary.insertions).toEqual([]);
  });

  test("a separate run stopping after 1:1 leaves 25 words unreached and one clean ayah", () => {
    const words = surahWords(load(1), 1, 7);
    const forms = expectedForms(words);
    const applied = applyFinal(
      createSession(words.length),
      forms,
      "بسم الله الرحمن الرحيم",
    );
    expect(applied.newMistakes).toBe(0);
    expect(applied.session.cursor).toBe(4);
    const summary = summarize(words, applied.session);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 0,
      skipped: 0,
      uncertain: 0,
      total: 29,
      reached: 4,
      unreached: 25,
      accuracy: 100,
      firstPassCorrect: 4,
      added: 0,
      repeated: 0,
      selfCorrected: 0,
      mistakesByAyah: [],
      firstMistake: null,
      ayahOutcomes: [{ ayah: 1, clean: true }],
    });
    const finished = finishSession(applied.session, forms);
    expect(finished.cursor).toBe(4);
    expect(summarize(words, finished)).toEqual(summary);
  });
});
