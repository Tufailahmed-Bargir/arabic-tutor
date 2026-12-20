import { z } from "zod";

const cardSchema = z.object({
  ease: z.number(),
  interval: z.number(),
  reps: z.number(),
  lapses: z.number(),
  due: z.string(),
});

/** Bounds that keep Hifz history from growing without limit in localStorage. */
export const MAX_HIFZ_RECENT = 20;
export const MAX_HIFZ_HISTORY_WORDS = 3000;
export const MAX_HIFZ_RUNS = 30;

export type HifzMode = "hidden" | "follow" | "blind";

export const DEFAULT_HIFZ_SETTINGS: {
  mode: HifzMode;
  pauseOnError: boolean;
  alerts: boolean;
} = {
  mode: "hidden",
  pauseOnError: false,
  alerts: true,
};

const hifzRecentSchema = z.object({
  runId: z.string().default(""),
  at: z.string().default(""),
  outcome: z.string().default("correct"),
  heard: z.string().nullable().optional(),
  assisted: z.boolean().default(false),
});

const hifzHistoryEntrySchema = z.object({
  attempts: z.number().int().nonnegative().default(0),
  correct: z.number().int().nonnegative().default(0),
  mistakes: z.number().int().nonnegative().default(0),
  lastOutcome: z.string().default("correct"),
  lastAt: z.string().default(""),
  recent: z.array(hifzRecentSchema).default([]).catch([]),
});

const hifzHistorySchema = z.record(z.string(), hifzHistoryEntrySchema);

const hifzRunWordSchema = z.object({
  ayah: z.number().int(),
  outcome: z.string().default("correct"),
  heard: z.string().nullable().optional(),
});

const hifzRunInsertionSchema = z.object({
  ayah: z.number().int(),
  afterWordId: z.string().nullable().optional(),
  beforeWordId: z.string().nullable().optional(),
  heard: z.string().default(""),
  kind: z.string().default("added"),
});

const hifzRunSchema = z.object({
  surah: z.number().int().min(1).max(114),
  from: z.number().int().min(1),
  to: z.number().int().min(1),
  at: z.string(),
  assisted: z.boolean().default(false),
  ayahOutcomes: z
    .array(
      z.object({
        ayah: z.number().int().min(1),
        clean: z.boolean(),
      }),
    )
    .default([])
    .catch([]),
  words: z.record(z.string(), hifzRunWordSchema).default({}).catch({}),
  insertions: z.array(hifzRunInsertionSchema).default([]).catch([]),
});

const hifzRunsSchema = z.record(z.string(), hifzRunSchema);

const hifzSettingsSchema = z.object({
  mode: z.enum(["hidden", "follow", "blind"]).default("hidden").catch("hidden"),
  pauseOnError: z.boolean().default(false).catch(false),
  alerts: z.boolean().default(true).catch(true),
});

export type HifzHistory = z.infer<typeof hifzHistorySchema>;
export type HifzHistoryEntry = z.infer<typeof hifzHistoryEntrySchema>;
export type HifzRecentEntry = z.infer<typeof hifzRecentSchema>;
export type HifzRuns = z.infer<typeof hifzRunsSchema>;
export type HifzRun = z.infer<typeof hifzRunSchema>;
export type HifzRunWord = z.infer<typeof hifzRunWordSchema>;
export type HifzRunInsertion = z.infer<typeof hifzRunInsertionSchema>;
export type HifzSettings = z.infer<typeof hifzSettingsSchema>;

/** Trims per-word recent entries and globally prunes history to the newest words. */
export function pruneHifzHistory(history: HifzHistory): HifzHistory {
  const entries = Object.entries(history);
  let trimmed = false;
  const bounded: HifzHistory = {};
  for (const [wordId, entry] of entries) {
    if (entry.recent.length > MAX_HIFZ_RECENT) {
      trimmed = true;
      bounded[wordId] = {
        ...entry,
        recent: entry.recent.slice(-MAX_HIFZ_RECENT),
      };
    } else {
      bounded[wordId] = entry;
    }
  }
  if (entries.length <= MAX_HIFZ_HISTORY_WORDS) {
    return trimmed ? bounded : history;
  }
  const newest = Object.entries(bounded)
    .sort(([, a], [, b]) => b.lastAt.localeCompare(a.lastAt))
    .slice(0, MAX_HIFZ_HISTORY_WORDS);
  return Object.fromEntries(newest);
}

