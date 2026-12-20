import { describe, expect, test } from "bun:test";
import {
  DEFAULT_REVIEW_LIMIT,
  buildReviewQueue,
  parseWordId,
  reviewItemRange,
  surroundingAyahRange,
} from "./review";
import type {
  HifzHistory,
  HifzHistoryEntry,
  HifzRecentEntry,
} from "@/lib/storage";

function recent(overrides: Partial<HifzRecentEntry> = {}): HifzRecentEntry {
  return {
    runId: "run-1",
    at: "2026-11-01T10:00:00.000Z",
    outcome: "substituted",
    heard: null,
    assisted: false,
    ...overrides,
  };
}

function entry(overrides: Partial<HifzHistoryEntry> = {}): HifzHistoryEntry {
  return {
    attempts: 1,
    correct: 0,
    mistakes: 1,
    lastOutcome: "substituted",
    lastAt: "2026-11-01T10:00:00.000Z",
    recent: [recent()],
    ...overrides,
  };
}

function mistakeEntry(
  at: string,
  count: number,
  extra: Partial<HifzHistoryEntry> = {},
): HifzHistoryEntry {
  return entry({
    attempts: count,
    correct: 0,
    mistakes: count,
    lastOutcome: "substituted",
    lastAt: at,
    recent: Array.from({ length: count }, (_, index) =>
      recent({ runId: `run-${index}`, at }),
    ),
    ...extra,
  });
}

describe("parseWordId", () => {
  test("parses surah:ayah:position with positive integers", () => {
    expect(parseWordId("112:1:4")).toEqual({
      surah: 112,
      ayah: 1,
      position: 4,
    });
    expect(parseWordId("2:255:7")).toEqual({
      surah: 2,
      ayah: 255,
      position: 7,
    });
  });

  test("rejects malformed or out-of-range ids", () => {
    for (const id of [
      "",
      "112",
      "112:1",
      "112:1:4:5",
      "112:1:abc",
      "112:x:4",
      " 112:1:4",
      "0:1:1",
      "115:1:1",
      "112:0:1",
      "112:1:0",
      "-1:1:1",
      "112:1:1.5",
      "99999999999999999999:1:1",
    ]) {
      expect(parseWordId(id)).toBeNull();
    }
  });
});

