import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getProgress, progressActions, todayPractice } from "./use-progress";
import { LESSONS } from "@/features/curriculum/lessons";
import {
  applyHifzMistakeEdit,
  type HifzAttemptDetails,
  type HifzAttemptWord,
} from "@/features/hifz/progress";
import {
  STORAGE_KEY,
  createInitialState,
  loadState,
  parseState,
  type HifzSettings,
} from "@/lib/storage";
import { toDateKey } from "@/lib/date";

const FIRST = LESSONS[0]!.day;

// The store keeps module state and tolerates a missing localStorage, so it runs under bun test.
const today = toDateKey();

beforeEach(() => progressActions.reset());

describe("rateSpoken", () => {
  test("does not schedule a card twice when it was already reviewed today", () => {
    progressActions.completeLesson(FIRST, 100);
    progressActions.rateCard("d9w1", 4);
    const afterReview = getProgress().cards.d9w1;
    expect(afterReview?.interval).toBe(1);

    progressActions.rateSpoken("d9w1", 4);

    expect(getProgress().cards.d9w1).toEqual(afterReview!);
    expect(todayPractice(getProgress(), today).spoken).toBe(1);
  });

  test("reschedules a card that is due", () => {
    progressActions.completeLesson(FIRST, 100);
    const before = getProgress().cards.d9w2;
    progressActions.rateSpoken("d9w2", 4);
    expect(getProgress().cards.d9w2?.reps).toBe((before?.reps ?? 0) + 1);
  });

  test("never creates a card for a word that has not been studied", () => {
    progressActions.rateSpoken("d20w1", 4);
    expect(getProgress().cards.d20w1).toBeUndefined();
    expect(Object.keys(getProgress().cards)).toHaveLength(0);
    expect(todayPractice(getProgress(), today).spoken).toBe(1);
  });

  test("counts every drill and credits the streak", () => {
    progressActions.rateSpoken("d9w1", 5);
    progressActions.rateSpoken("d9w2", 3);
    expect(todayPractice(getProgress(), today).spoken).toBe(2);
    expect(getProgress().streak.current).toBe(1);
  });
});

describe("recordTalkSession", () => {
  test("ticks the talk step for today", () => {
    progressActions.recordTalkSession();
    expect(todayPractice(getProgress(), today).talkDone).toBe(true);
    expect(getProgress().talkSessions).toBe(1);
  });
});
test("an unsuccessful attempt neither unlocks a lesson nor wipes an earlier pass", () => {
  progressActions.completeLesson(FIRST, 0);
  progressActions.completeLesson(FIRST, 79);
  expect(getProgress().completed[String(FIRST)]).toBeUndefined();
  progressActions.completeLesson(FIRST, 80);
  progressActions.completeLesson(FIRST, 30);
  expect(getProgress().completed[String(FIRST)]?.score).toBe(80);
});

test("video progress survives lesson changes, deduplicates replays and resets on reopening", () => {
  const course = () => getProgress().videoCourses?.ml;
  progressActions.watchVideo("ml", "a", 60, 0, 20);
  progressActions.watchVideo("ml", "a", 60, 10, 25);
  progressActions.setCourse("ml", "b", []);
  expect(course()?.playback?.a?.ranges).toEqual([[0, 25]]);
  progressActions.watchVideo("ml", "a", 60, 25, 60);
  expect(course()?.current).toBe("b");
  expect(course()?.done).toEqual(["a"]);
  progressActions.setCourse("ml", "a", []);
  expect(course()?.playback?.a).toBeUndefined();
});

const AT = "2026-11-05T09:00:00.000Z";

function attemptWord(
  surah: number,
  ayah: number,
  position: number,
  outcome: HifzAttemptWord["outcome"],
  heard?: string | null,
): HifzAttemptWord {
  return {
    wordId: `${surah}:${ayah}:${position}`,
    surah,
    ayah,
    position,
    outcome,
    heard,
  };
}

function allCorrect112(): HifzAttemptWord[] {
  return [
    attemptWord(112, 1, 1, "correct"),
    attemptWord(112, 1, 2, "correct"),
    attemptWord(112, 1, 3, "correct"),
    attemptWord(112, 1, 4, "correct"),
  ];
}

function attempt(
  overrides: Partial<HifzAttemptDetails> = {},
): HifzAttemptDetails {
  return {
    runId: "run-1",
    surah: 112,
    from: 1,
    to: 1,
    assisted: false,
    at: AT,
    outcomes: [{ ayah: 1, clean: false }],
    words: [
      attemptWord(112, 1, 1, "correct"),
      attemptWord(112, 1, 2, "correct"),
      attemptWord(112, 1, 3, "correct"),
      attemptWord(112, 1, 4, "substituted", "واحد"),
    ],
    insertions: [],
    ...overrides,
  };
}

