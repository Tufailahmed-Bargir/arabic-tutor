"use client";

import { mergeRanges, covered } from "@/features/subjects/time";
import { useSyncExternalStore } from "react";
import { PASS_SCORE } from "@/features/learn/pass-score";
import { getLesson } from "@/features/curriculum/lessons";
import {
  applyHifzAttempt,
  applyHifzMistakeEdit,
  createHifzRunId,
  type HifzAttemptDetails,
  type HifzMistakeEdit,
} from "@/features/hifz/progress";
import { toDateKey, addDays } from "@/lib/date";
import { isDue, newCard, review, type Rating } from "@/lib/srs";
import {
  STORAGE_KEY,
  createInitialState,
  loadState,
  saveState,
  type HifzSettings,
  type ProgressState,
} from "@/lib/storage";

let state: ProgressState | null = null;
const listeners = new Set<() => void>();

function current(): ProgressState {
  if (state === null) state = loadState();
  return state;
}

function commit(next: ProgressState) {
  state = next;
  saveState(next);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      state = loadState();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Non-hook read of the current state, for event handlers and tests. */
export function getProgress(): ProgressState {
  return current();
}

/** Null on the server and during hydration, so callers render skeletons. */
export function useProgress(): ProgressState | null {
  return useSyncExternalStore(subscribe, current, () => null);
}

function withActivity(s: ProgressState, today: string): ProgressState {
  const activity = { ...s.activity, [today]: (s.activity[today] ?? 0) + 1 };
  const { lastDate, current: cur, longest } = s.streak;
  if (lastDate === today) return { ...s, activity };
  const next = lastDate === addDays(today, -1) ? cur + 1 : 1;
  return {
    ...s,
    activity,
    streak: {
      current: next,
      longest: Math.max(longest, next),
      lastDate: today,
    },
  };
}

export type PracticeDay = ProgressState["practice"][string];

const EMPTY_PRACTICE: PracticeDay = {
  reviewDone: false,
  speakDone: false,
  talkDone: false,
  spoken: 0,
};

export function todayPractice(s: ProgressState, today: string): PracticeDay {
  return s.practice[today] ?? EMPTY_PRACTICE;
}

function patchPractice(
  s: ProgressState,
  today: string,
  patch: Partial<PracticeDay>,
): ProgressState["practice"] {
  return { ...s.practice, [today]: { ...todayPractice(s, today), ...patch } };
}

export function isPracticeComplete(day: PracticeDay): boolean {
  return day.reviewDone && day.speakDone && day.talkDone;
}

export const progressActions = {
  finishReading(index: number) {
    const s = current();
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index > 7 ||
      s.readingGroups?.includes(index)
    )
      return;
    commit(
      withActivity(
        { ...s, readingGroups: [...(s.readingGroups ?? []), index] },
        toDateKey(),
      ),
    );
  },
  watchVideo(
    slug: string,
    id: string,
    length: number,
    from: number,
    to: number,
  ) {
    const state = current();
    const old = state.videoCourses?.[slug];
    if (old?.done.includes(id) || from < 0 || to <= from || to > length) return;
    const ranges = mergeRanges(old?.playback?.[id]?.ranges ?? [], from, to);
    const done = old?.done ?? [];
    const finished = covered(ranges) >= length - 2;
    const record = {
      current: old?.current ?? id,
      done: finished ? [...done, id] : done,
      playback: { ...old?.playback, [id]: { position: to, ranges } },
    };
    commit({
      ...state,
      videoCourses: { ...state.videoCourses, [slug]: record },
    });
  },
  setCourse(slug: string, currentVideo: string, done: string[]) {
    const state = current();
    const old = state.videoCourses?.[slug];
    const playback = { ...old?.playback };
    if (old?.done.includes(currentVideo) && !done.includes(currentVideo)) {
      delete playback[currentVideo];
    }
    commit({
      ...state,
      videoCourses: {
        ...state.videoCourses,
        [slug]: { playback, current: currentVideo, done },
      },
    });
  },
  completeLesson(day: number, score: number) {
    if (!Number.isInteger(score) || score < PASS_SCORE || score > 100) return;
    const lesson = getLesson(day);
    if (!lesson) return;
    const today = toDateKey();
    const s = current();
    const cards = { ...s.cards };
    for (const w of lesson.words) cards[w.id] ??= newCard(today);
    const previous = s.completed[String(day)];
    commit(
      withActivity(
        {
          ...s,
          cards,
          completed: {
            ...s.completed,
            [String(day)]: {
              completedAt: previous?.completedAt ?? new Date().toISOString(),
              score: Math.max(previous?.score ?? 0, score),
            },
          },
        },
        today,
      ),
    );
  },

  rateCard(wordId: string, rating: Rating) {
    const today = toDateKey();
    const s = current();
    const card = s.cards[wordId] ?? newCard(today);
    commit(
      withActivity(
        { ...s, cards: { ...s.cards, [wordId]: review(card, rating, today) } },
        today,
      ),
    );
  },

  /** Counts a finished practice round towards today's streak and activity. */
  recordActivity() {
    const today = toDateKey();
    commit(withActivity(current(), today));
  },

  setPrefs(prefs: Partial<ProgressState["prefs"]>) {
    const s = current();
    commit({ ...s, prefs: { ...s.prefs, ...prefs } });
  },

  recordTalkSession() {
    const today = toDateKey();
    const s = current();
    commit(
      withActivity(
        {
          ...s,
          talkSessions: s.talkSessions + 1,
          practice: patchPractice(s, today, { talkDone: true }),
        },
        today,
      ),
    );
  },

  /** Updates today's daily-practice checklist. */
  updatePractice(patch: Partial<PracticeDay>) {
    const today = toDateKey();
    const s = current();
    commit({ ...s, practice: patchPractice(s, today, patch) });
  },

  /**
   * Counts a spoken drill. The card is only rescheduled when it already exists and is due, so a
   * word reviewed earlier today is not scheduled twice and unstudied words never become cards.
   */
  rateSpoken(wordId: string, rating: Rating) {
    const today = toDateKey();
    const s = current();
    const card = s.cards[wordId];
    const cards =
      card && isDue(card, today)
        ? { ...s.cards, [wordId]: review(card, rating, today) }
        : s.cards;
    const day = todayPractice(s, today);
    commit(
      withActivity(
        {
          ...s,
          cards,
          practice: patchPractice(s, today, { spoken: day.spoken + 1 }),
        },
        today,
      ),
    );
  },

  /** Records a finished challenge, keeping the best score and the first completion date. */
  completeChallenge(id: string, score: number) {
    const today = toDateKey();
    const s = current();
    const previous = s.challenges[id];
    commit(
      withActivity(
        {
          ...s,
          challenges: {
            ...s.challenges,
            [id]: {
              completedAt: previous?.completedAt ?? new Date().toISOString(),
              score: Math.max(previous?.score ?? 0, score),
            },
          },
        },
        today,
      ),
    );
  },

  /** Records a full Hifz attempt, including word history, runs and ayah mastery. */
  recordHifzAttempt(details: HifzAttemptDetails) {
    const s = current();
    if (s.hifzRuns[details.runId]) return;
    const next = applyHifzAttempt(s, details);
    if (next === s) return;
    commit(withActivity(next, toDateKey()));
  },

  /** Records which ayat of a hifz recitation were clean and which had mistakes. */
  recordHifz(
    surah: number,
    outcomes: readonly { ayah: number; clean: boolean }[],
  ) {
    if (outcomes.length === 0) return;
    const ayahs = outcomes.map((outcome) => outcome.ayah);
    const details: HifzAttemptDetails = {
      runId: createHifzRunId(),
      surah,
      from: Math.min(...ayahs),
      to: Math.max(...ayahs),
      assisted: false,
      outcomes,
      words: [],
      insertions: [],
    };
    const s = current();
    const next = applyHifzAttempt(s, details);
    if (next === s) return;
    commit(withActivity(next, toDateKey()));
  },

  /** Dismisses a false mistake flag or marks a missed mistake, keeping counts exact. */
  editHifzMistake(edit: HifzMistakeEdit) {
    const s = current();
    const next = applyHifzMistakeEdit(s, edit);
    if (next === s) return;
    commit(next);
  },

  setHifzSettings(patch: Partial<HifzSettings>) {
    const s = current();
    const old = s.hifzSettings;
    const next = { ...old };
    if (
      patch.mode === "hidden" ||
      patch.mode === "follow" ||
      patch.mode === "blind"
    ) {
      next.mode = patch.mode;
    }
    if (typeof patch.pauseOnError === "boolean") {
      next.pauseOnError = patch.pauseOnError;
    }
    if (typeof patch.alerts === "boolean") next.alerts = patch.alerts;
    if (
      next.mode === old.mode &&
      next.pauseOnError === old.pauseOnError &&
      next.alerts === old.alerts
    ) {
      return;
    }
    commit({ ...s, hifzSettings: next });
  },

  /** Deletes Hifz progress, word history and runs, leaving courses, lessons and cards intact. */
  clearHifz() {
    const s = current();
    if (
      Object.keys(s.hifz).length === 0 &&
      Object.keys(s.hifzHistory).length === 0 &&
      Object.keys(s.hifzRuns).length === 0
    ) {
      return;
    }
    commit({ ...s, hifz: {}, hifzHistory: {}, hifzRuns: {} });
  },

  reset() {
    commit(createInitialState());
  },
};

export function dueWordIds(s: ProgressState, today: string): string[] {
  return Object.entries(s.cards)
    .filter(([, card]) => isDue(card, today))
    .map(([id]) => id);
}