describe("buildReviewQueue", () => {
  test("returns an empty queue for empty or malformed history", () => {
    expect(buildReviewQueue({})).toEqual([]);
    expect(
      buildReviewQueue({
        bad: mistakeEntry("2026-11-01T10:00:00.000Z", 2),
        "112:1": mistakeEntry("2026-11-01T10:00:00.000Z", 2),
        "115:1:1": mistakeEntry("2026-11-01T10:00:00.000Z", 2),
      }),
    ).toEqual([]);
  });

  test("ranks recurring unassisted mistakes first, then most recent, then word id", () => {
    const history: HifzHistory = {
      "112:1:1": mistakeEntry("2026-11-01T10:00:00.000Z", 2),
      "112:1:2": mistakeEntry("2026-11-05T10:00:00.000Z", 1),
      "112:1:3": mistakeEntry("2026-11-03T10:00:00.000Z", 2),
      "112:1:4": mistakeEntry("2026-11-05T10:00:00.000Z", 1),
    };

    const queue = buildReviewQueue(history);
    expect(queue.map((item) => item.wordId)).toEqual([
      "112:1:3",
      "112:1:1",
      "112:1:2",
      "112:1:4",
    ]);
    expect(queue.map((item) => item.priority)).toEqual([
      "high",
      "high",
      "medium",
      "medium",
    ]);

    const top = queue[0]!;
    expect(top).toMatchObject({
      wordId: "112:1:3",
      surah: 112,
      ayah: 1,
      position: 3,
      attempts: 2,
      mistakes: 2,
      unassistedMistakes: 2,
      assistedMistakes: 0,
      lastOutcome: "substituted",
    });
    expect(top.recent).toHaveLength(2);
    expect(top.score).toBeGreaterThan(queue[1]!.score);
    expect(queue[1]!.score).toBeGreaterThan(queue[2]!.score);
    expect(queue[2]!.score).toBe(queue[3]!.score);
  });

  test("keeps recent unassisted mistakes reviewable while excluding clean and assisted-only words", () => {
    const history: HifzHistory = {
      // One unassisted miss followed by a clean attempt: the recent miss still counts.
      "112:1:1": entry({
        attempts: 2,
        correct: 1,
        mistakes: 1,
        lastOutcome: "correct",
        lastAt: "2026-11-06T10:00:00.000Z",
        recent: [
          recent({ runId: "r1", at: "2026-11-01T10:00:00.000Z" }),
          recent({
            runId: "r2",
            at: "2026-11-06T10:00:00.000Z",
            outcome: "correct",
          }),
        ],
      }),
      // Assisted-only mistakes never enter the queue.
      "112:1:2": entry({
        attempts: 1,
        mistakes: 1,
        recent: [recent({ assisted: true })],
      }),
      // A retry after a miss keeps the word in the queue.
      "112:1:3": entry({
        attempts: 2,
        correct: 1,
        mistakes: 1,
        lastOutcome: "substituted",
        lastAt: "2026-11-07T10:00:00.000Z",
        recent: [
          recent({
            runId: "r1",
            at: "2026-11-01T10:00:00.000Z",
            outcome: "correct",
          }),
          recent({ runId: "r2", at: "2026-11-07T10:00:00.000Z" }),
        ],
      }),
      // Assisted and unassisted mistakes mix: counts stay separate.
      "112:1:4": entry({
        attempts: 2,
        mistakes: 2,
        lastAt: "2026-11-08T10:00:00.000Z",
        recent: [
          recent({
            runId: "r1",
            at: "2026-11-01T10:00:00.000Z",
            assisted: true,
          }),
          recent({ runId: "r2", at: "2026-11-08T10:00:00.000Z" }),
        ],
      }),
      // Clean words are excluded.
      "112:1:5": entry({
        attempts: 1,
        correct: 1,
        mistakes: 0,
        lastOutcome: "correct",
        recent: [recent({ outcome: "correct" })],
      }),
    };

    const queue = buildReviewQueue(history);
    expect(queue.map((item) => item.wordId)).toEqual([
      "112:1:4",
      "112:1:3",
      "112:1:1",
    ]);
    expect(queue[0]).toMatchObject({
      unassistedMistakes: 1,
      assistedMistakes: 1,
      priority: "medium",
      lastOutcome: "substituted",
    });
    expect(queue[1]).toMatchObject({
      unassistedMistakes: 1,
      assistedMistakes: 0,
      priority: "medium",
    });
    expect(queue[2]).toMatchObject({
      unassistedMistakes: 1,
      assistedMistakes: 0,
      lastOutcome: "correct",
    });
  });

  test("uses stored mistake counts for legacy entries with no recent window", () => {
    const history: HifzHistory = {
      "1:1:1": entry({
        attempts: 3,
        mistakes: 3,
        recent: [],
        lastAt: "2026-11-01T10:00:00.000Z",
      }),
      "1:1:2": entry({
        attempts: 1,
        mistakes: 1,
        recent: [],
        lastAt: "2026-11-02T10:00:00.000Z",
      }),
      "1:1:3": entry({
        attempts: 2,
        correct: 2,
        mistakes: 0,
        recent: [],
        lastAt: "2026-11-03T10:00:00.000Z",
      }),
    };

    const queue = buildReviewQueue(history);
    expect(queue.map((item) => item.wordId)).toEqual(["1:1:1", "1:1:2"]);
    expect(queue[0]).toMatchObject({
      unassistedMistakes: 3,
      assistedMistakes: 0,
      priority: "high",
    });
    expect(queue[1]).toMatchObject({
      unassistedMistakes: 1,
      priority: "medium",
    });
  });

  test("only counts mistakes inside the bounded recent window for recurring priority", () => {
    const history: HifzHistory = {
      "2:255:1": entry({
        attempts: 6,
        mistakes: 5,
        correct: 1,
        lastAt: "2026-11-10T10:00:00.000Z",
        recent: [
          recent({
            runId: "old",
            at: "2026-11-01T10:00:00.000Z",
            outcome: "correct",
          }),
          recent({ runId: "new", at: "2026-11-10T10:00:00.000Z" }),
        ],
      }),
    };

    const [item] = buildReviewQueue(history);
    expect(item).toMatchObject({
      wordId: "2:255:1",
      attempts: 6,
      mistakes: 5,
      unassistedMistakes: 1,
      priority: "medium",
    });
  });

  test("applies default and custom limits after ranking", () => {
    const history: HifzHistory = {};
    for (let i = 0; i < 25; i++) {
      const minute = String(i).padStart(2, "0");
      history[`1:1:${i + 1}`] = mistakeEntry(
        `2026-11-01T10:${minute}:00.000Z`,
        1,
      );
    }

    const defaults = buildReviewQueue(history);
    expect(DEFAULT_REVIEW_LIMIT).toBe(20);
    expect(defaults).toHaveLength(DEFAULT_REVIEW_LIMIT);
    expect(defaults[0]?.wordId).toBe("1:1:25");
    expect(defaults.at(-1)?.wordId).toBe("1:1:6");

    expect(buildReviewQueue(history, 3).map((item) => item.wordId)).toEqual([
      "1:1:25",
      "1:1:24",
      "1:1:23",
    ]);
    expect(buildReviewQueue(history, 2.9)).toHaveLength(2);
    expect(buildReviewQueue(history, 0)).toEqual([]);
    expect(buildReviewQueue(history, -5)).toEqual([]);
    expect(buildReviewQueue(history, Number.NaN)).toEqual([]);
    expect(buildReviewQueue(history, Number.POSITIVE_INFINITY)).toEqual([]);
  });
});