describe("hifz recording", () => {
  test("legacy recordHifz still records ayah mastery and a run", () => {
    progressActions.recordHifz(112, [{ ayah: 1, clean: true }]);
    const first = getProgress();
    expect(first.hifz["112:1"]).toMatchObject({
      clean: 1,
      mistakes: 0,
      lastClean: true,
    });
    expect(first.hifzHistory).toEqual({});
    const run = Object.values(first.hifzRuns)[0];
    expect(run?.assisted).toBe(false);
    expect(run?.ayahOutcomes).toEqual([{ ayah: 1, clean: true }]);
    expect(run?.from).toBe(1);
    expect(run?.to).toBe(1);

    progressActions.recordHifz(112, [{ ayah: 1, clean: true }]);
    expect(getProgress().hifz["112:1"]?.clean).toBe(2);
    expect(Object.keys(getProgress().hifzRuns)).toHaveLength(2);
  });

  test("duplicate run ids are ignored without double counting", () => {
    progressActions.recordHifzAttempt(attempt());
    const first = getProgress();
    expect(first.hifz["112:1"]).toEqual({
      clean: 0,
      mistakes: 1,
      lastClean: false,
      lastAt: AT,
    });
    expect(first.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 0,
      mistakes: 1,
      lastOutcome: "substituted",
    });
    expect(first.hifzHistory["112:1:4"]?.recent).toHaveLength(1);
    expect(first.hifzHistory["112:1:1"]).toMatchObject({
      attempts: 1,
      correct: 1,
      mistakes: 0,
    });
    expect(first.activity[today]).toBe(1);

    progressActions.recordHifzAttempt(attempt());
    expect(getProgress()).toEqual(first);
    expect(getProgress().activity[today]).toBe(1);
  });

  test("assisted attempts update history but never raise mastery", () => {
    progressActions.recordHifzAttempt(
      attempt({
        runId: "assist-1",
        assisted: true,
        outcomes: [{ ayah: 1, clean: true }],
        words: allCorrect112(),
      }),
    );
    const assisted = getProgress();
    expect(assisted.hifz).toEqual({});
    expect(assisted.hifzHistory["112:1:1"]).toMatchObject({
      attempts: 1,
      correct: 1,
      mistakes: 0,
      lastOutcome: "correct",
    });
    expect(assisted.hifzHistory["112:1:1"]?.recent[0]).toMatchObject({
      runId: "assist-1",
      assisted: true,
    });
    expect(assisted.hifzRuns["assist-1"]?.assisted).toBe(true);

    progressActions.recordHifzAttempt(
      attempt({
        runId: "clean-1",
        outcomes: [{ ayah: 1, clean: true }],
        words: allCorrect112(),
      }),
    );
    expect(getProgress().hifz["112:1"]).toMatchObject({
      clean: 1,
      mistakes: 0,
      lastClean: true,
    });
    expect(getProgress().hifzHistory["112:1:1"]?.attempts).toBe(2);
  });

  test("only reached ayahs earn mastery and insertions spoil a clean ayah", () => {
    progressActions.recordHifzAttempt(
      attempt({
        runId: "partial",
        surah: 2,
        from: 255,
        to: 256,
        outcomes: [
          { ayah: 255, clean: true },
          { ayah: 256, clean: true },
        ],
        words: [attemptWord(2, 255, 1, "correct")],
      }),
    );
    let state = getProgress();
    expect(state.hifz["2:255"]).toMatchObject({
      clean: 1,
      mistakes: 0,
      lastClean: true,
    });
    expect(state.hifz["2:256"]).toBeUndefined();
    expect(state.hifzRuns["partial"]?.ayahOutcomes).toEqual([
      { ayah: 255, clean: true },
    ]);

    progressActions.recordHifzAttempt(
      attempt({
        runId: "insertion",
        outcomes: [{ ayah: 1, clean: true }],
        words: allCorrect112(),
        insertions: [
          {
            ayah: 1,
            afterWordId: "112:1:2",
            beforeWordId: "112:1:3",
            heard: "رب",
            kind: "added",
          },
        ],
      }),
    );
    state = getProgress();
    expect(state.hifz["112:1"]).toMatchObject({
      clean: 0,
      mistakes: 1,
      lastClean: false,
    });
    expect(state.hifzRuns["insertion"]?.ayahOutcomes).toEqual([
      { ayah: 1, clean: false },
    ]);
  });

  test("dismissing a false flag and undoing restores counts exactly once", () => {
    progressActions.recordHifzAttempt(attempt());
    progressActions.editHifzMistake({
      runId: "run-1",
      wordId: "112:1:4",
      action: "dismiss",
    });
    let state = getProgress();
    expect(state.hifzRuns["run-1"]?.words["112:1:4"]?.outcome).toBe("correct");
    expect(state.hifzRuns["run-1"]?.ayahOutcomes).toEqual([
      { ayah: 1, clean: true },
    ]);
    expect(state.hifz["112:1"]).toEqual({
      clean: 1,
      mistakes: 0,
      lastClean: true,
      lastAt: AT,
    });
    expect(state.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 1,
      mistakes: 0,
      lastOutcome: "correct",
    });
    expect(state.hifzHistory["112:1:4"]?.recent[0]?.outcome).toBe("correct");

    const afterDismiss = state;
    progressActions.editHifzMistake({
      runId: "run-1",
      wordId: "112:1:4",
      action: "dismiss",
    });
    expect(getProgress()).toBe(afterDismiss);

    progressActions.editHifzMistake({
      runId: "run-1",
      wordId: "112:1:4",
      action: "mark-missed",
    });
    state = getProgress();
    expect(state.hifz["112:1"]).toEqual({
      clean: 0,
      mistakes: 1,
      lastClean: false,
      lastAt: AT,
    });
    expect(state.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 0,
      mistakes: 1,
      lastOutcome: "substituted",
    });
    expect(state.hifzRuns["run-1"]?.ayahOutcomes).toEqual([
      { ayah: 1, clean: false },
    ]);

    const afterMissed = state;
    progressActions.editHifzMistake({
      runId: "run-1",
      wordId: "112:1:4",
      action: "mark-missed",
    });
    expect(getProgress()).toBe(afterMissed);
  });

  test("editing an older run updates counts while keeping the latest status", () => {
    progressActions.recordHifzAttempt(
      attempt({ runId: "r1", at: "2026-11-05T09:00:00.000Z" }),
    );
    progressActions.recordHifzAttempt(
      attempt({
        runId: "r2",
        at: "2026-11-06T09:00:00.000Z",
        outcomes: [{ ayah: 1, clean: true }],
        words: allCorrect112(),
      }),
    );
    expect(getProgress().hifz["112:1"]).toEqual({
      clean: 1,
      mistakes: 1,
      lastClean: true,
      lastAt: "2026-11-06T09:00:00.000Z",
    });

    progressActions.editHifzMistake({
      runId: "r1",
      wordId: "112:1:4",
      action: "dismiss",
    });
    const state = getProgress();
    expect(state.hifz["112:1"]).toEqual({
      clean: 2,
      mistakes: 0,
      lastClean: true,
      lastAt: "2026-11-06T09:00:00.000Z",
    });
    expect(state.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 2,
      correct: 2,
      mistakes: 0,
      lastOutcome: "correct",
    });
    expect(state.hifzHistory["112:1:4"]?.recent.map((r) => r.outcome)).toEqual([
      "correct",
      "correct",
    ]);
  });

  test("editing an assisted run changes history but never mastery", () => {
    progressActions.recordHifzAttempt(
      attempt({ runId: "assist", assisted: true }),
    );
    progressActions.editHifzMistake({
      runId: "assist",
      wordId: "112:1:4",
      action: "dismiss",
    });
    const state = getProgress();
    expect(state.hifz).toEqual({});
    expect(state.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 1,
      mistakes: 0,
      lastOutcome: "correct",
    });
    expect(state.hifzRuns["assist"]?.ayahOutcomes).toEqual([
      { ayah: 1, clean: true },
    ]);
  });

  test("additive edits stay safe on legacy ayah records without history", () => {
    const state = createInitialState();
    state.hifz["112:1"] = {
      clean: 1,
      mistakes: 1,
      lastClean: false,
      lastAt: AT,
    };
    state.hifzRuns.legacy = {
      surah: 112,
      from: 1,
      to: 1,
      at: AT,
      assisted: false,
      ayahOutcomes: [{ ayah: 1, clean: false }],
      words: {
        "112:1:4": { ayah: 1, outcome: "substituted", heard: "واحد" },
      },
      insertions: [],
    };
    const dismissed = applyHifzMistakeEdit(state, {
      runId: "legacy",
      wordId: "112:1:4",
      action: "dismiss",
    });
    expect(dismissed.hifz["112:1"]).toEqual({
      clean: 2,
      mistakes: 0,
      lastClean: true,
      lastAt: AT,
    });
    expect(dismissed.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 1,
      mistakes: 0,
      lastOutcome: "correct",
    });
    const restored = applyHifzMistakeEdit(dismissed, {
      runId: "legacy",
      wordId: "112:1:4",
      action: "mark-missed",
    });
    expect(restored.hifz["112:1"]).toEqual({
      clean: 1,
      mistakes: 1,
      lastClean: false,
      lastAt: AT,
    });
    expect(restored.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      correct: 0,
      mistakes: 1,
      lastOutcome: "substituted",
    });
  });
});

