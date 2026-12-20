import type { WordResult } from "./align";
import type { HifzMistakeEditAction } from "./progress";
import { summarize, type HifzSession, type HifzSummary } from "./session";
import type { QuranWord } from "./types";

export interface SessionWordEdit {
  session: HifzSession;
  summary: HifzSummary;
  index: number;
  previous: WordResult;
}

function findIndex(words: readonly QuranWord[], wordId: string): number {
  return words.findIndex((word) => word.id === wordId);
}

/**
 * Applies a "dismiss false flag" or "mark missed" edit to a copy of a settled session and
 * recomputes the summary, so totals, accuracy, first-pass count and ayah clean outcomes all reflect
 * the correction. Unreached words and no-op edits return null.
 */
export function editSessionWord(
  session: HifzSession,
  words: readonly QuranWord[],
  wordId: string,
  action: HifzMistakeEditAction,
): SessionWordEdit | null {
  const index = findIndex(words, wordId);
  if (index < 0) return null;
  const previous = session.results[index];
  if (!previous) return null;

  if (action === "dismiss" && previous.status === "correct") return null;
  if (action === "mark-missed" && previous.status === "wrong") return null;

  const next: WordResult =
    action === "dismiss"
      ? { status: "correct", heard: previous.heard }
      : { status: "wrong", heard: previous.heard, outcome: "substituted" };

  const results = session.results.slice();
  results[index] = next;
  const nextSession: HifzSession = { ...session, results };

  return {
    session: nextSession,
    summary: summarize(words, nextSession),
    index,
    previous,
  };
}

/**
 * Undo applies the opposite persisted edit, matching `undoHifzMistakeEdit` on the backend. A
 * dismissed skipped/uncertain word therefore returns as substituted, while a dismissed wrong word
 * and a marked correct word restore to their earlier outcome.
 */
export function undoSessionWordEdit(
  session: HifzSession,
  words: readonly QuranWord[],
  wordId: string,
  action: HifzMistakeEditAction,
): SessionWordEdit | null {
  return editSessionWord(
    session,
    words,
    wordId,
    action === "dismiss" ? "mark-missed" : "dismiss",
  );
}
