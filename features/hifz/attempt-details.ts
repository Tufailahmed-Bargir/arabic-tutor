import type {
  HifzAttemptDetails,
  HifzAttemptInsertion,
  HifzAttemptWord,
  HifzOutcome,
} from "./progress";
import type { WordResult } from "./align";
import type { HifzSession, HifzSummary } from "./session";
import type { QuranWord } from "./types";

export interface AttemptDetailsInput {
  session: HifzSession;
  summary: HifzSummary;
  words: readonly QuranWord[];
  runId: string;
  /** True for follow-along or any hint, Peek or Reveal-ayah use. */
  assisted: boolean;
  surah: number;
  from: number;
  to: number;
  at?: string;
}

function outcomeFor(result: WordResult): HifzOutcome {
  if (result.status === "correct") {
    return result.corrected || result.outcome === "self-corrected"
      ? "self-corrected"
      : "correct";
  }
  if (result.status === "wrong") return "substituted";
  if (result.status === "skipped") return "skipped";
  return "uncertain";
}

/**
 * Converts a settled recitation session into the bounded record saved by
 * `progressActions.recordHifzAttempt`. Unreached words are deliberately omitted: they were never
 * tested, so they must not appear as clean or mistaken history.
 */
export function buildHifzAttemptDetails({
  session,
  summary,
  words,
  runId,
  assisted,
  surah,
  from,
  to,
  at,
}: AttemptDetailsInput): HifzAttemptDetails {
  const attemptWords: HifzAttemptWord[] = [];
  words.forEach((word, index) => {
    const result = session.results[index];
    if (!result) return;
    attemptWords.push({
      wordId: word.id,
      surah: word.surah,
      ayah: word.ayah,
      position: word.position,
      outcome: outcomeFor(result),
      heard: result.heard,
    });
  });

  const insertions: HifzAttemptInsertion[] = summary.insertions.map(
    (insertion) => ({
      ayah: insertion.ayah,
      afterWordId: insertion.afterWordId,
      beforeWordId: insertion.beforeWordId,
      heard: insertion.heard,
      kind: insertion.kind,
    }),
  );

  return {
    runId,
    surah,
    from,
    to,
    assisted,
    at,
    outcomes: summary.ayahOutcomes,
    words: attemptWords,
    insertions,
  };
}