describe("hifz settings and clearing", () => {
  test("settings default, merge partially and ignore invalid modes", () => {
    expect(getProgress().hifzSettings).toEqual({
      mode: "hidden",
      pauseOnError: false,
      alerts: true,
    });
    progressActions.setHifzSettings({ mode: "follow" });
    expect(getProgress().hifzSettings).toEqual({
      mode: "follow",
      pauseOnError: false,
      alerts: true,
    });
    progressActions.setHifzSettings({ pauseOnError: true, alerts: false });
    expect(getProgress().hifzSettings).toEqual({
      mode: "follow",
      pauseOnError: true,
      alerts: false,
    });
    progressActions.setHifzSettings({
      mode: "invalid" as HifzSettings["mode"],
    });
    expect(getProgress().hifzSettings.mode).toBe("follow");
  });

  test("clearHifz deletes hifz data but keeps courses, lessons, cards and prefs", () => {
    progressActions.completeLesson(FIRST, 100);
    progressActions.watchVideo("ml", "a", 60, 0, 20);
    progressActions.setPrefs({ showHarakat: false });
    progressActions.setHifzSettings({ mode: "blind" });
    progressActions.recordHifzAttempt(attempt());

    progressActions.clearHifz();
    const state = getProgress();
    expect(state.hifz).toEqual({});
    expect(state.hifzHistory).toEqual({});
    expect(state.hifzRuns).toEqual({});
    expect(state.videoCourses?.ml?.current).toBe("a");
    expect(state.completed[String(FIRST)]?.score).toBe(100);
    expect(Object.keys(state.cards).length).toBeGreaterThan(0);
    expect(state.prefs.showHarakat).toBe(false);
    expect(state.hifzSettings.mode).toBe("blind");
  });
});

interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

const scope = globalThis as unknown as {
  window?: { localStorage: MemoryStorage };
};
const originalWindow = scope.window;

afterEach(() => {
  if (originalWindow === undefined) delete scope.window;
  else scope.window = originalWindow;
});

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: MemoryStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
    clear: () => data.clear(),
  };
  return { storage, data };
}

describe("hifz persistence", () => {
  test("saves to localStorage, reloads and resets after deletion", () => {
    const { storage, data } = memoryStorage();
    scope.window = { localStorage: storage };
    progressActions.reset();
    progressActions.recordHifzAttempt(attempt());
    progressActions.setHifzSettings({ mode: "follow", pauseOnError: true });
    progressActions.watchVideo("ml", "a", 60, 0, 20);

    const saved = data.get(STORAGE_KEY);
    expect(saved).toBeDefined();
    const reloaded = parseState(saved ?? null);
    expect(reloaded.hifz["112:1"]).toMatchObject({
      mistakes: 1,
      lastClean: false,
    });
    expect(reloaded.hifzHistory["112:1:4"]).toMatchObject({
      attempts: 1,
      mistakes: 1,
    });
    expect(reloaded.hifzRuns["run-1"]?.assisted).toBe(false);
    expect(reloaded.hifzSettings).toEqual({
      mode: "follow",
      pauseOnError: true,
      alerts: true,
    });
    expect(reloaded.videoCourses?.ml?.current).toBe("a");
    expect(loadState()).toEqual(reloaded);

    storage.removeItem(STORAGE_KEY);
    expect(loadState()).toEqual(createInitialState());
  });

  test("quota failure keeps in-memory progress without throwing", () => {
    const { storage, data } = memoryStorage();
    const quotaStorage: MemoryStorage = {
      ...storage,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    scope.window = { localStorage: quotaStorage };
    expect(() => progressActions.reset()).not.toThrow();
    expect(() => progressActions.recordHifzAttempt(attempt())).not.toThrow();
    expect(getProgress().hifz["112:1"]?.mistakes).toBe(1);
    expect(getProgress().hifzHistory["112:1:4"]?.mistakes).toBe(1);
    expect(data.has(STORAGE_KEY)).toBe(false);
    expect(loadState()).toEqual(createInitialState());
  });
});
