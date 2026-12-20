import {
  MAX_HIFZ_RECENT,
  pruneHifzHistory,
  pruneHifzRuns,
  type HifzHistory,
  type HifzRecentEntry,
  type HifzRun,
  type HifzRunInsertion,
  type HifzRuns,
  type ProgressState,
} from "@/lib/storage";

export type {
  HifzHistory,
  HifzHistoryEntry,
  HifzMode,
  HifzRecentEntry,
  HifzRun,
  HifzRunInsertion,
  HifzRunWord,
  HifzRuns,
  HifzSettings,
} from "@/lib/storage";

export type HifzRecord = ProgressState["hifz"];
export type HifzEntry = HifzRecord[string];

/** new: never recited · weak: last recitation had mistakes · learning: one clean · memorised: 2+ clean, last clean. */
export type AyahStrength = "new" | "weak" | "learning" | "memorised";

/** Word-level result recorded for a Hifz attempt. */
export type HifzOutcome =
  | "correct"
  | "substituted"
  | "skipped"
  | "uncertain"
  | "self-corrected"
  | "added";

export interface HifzAttemptWord {
  wordId: string;
  surah: number;
  ayah: number;
  position: number;
  outcome: HifzOutcome;
  heard?: string | null;
}

export interface HifzAttemptInsertion {
  ayah: number;
  afterWordId?: string | null;
  beforeWordId?: string | null;
  heard: string;
  kind: string;
}

export interface HifzAttemptDetails {
  runId: string;
  surah: number;
  from: number;
  to: number;
  assisted: boolean;
  at?: string;
  outcomes: readonly { ayah: number; clean: boolean }[];
  words: readonly HifzAttemptWord[];
  insertions: readonly HifzAttemptInsertion[];
}

export type HifzMistakeEditAction = "dismiss" | "mark-missed";

export interface HifzMistakeEdit {
  runId: string;
  wordId: string;
  action: HifzMistakeEditAction;
}

export function ayahKey(surah: number, ayah: number): string {
  return `${surah}:${ayah}`;
}

export function ayahStrength(entry: HifzEntry | undefined): AyahStrength {
  if (!entry) return "new";
  if (!entry.lastClean) return "weak";
  return entry.clean >= 2 ? "memorised" : "learning";
}

/** Folds one recitation's ayah outcomes into the stored record. */
export function recordOutcomes(
  record: HifzRecord,
  surah: number,
  outcomes: readonly { ayah: number; clean: boolean }[],
  at: string,
): HifzRecord {
  const next = { ...record };
  for (const { ayah, clean } of outcomes) {
    const key = ayahKey(surah, ayah);
    const prev = next[key];
    next[key] = {
      clean: (prev?.clean ?? 0) + (clean ? 1 : 0),
      mistakes: (prev?.mistakes ?? 0) + (clean ? 0 : 1),
      lastClean: clean,
      lastAt: at,
    };
  }
  return next;
}

export function surahStrengths(
  record: HifzRecord,
  surah: number,
  ayahs: number,
): AyahStrength[] {
  return Array.from({ length: ayahs }, (_, i) =>
    ayahStrength(record[ayahKey(surah, i + 1)]),
  );
}

/** Generates a unique run id without requiring a secure context. */
export function createHifzRunId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isAyahWordClean(outcome: string): boolean {
  // Self-correction is retained as a reviewable event, but the final word was correct.
  return outcome === "correct" || outcome === "self-corrected";
}

/**
 * Whether an ayah was recited cleanly in a stored run: every recorded word is clean and no extra
 * word was inserted in that ayah.
 */
export function ayahCleanForRun(run: HifzRun, ayah: number): boolean {
  let found = false;
  for (const word of Object.values(run.words)) {
    if (word.ayah !== ayah) continue;
    found = true;
    if (!isAyahWordClean(word.outcome)) return false;
  }
  if (!found) return false;
  return !run.insertions.some((insertion) => insertion.ayah === ayah);
}

function latestAyahStatus(
  runs: HifzRuns,
  surah: number,
  ayah: number,
): { clean: boolean; at: string } | null {
  let latest: { clean: boolean; at: string } | null = null;
  for (const run of Object.values(runs)) {
    if (run.assisted || run.surah !== surah) continue;
    const outcome = run.ayahOutcomes.find((entry) => entry.ayah === ayah);
    if (!outcome) continue;
    if (!latest || run.at > latest.at) {
      latest = { clean: outcome.clean, at: run.at };
    }
  }
  return latest;
}

