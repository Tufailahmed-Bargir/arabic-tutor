import { describe, expect, test } from "bun:test";

import { editSessionWord, undoSessionWordEdit } from "./summary-edit";
import type { HifzSession, WordResult } from "./session";
import { summarize } from "./session";
import type { QuranWord } from "./types";

function word(ayah: number, position: number): QuranWord {
  return {
    id: `1:${ayah}:${position}`,
    surah: 1,
    ayah,
    position,
    uthmani: `كلمة${position}`,
    imlaei: `كلمة${position}`,
    page: 1,
    line: 1,
    ayahEnd: position === 3,
  };
}

const WORDS = [word(1, 1), word(1, 2), word(1, 3), word(2, 1), word(2, 2)];

function session(results: (WordResult | undefined)[]): HifzSession {
  const reached = results.filter(Boolean).length;
  return { results, cursor: reached, carry: [], insertions: [] };
}

describe("editSessionWord", () => {
  test("dismisses skipped, wrong and uncertain words and recomputes totals", () => {
    for (const status of ["skipped", "wrong", "uncertain"] as const) {
      const state = session([
        { status: "correct", heard: "صح" },
        {
          status,
          heard: status === "skipped" ? null : "خطأ",
          ...(status === "uncertain" ? { outcome: "uncertain" as const } : {}),
        },
        { status: "correct", heard: "صح" },
        undefined,
        undefined,
      ]);
      const before = summarize(WORDS, state);
      expect(before.correct).toBe(2);
      expect(before.reached).toBe(3);
      expect(before.accuracy).toBe(66);
      expect(before.firstPassCorrect).toBe(2);
      expect(before.ayahOutcomes).toEqual([{ ayah: 1, clean: false }]);

      const edit = editSessionWord(state, WORDS, "1:1:2", "dismiss");
      expect(edit).not.toBeNull();
      if (!edit) continue;

      expect(edit.session.results[1]?.status).toBe("correct");
      expect(edit.summary.correct).toBe(3);
      expect(edit.summary.wrong).toBe(0);
      expect(edit.summary.skipped).toBe(0);
      expect(edit.summary.uncertain).toBe(0);
      expect(edit.summary.accuracy).toBe(100);
      expect(edit.summary.firstPassCorrect).toBe(3);
      expect(edit.summary.reached).toBe(3);
      expect(edit.summary.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);

      const undone = undoSessionWordEdit(
        edit.session,
        WORDS,
        "1:1:2",
        "dismiss",
      );
      expect(undone).not.toBeNull();
      if (!undone) continue;

      // Undo matches the persisted opposite edit: skipped/uncertain return as substituted.
      expect(undone.session.results[1]).toEqual({
        status: "wrong",
        heard: status === "skipped" ? null : "خطأ",
        outcome: "substituted",
      });
      expect(undone.summary.correct).toBe(2);
      expect(undone.summary.wrong).toBe(1);
      expect(undone.summary.skipped).toBe(0);
      expect(undone.summary.uncertain).toBe(0);
      expect(undone.summary.accuracy).toBe(66);
      expect(undone.summary.firstPassCorrect).toBe(2);
      expect(undone.summary.ayahOutcomes).toEqual([{ ayah: 1, clean: false }]);
    }
  });

  test("dismissing a wrong word and undoing restores the wrong result", () => {
    const state = session([
      { status: "correct", heard: "صح" },
      { status: "wrong", heard: "خطأ" },
      { status: "correct", heard: "صح" },
      undefined,
      undefined,
    ]);
    const before = summarize(WORDS, state);
    expect(before.firstPassCorrect).toBe(2);
    expect(before.accuracy).toBe(66);

    const edit = editSessionWord(state, WORDS, "1:1:2", "dismiss");
    expect(edit).not.toBeNull();
    if (!edit) return;
    expect(edit.summary.firstPassCorrect).toBe(3);
    expect(edit.summary.accuracy).toBe(100);
    expect(edit.summary.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);

    const undone = undoSessionWordEdit(edit.session, WORDS, "1:1:2", "dismiss");
    expect(undone).not.toBeNull();
    if (!undone) return;
    expect(undone.summary).toEqual(before);
    expect(undone.session.results[1]).toEqual({
      status: "wrong",
      heard: "خطأ",
      outcome: "substituted",
    });
  });

  test("marks a correct word as missed and undo restores the correct word", () => {
    const state = session([
      { status: "correct", heard: "صح" },
      { status: "correct", heard: "صح" },
      { status: "correct", heard: "صح" },
      undefined,
      undefined,
    ]);
    const before = summarize(WORDS, state);
    expect(before.accuracy).toBe(100);
    expect(before.firstPassCorrect).toBe(3);
    expect(before.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);

    const edit = editSessionWord(state, WORDS, "1:1:2", "mark-missed");
    expect(edit).not.toBeNull();
    if (!edit) return;

    expect(edit.session.results[1]).toEqual({
      status: "wrong",
      heard: "صح",
      outcome: "substituted",
    });
    expect(edit.summary.correct).toBe(2);
    expect(edit.summary.wrong).toBe(1);
    expect(edit.summary.accuracy).toBe(66);
    expect(edit.summary.firstPassCorrect).toBe(2);
    expect(edit.summary.ayahOutcomes).toEqual([{ ayah: 1, clean: false }]);
    expect(edit.summary.mistakesByAyah[0]?.mistakes[0]?.word.id).toBe("1:1:2");

    const undone = undoSessionWordEdit(
      edit.session,
      WORDS,
      "1:1:2",
      "mark-missed",
    );
    expect(undone).not.toBeNull();
    if (!undone) return;
    expect(undone.session.results[1]).toEqual({
      status: "correct",
      heard: "صح",
    });
    expect(undone.summary.correct).toBe(3);
    expect(undone.summary.wrong).toBe(0);
    expect(undone.summary.accuracy).toBe(100);
    expect(undone.summary.firstPassCorrect).toBe(3);
    expect(undone.summary.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);
  });

  test("ignores unreached words and no-op edits", () => {
    const state = session([
      { status: "correct", heard: "صح" },
      undefined,
      undefined,
      undefined,
      undefined,
    ]);

    expect(editSessionWord(state, WORDS, "1:1:2", "mark-missed")).toBeNull();
    expect(editSessionWord(state, WORDS, "1:1:1", "dismiss")).toBeNull();
    expect(editSessionWord(state, WORDS, "missing", "dismiss")).toBeNull();

    const wrong = session([
      { status: "wrong", heard: "خطأ" },
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(editSessionWord(wrong, WORDS, "1:1:1", "mark-missed")).toBeNull();
    expect(
      undoSessionWordEdit(state, WORDS, "1:1:1", "mark-missed"),
    ).toBeNull();
  });

  test("rejects repeating an edit that is already in effect", () => {
    const state = session([
      { status: "wrong", heard: "خطأ" },
      { status: "correct", heard: "صح" },
      undefined,
      undefined,
      undefined,
    ]);
    expect(editSessionWord(state, WORDS, "1:1:1", "mark-missed")).toBeNull();
  });
});