describe("surroundingAyahRange", () => {
  test("adds context around an ayah", () => {
    expect(surroundingAyahRange(2, 10, 286)).toEqual({
      surah: 2,
      from: 9,
      to: 11,
    });
    expect(surroundingAyahRange(2, 10, 286, 2)).toEqual({
      surah: 2,
      from: 8,
      to: 12,
    });
    expect(surroundingAyahRange(2, 10, 286, 0)).toEqual({
      surah: 2,
      from: 10,
      to: 10,
    });
  });

  test("clamps to the surah bounds and tolerates bad input", () => {
    expect(surroundingAyahRange(112, 1, 4)).toEqual({
      surah: 112,
      from: 1,
      to: 2,
    });
    expect(surroundingAyahRange(112, 4, 4)).toEqual({
      surah: 112,
      from: 3,
      to: 4,
    });
    expect(surroundingAyahRange(112, 0, 4)).toEqual({
      surah: 112,
      from: 1,
      to: 2,
    });
    expect(surroundingAyahRange(112, 99, 4)).toEqual({
      surah: 112,
      from: 3,
      to: 4,
    });
    expect(surroundingAyahRange(112, Number.NaN, 0, -2)).toEqual({
      surah: 112,
      from: 1,
      to: 1,
    });
    expect(surroundingAyahRange(112, 2, Number.NaN, Number.NaN)).toEqual({
      surah: 112,
      from: 1,
      to: 1,
    });
  });

  test("reviewItemRange opens the passage around a queue item", () => {
    const [item] = buildReviewQueue({
      "2:255:1": mistakeEntry("2026-11-01T10:00:00.000Z", 1),
    });
    expect(item).toBeDefined();
    expect(reviewItemRange(item!, 286)).toEqual({
      surah: 2,
      from: 254,
      to: 256,
    });
    expect(reviewItemRange({ surah: 112, ayah: 2 }, 4, 0)).toEqual({
      surah: 112,
      from: 2,
      to: 2,
    });
  });
});