/**
 * Applies one recitation attempt to mastery, per-word history and recent runs. Duplicate run ids are
 * ignored so corrections and re-recordings never double count. Assisted attempts update history and
 * runs only, never ayah mastery.
 */
export function applyHifzAttempt(
  state: ProgressState,
  details: HifzAttemptDetails,
  now: string = new Date().toISOString(),
): ProgressState {
  if (!details.runId || state.hifzRuns[details.runId]) return state;
  const at = details.at ?? now;

  const outcomeMap = new Map<number, boolean>();
  for (const outcome of details.outcomes) {
    if (Number.isInteger(outcome.ayah) && outcome.ayah > 0) {
      outcomeMap.set(outcome.ayah, outcome.clean);
    }
  }
  const rawOutcomes = [...outcomeMap].map(([ayah, clean]) => ({ ayah, clean }));

  const wordMap = new Map<string, HifzAttemptWord>();
  for (const word of details.words) {
    if (word.wordId) wordMap.set(word.wordId, word);
  }
  const words = [...wordMap.values()];

  const insertions: HifzRunInsertion[] = details.insertions.map(
    (insertion) => ({
      ayah: insertion.ayah,
      afterWordId: insertion.afterWordId ?? null,
      beforeWordId: insertion.beforeWordId ?? null,
      heard: insertion.heard,
      kind: insertion.kind,
    }),
  );

  // Only ayahs with recorded words count as reached when words were supplied. Extra words count
  // against a clean attempt.
  const reachedAyahs = new Set(words.map((word) => word.ayah));
  const insertionAyahs = new Set(insertions.map((insertion) => insertion.ayah));
  const outcomes =
    words.length > 0
      ? rawOutcomes
          .filter((outcome) => reachedAyahs.has(outcome.ayah))
          .map((outcome) =>
            outcome.clean && insertionAyahs.has(outcome.ayah)
              ? { ayah: outcome.ayah, clean: false }
              : outcome,
          )
      : rawOutcomes;

  const runWords: HifzRun["words"] = {};
  for (const word of words) {
    runWords[word.wordId] = {
      ayah: word.ayah,
      outcome: word.outcome,
      heard: word.heard ?? null,
    };
  }

  const run: HifzRun = {
    surah: details.surah,
    from: details.from,
    to: details.to,
    at,
    assisted: details.assisted,
    ayahOutcomes: outcomes,
    words: runWords,
    insertions,
  };
  const hifzRuns = pruneHifzRuns({ ...state.hifzRuns, [details.runId]: run });

  let hifzHistory = state.hifzHistory;
  if (words.length > 0) {
    const nextHistory: HifzHistory = { ...state.hifzHistory };
    for (const word of words) {
      const prev = nextHistory[word.wordId];
      const recentEntry: HifzRecentEntry = {
        runId: details.runId,
        at,
        outcome: word.outcome,
        heard: word.heard ?? null,
        assisted: details.assisted,
      };
      nextHistory[word.wordId] = {
        attempts: (prev?.attempts ?? 0) + 1,
        correct: (prev?.correct ?? 0) + (word.outcome === "correct" ? 1 : 0),
        mistakes: (prev?.mistakes ?? 0) + (word.outcome === "correct" ? 0 : 1),
        lastOutcome: word.outcome,
        lastAt: at,
        recent: [...(prev?.recent ?? []), recentEntry].slice(-MAX_HIFZ_RECENT),
      };
    }
    hifzHistory = pruneHifzHistory(nextHistory);
  }

  let hifz = state.hifz;
  if (!details.assisted && outcomes.length > 0) {
    hifz = recordOutcomes(state.hifz, details.surah, outcomes, at);
  }

  return { ...state, hifz, hifzHistory, hifzRuns };
}

/**
 * Adjusts a recorded word outcome in a run. "dismiss" marks a false flag as correct; "mark-missed"
 * marks a missed mistake as substituted. Reversing the edit restores the earlier counts without
 * double counting. Assisted runs never change ayah mastery.
 */
