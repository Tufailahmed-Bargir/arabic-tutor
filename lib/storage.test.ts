import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_HIFZ_SETTINGS,
  MAX_HIFZ_HISTORY_WORDS,
  MAX_HIFZ_RECENT,
  MAX_HIFZ_RUNS,
  STORAGE_KEY,
  createInitialState,
  loadState,
  parseState,
  saveState,
  type ProgressState,
} from "./storage";

// Shape written by the first release, before `practice` existed.
const LEGACY_V1 = {
  version: 1,
  completed: {
    "1": { completedAt: "2026-10-20T08:00:00.000Z", score: 90 },
    "2": { completedAt: "2026-10-21T08:00:00.000Z", score: 80 },
  },
  cards: {
    d1w1: { ease: 2.5, interval: 3, reps: 2, lapses: 0, due: "2026-10-25" },
  },
  streak: { current: 2, longest: 4, lastDate: "2026-10-21" },
  activity: { "2026-10-21": 3 },
  prefs: { showHarakat: false, showTranslit: true },
  talkSessions: 2,
};

describe("parseState", () => {
  test("keeps progress saved before new fields existed", () => {
    const state = parseState(JSON.stringify(LEGACY_V1));
    expect(Object.keys(state.completed)).toEqual(["1", "2"]);
    expect(state.cards.d1w1?.interval).toBe(3);
    expect(state.streak.current).toBe(2);
    expect(state.prefs.showHarakat).toBe(false);
    expect(state.talkSessions).toBe(2);
    expect(state.practice).toEqual({});
    expect(state.challenges).toEqual({});
    expect(state.hifz).toEqual({});
  });

  test("keeps hifz results", () => {
    const state = createInitialState();
    state.hifz["112:1"] = {
      clean: 2,
      mistakes: 1,
      lastClean: true,
      lastAt: "2026-10-28T09:00:00.000Z",
    };
    expect(parseState(JSON.stringify(state)).hifz).toEqual(state.hifz);
  });

  test("keeps challenge results", () => {
    const state = createInitialState();
    state.challenges["mission:cafe"] = {
      completedAt: "2026-10-23T09:00:00.000Z",
      score: 100,
    };
    expect(parseState(JSON.stringify(state)).challenges).toEqual(
      state.challenges,
    );
  });

  test("falls back to a fresh state for corrupt data", () => {
    expect(parseState("{not json")).toEqual(createInitialState());
    expect(parseState(JSON.stringify({ version: 2 }))).toEqual(
      createInitialState(),
    );
    expect(parseState(null)).toEqual(createInitialState());
  });

  test("round-trips today's practice state", () => {
    const state = createInitialState();
    state.practice["2026-10-22"] = {
      reviewDone: true,
      speakDone: false,
      talkDone: false,
      spoken: 3,
    };
    expect(
      parseState(JSON.stringify(state)).practice["2026-10-22"]?.spoken,
    ).toBe(3);
  });

  test("defaults new hifz fields for older saved progress", () => {
    const state = parseState(JSON.stringify(LEGACY_V1));
    expect(state.hifzHistory).toEqual({});
    expect(state.hifzRuns).toEqual({});
    expect(state.hifzSettings).toEqual(DEFAULT_HIFZ_SETTINGS);
    expect(state.hifzSettings).toEqual({
      mode: "hidden",
      pauseOnError: false,
      alerts: true,
    });
  });

  test("keeps course playback, lessons, cards, prefs and hifz across migration", () => {
    const oldBlob = {
      ...LEGACY_V1,
      readingGroups: [0, 2],
      videoCourses: {
        ml: {
          current: "b",
          done: ["a"],
          playback: {
            a: {
              position: 40,
              ranges: [
                [0, 20],
                [20, 40],
              ],
            },
          },
        },
      },
      practice: {
        "2026-10-21": {
          reviewDone: true,
          speakDone: true,
          talkDone: false,
          spoken: 4,
        },
      },
      challenges: {
        "mission:cafe": {
          completedAt: "2026-10-23T09:00:00.000Z",
          score: 100,
        },
      },
      hifz: {
        "112:1": {
          clean: 2,
          mistakes: 1,
          lastClean: true,
          lastAt: "2026-10-28T09:00:00.000Z",
        },
      },
    };
    const state = parseState(JSON.stringify(oldBlob));
    expect(state.videoCourses?.ml?.done).toEqual(["a"]);
    expect(state.videoCourses?.ml?.playback?.a).toEqual({
      position: 40,
      ranges: [
        [0, 20],
        [20, 40],
      ],
    });
    expect(state.completed["1"]?.score).toBe(90);
    expect(state.completed["2"]?.score).toBe(80);
    expect(state.cards.d1w1?.interval).toBe(3);
    expect(state.prefs).toEqual({ showHarakat: false, showTranslit: true });
    expect(state.readingGroups).toEqual([0, 2]);
    expect(state.practice["2026-10-21"]?.spoken).toBe(4);
    expect(state.challenges["mission:cafe"]?.score).toBe(100);
    expect(state.hifz["112:1"]?.clean).toBe(2);
    expect(state.hifzHistory).toEqual({});
    expect(state.hifzRuns).toEqual({});
    expect(state.hifzSettings).toEqual(DEFAULT_HIFZ_SETTINGS);
  });

  test("round-trips hifz history, runs and settings", () => {
    const at = "2026-11-01T10:00:00.000Z";
    const state = createInitialState();
    state.hifzHistory["112:1:4"] = {
      attempts: 2,
      correct: 1,
      mistakes: 1,
      lastOutcome: "substituted",
      lastAt: at,
      recent: [
        {
          runId: "run-1",
          at,
          outcome: "substituted",
          heard: "واحد",
          assisted: false,
        },
      ],
    };
    state.hifzRuns["run-1"] = {
      surah: 112,
      from: 1,
      to: 1,
      at,
      assisted: false,
      ayahOutcomes: [{ ayah: 1, clean: false }],
      words: {
        "112:1:4": { ayah: 1, outcome: "substituted", heard: "واحد" },
      },
      insertions: [
        {
          ayah: 1,
          afterWordId: "112:1:3",
          beforeWordId: "112:1:4",
          heard: "رب",
          kind: "added",
        },
      ],
    };
    state.hifzSettings = { mode: "blind", pauseOnError: true, alerts: false };
    const parsed = parseState(JSON.stringify(state));
    expect(parsed).toEqual(state);
  });

  test("tolerates malformed new hifz fields without losing old progress", () => {
    const raw = JSON.stringify({
      ...LEGACY_V1,
      hifzHistory: "not a record",
      hifzRuns: 42,
      hifzSettings: { mode: "sideways", pauseOnError: "yes", alerts: false },
    });
    const state = parseState(raw);
    expect(state.completed["1"]?.score).toBe(90);
    expect(state.cards.d1w1?.interval).toBe(3);
    expect(state.prefs.showHarakat).toBe(false);
    expect(state.hifzHistory).toEqual({});
    expect(state.hifzRuns).toEqual({});
    expect(state.hifzSettings).toEqual({
      mode: "hidden",
      pauseOnError: false,
      alerts: false,
    });

    const partialEntry = parseState(
      JSON.stringify({
        ...LEGACY_V1,
        hifzHistory: { "112:1:1": { attempts: 3 } },
      }),
    );
    expect(partialEntry.hifzHistory["112:1:1"]).toEqual({
      attempts: 3,
      correct: 0,
      mistakes: 0,
      lastOutcome: "correct",
      lastAt: "",
      recent: [],
    });
  });

  test("bounds per-word recent entries, history size and run count", () => {
    const state = createInitialState();
    const recent = Array.from({ length: MAX_HIFZ_RECENT + 5 }, (_, i) => ({
      runId: `r${i}`,
      at: `2026-11-01T10:00:${String(i).padStart(2, "0")}.000Z`,
      outcome: "correct",
      heard: null,
      assisted: false,
    }));
    state.hifzHistory["112:1:1"] = {
      attempts: 25,
      correct: 25,
      mistakes: 0,
      lastOutcome: "correct",
      lastAt: recent.at(-1)!.at,
      recent,
    };
    const trimmed = parseState(JSON.stringify(state));
    expect(trimmed.hifzHistory["112:1:1"]?.recent).toHaveLength(
      MAX_HIFZ_RECENT,
    );
    expect(trimmed.hifzHistory["112:1:1"]?.recent[0]?.runId).toBe("r5");
    expect(trimmed.hifzHistory["112:1:1"]?.recent.at(-1)?.runId).toBe("r24");

    const many = createInitialState();
    for (let i = 0; i <= MAX_HIFZ_HISTORY_WORDS; i++) {
      many.hifzHistory[`1:1:${i + 1}`] = {
        attempts: 1,
        correct: 0,
        mistakes: 1,
        lastOutcome: "substituted",
        lastAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        recent: [],
      };
    }
    const pruned = parseState(JSON.stringify(many));
    expect(Object.keys(pruned.hifzHistory)).toHaveLength(
      MAX_HIFZ_HISTORY_WORDS,
    );
    expect(pruned.hifzHistory["1:1:1"]).toBeUndefined();
    expect(
      pruned.hifzHistory[`1:1:${MAX_HIFZ_HISTORY_WORDS + 1}`],
    ).toBeDefined();

    const runs = createInitialState();
    for (let i = 0; i <= MAX_HIFZ_RUNS; i++) {
      runs.hifzRuns[`run-${i}`] = {
        surah: 112,
        from: 1,
        to: 1,
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        assisted: false,
        ayahOutcomes: [{ ayah: 1, clean: true }],
        words: {},
        insertions: [],
      };
    }
    const prunedRuns = parseState(JSON.stringify(runs));
    expect(Object.keys(prunedRuns.hifzRuns)).toHaveLength(MAX_HIFZ_RUNS);
    expect(prunedRuns.hifzRuns["run-0"]).toBeUndefined();
    expect(prunedRuns.hifzRuns[`run-${MAX_HIFZ_RUNS}`]).toBeDefined();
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

describe("loadState / saveState", () => {
  test("round-trips progress and resets after deletion", () => {
    const { storage, data } = memoryStorage();
    scope.window = { localStorage: storage };
    const state: ProgressState = createInitialState();
    state.hifzHistory["112:1:4"] = {
      attempts: 1,
      correct: 0,
      mistakes: 1,
      lastOutcome: "skipped",
      lastAt: "2026-11-02T08:00:00.000Z",
      recent: [
        {
          runId: "r1",
          at: "2026-11-02T08:00:00.000Z",
          outcome: "skipped",
          heard: null,
          assisted: false,
        },
      ],
    };
    state.hifzSettings.mode = "follow";
    saveState(state);
    expect(data.has(STORAGE_KEY)).toBe(true);
    expect(loadState()).toEqual(state);

    storage.removeItem(STORAGE_KEY);
    expect(data.has(STORAGE_KEY)).toBe(false);
    expect(loadState()).toEqual(createInitialState());
    expect(parseState(null)).toEqual(createInitialState());
  });

  test("survives quota failures and blocked storage without throwing", () => {
    const previous = JSON.stringify(createInitialState());
    const { storage, data } = memoryStorage({ [STORAGE_KEY]: previous });
    const quotaStorage: MemoryStorage = {
      ...storage,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    scope.window = { localStorage: quotaStorage };
    const state = createInitialState();
    state.hifzSettings.mode = "blind";
    expect(() => saveState(state)).not.toThrow();
    expect(data.get(STORAGE_KEY)).toBe(previous);
    expect(loadState().hifzSettings.mode).toBe("hidden");

    const blockedStorage: MemoryStorage = {
      ...storage,
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    scope.window = { localStorage: blockedStorage };
    expect(loadState()).toEqual(createInitialState());
  });
});
