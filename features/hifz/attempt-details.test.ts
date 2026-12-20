import { describe, expect, test } from "bun:test";

import { buildHifzAttemptDetails } from "./attempt-details";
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

function session(
  results: (WordResult | undefined)[],
  insertions: HifzSession["insertions"] = [],
): HifzSession {
  const reached = results.filter(Boolean).length;
  return {
    results,
    cursor: reached,
    carry: [],
    insertions,
  };
}

describe("buildHifzAttemptDetails", () => {
  test("maps settled outcomes and omits unreached words", () => {
    const words = [word(1, 1), word(1, 2), word(1, 3), word(2, 1)];
    const state = session([
      { status: "correct", heard: "صح" },
      { status: "wrong", heard: "خطأ" },
      { status: "skipped", heard: null },
      undefined,
    ]);
    const summary = summarize(words, state);

    const details = buildHifzAttemptDetails({
      session: state,
      summary,
      words,
      runId: "run-1",
      assisted: false,
      surah: 1,
      from: 1,
      to: 2,
      at: "2026-01-01T00:00:00.000Z",
    });

    expect(details.words.map((entry) => entry.outcome)).toEqual([
      "correct",
      "substituted",
      "skipped",
    ]);
    expect(details.words).toHaveLength(3);
    expect(details.words[1]?.heard).toBe("خطأ");
    expect(details.outcomes).toEqual(summary.ayahOutcomes);
    expect(details.runId).toBe("run-1");
    expect(details.assisted).toBe(false);
    expect(details.at).toBe("2026-01-01T00:00:00.000Z");
  });

  test("keeps uncertain results and self-corrections distinct", () => {
    const words = [word(1, 1), word(1, 2), word(1, 3)];
    const state = session([
      { status: "uncertain", heard: "صوت", confidence: 0.2 },
      {
        status: "correct",
        heard: "صح",
        outcome: "self-corrected",
        corrected: true,
      },
      { status: "correct", heard: "صح" },
    ]);
    const summary = summarize(words, state);

    const details = buildHifzAttemptDetails({
      session: state,
      summary,
      words,
      runId: "run-2",
      assisted: true,
      surah: 1,
      from: 1,
      to: 1,
    });

    expect(details.words.map((entry) => entry.outcome)).toEqual([
      "uncertain",
      "self-corrected",
      "correct",
    ]);
    expect(details.assisted).toBe(true);
    expect(details.at).toBeUndefined();
  });

  test("passes insertions through with their mapped location", () => {
    const words = [word(1, 1), word(1, 2), word(1, 3)];
    const state = session(
      [
        { status: "correct", heard: "صح" },
        { status: "correct", heard: "صح" },
        { status: "correct", heard: "صح" },
      ],
      [{ before: 2, heard: "زائد", kind: "added" }],
    );
    const summary = summarize(words, state);

    const details = buildHifzAttemptDetails({
      session: state,
      summary,
      words,
      runId: "run-3",
      assisted: false,
      surah: 1,
      from: 1,
      to: 1,
    });

    expect(details.insertions).toEqual([
      {
        ayah: 1,
        afterWordId: "1:1:2",
        beforeWordId: "1:1:3",
        heard: "زائد",
        kind: "added",
      },
    ]);
    expect(details.outcomes).toEqual([{ ayah: 1, clean: false }]);
  });
});