export function applyHifzMistakeEdit(
  state: ProgressState,
  edit: HifzMistakeEdit,
): ProgressState {
  const run = state.hifzRuns[edit.runId];
  if (!run) return state;
  const word = run.words[edit.wordId];
  if (!word) return state;
  const targetOutcome: HifzOutcome =
    edit.action === "dismiss" ? "correct" : "substituted";
  if (word.outcome === targetOutcome) return state;

  const previousOutcome = word.outcome;
  const ayah = word.ayah;
  const previousAyahOutcome = run.ayahOutcomes.find(
    (entry) => entry.ayah === ayah,
  );
  const wasClean = previousAyahOutcome
    ? previousAyahOutcome.clean
    : ayahCleanForRun(run, ayah);

  const nextRun: HifzRun = {
    ...run,
    words: {
      ...run.words,
      [edit.wordId]: { ...word, outcome: targetOutcome },
    },
  };
  const nowClean = ayahCleanForRun(nextRun, ayah);
  nextRun.ayahOutcomes = previousAyahOutcome
    ? run.ayahOutcomes.map((entry) =>
        entry.ayah === ayah ? { ...entry, clean: nowClean } : entry,
      )
    : [...run.ayahOutcomes, { ayah, clean: nowClean }];

  const hifzRuns = { ...state.hifzRuns, [edit.runId]: nextRun };

  let hifz = state.hifz;
  if (!run.assisted && wasClean !== nowClean) {
    const key = ayahKey(run.surah, ayah);
    const prev = state.hifz[key];
    const base = prev ?? {
      clean: 0,
      mistakes: 0,
      lastClean: false,
      lastAt: run.at,
    };
    const cleanDelta = (nowClean ? 1 : 0) - (wasClean ? 1 : 0);
    const nextEntry: HifzEntry = {
      clean: Math.max(0, base.clean + cleanDelta),
      mistakes: Math.max(0, base.mistakes - cleanDelta),
      lastClean: base.lastClean,
      lastAt: base.lastAt,
    };
    const latest = latestAyahStatus(hifzRuns, run.surah, ayah);
    if (latest) {
      nextEntry.lastClean = latest.clean;
      nextEntry.lastAt = latest.at;
    } else {
      nextEntry.lastClean = nowClean;
      nextEntry.lastAt = run.at;
    }
    hifz = { ...state.hifz, [key]: nextEntry };
  }

  let hifzHistory = state.hifzHistory;
  const historyEntry = state.hifzHistory[edit.wordId];
  const wasCorrect = previousOutcome === "correct";
  const isCorrect = targetOutcome === "correct";
  if (historyEntry) {
    const recent = historyEntry.recent.map((entry) =>
      entry.runId === edit.runId ? { ...entry, outcome: targetOutcome } : entry,
    );
    const matching = historyEntry.recent
      .map((entry, index) => (entry.runId === edit.runId ? index : -1))
      .filter((index) => index >= 0);
    const isLatest =
      matching.length > 0
        ? matching[matching.length - 1] === historyEntry.recent.length - 1
        : historyEntry.lastAt <= run.at;
    hifzHistory = pruneHifzHistory({
      ...state.hifzHistory,
      [edit.wordId]: {
        ...historyEntry,
        correct: Math.max(
          0,
          historyEntry.correct + (isCorrect ? 1 : 0) - (wasCorrect ? 1 : 0),
        ),
        mistakes: Math.max(
          0,
          historyEntry.mistakes + (isCorrect ? 0 : 1) - (wasCorrect ? 0 : 1),
        ),
        lastOutcome: isLatest ? targetOutcome : historyEntry.lastOutcome,
        recent,
      },
    });
  } else {
    const recentEntry: HifzRecentEntry = {
      runId: edit.runId,
      at: run.at,
      outcome: targetOutcome,
      heard: word.heard ?? null,
      assisted: run.assisted,
    };
    hifzHistory = pruneHifzHistory({
      ...state.hifzHistory,
      [edit.wordId]: {
        attempts: 1,
        correct: isCorrect ? 1 : 0,
        mistakes: isCorrect ? 0 : 1,
        lastOutcome: targetOutcome,
        lastAt: run.at,
        recent: [recentEntry],
      },
    });
  }

  return { ...state, hifz, hifzHistory, hifzRuns };
}

/** The opposite edit, for undo. */
export function undoHifzMistakeEdit(edit: HifzMistakeEdit): HifzMistakeEdit {
  return {
    ...edit,
    action: edit.action === "dismiss" ? "mark-missed" : "dismiss",
  };
}