/** Keeps the newest runs by timestamp. */
export function pruneHifzRuns(runs: HifzRuns): HifzRuns {
  const entries = Object.entries(runs);
  if (entries.length <= MAX_HIFZ_RUNS) return runs;
  entries.sort(([, a], [, b]) => b.at.localeCompare(a.at));
  return Object.fromEntries(entries.slice(0, MAX_HIFZ_RUNS));
}

export const progressSchema = z.object({
  version: z.literal(1),
  readingGroups: z
    .array(z.number().int().min(0).max(7))
    .optional()
    .catch(undefined),
  videoCourses: z
    .record(
      z.string(),
      z.object({
        current: z.string(),
        done: z.array(z.string()),
        playback: z
          .record(
            z.string(),
            z.object({
              position: z.number().nonnegative(),
              ranges: z.array(
                z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
              ),
            }),
          )
          .optional()
          .catch(undefined),
      }),
    )
    .optional()
    .catch(undefined),
  completed: z.record(
    z.string(),
    z.object({ completedAt: z.string(), score: z.number() }),
  ),
  cards: z.record(z.string(), cardSchema),
  streak: z.object({
    current: z.number(),
    longest: z.number(),
    lastDate: z.string().nullable(),
  }),
  activity: z.record(z.string(), z.number()),
  prefs: z.object({
    showHarakat: z.boolean(),
    showTranslit: z.boolean(),
  }),
  talkSessions: z.number(),
  // Added after v1 shipped: defaults keep progress saved by earlier builds intact.
  practice: z
    .record(
      z.string(),
      z.object({
        reviewDone: z.boolean().default(false),
        speakDone: z.boolean().default(false),
        talkDone: z.boolean().default(false),
        spoken: z.number().default(0),
      }),
    )
    .default({}),
  // Checkpoint quizzes and speaking missions, keyed "checkpoint:<unit>" / "mission:<scenario>".
  challenges: z
    .record(
      z.string(),
      z.object({ completedAt: z.string(), score: z.number() }),
    )
    .default({}),
  // Hifz recitation results per ayah, keyed "<surah>:<ayah>".
  hifz: z
    .record(
      z.string(),
      z.object({
        clean: z.number(),
        mistakes: z.number(),
        lastClean: z.boolean(),
        lastAt: z.string(),
      }),
    )
    .default({})
    .catch({}),
  // Per-word Hifz attempt history, keyed "surah:ayah:position".
  hifzHistory: hifzHistorySchema
    .default({})
    .catch({})
    .transform(pruneHifzHistory),
  // Recent Hifz runs, keyed by run id; kept for mistake corrections and dedupe.
  hifzRuns: hifzRunsSchema.default({}).catch({}).transform(pruneHifzRuns),
  // Persisted Hifz practice preferences.
  hifzSettings: hifzSettingsSchema
    .default(DEFAULT_HIFZ_SETTINGS)
    .catch(DEFAULT_HIFZ_SETTINGS),
});

export type ProgressState = z.infer<typeof progressSchema>;

export const STORAGE_KEY = "arabic.progress.v1";

export function createInitialState(): ProgressState {
  return {
    version: 1,
    completed: {},
    cards: {},
    streak: { current: 0, longest: 0, lastDate: null },
    activity: {},
    prefs: { showHarakat: true, showTranslit: true },
    talkSessions: 0,
    practice: {},
    challenges: {},
    hifz: {},
    hifzHistory: {},
    hifzRuns: {},
    hifzSettings: { ...DEFAULT_HIFZ_SETTINGS },
  };
}

/** Parses a stored blob; anything unreadable falls back to a fresh state. */
export function parseState(raw: string | null): ProgressState {
  if (!raw) return createInitialState();
  try {
    const parsed = progressSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : createInitialState();
  } catch {
    return createInitialState();
  }
}

export function loadState(): ProgressState {
  try {
    return parseState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return createInitialState();
  }
}

export function saveState(state: ProgressState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be full or blocked (private mode); progress then lasts for this session only.
  }
}
