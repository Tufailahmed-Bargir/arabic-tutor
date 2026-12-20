import type { HifzHistory, HifzRecentEntry } from "@/lib/storage";

export const DEFAULT_REVIEW_LIMIT = 20;

export interface ParsedWordId {
  surah: number;
  ayah: number;
  position: number;
}

export type ReviewPriority = "high" | "medium";

export interface ReviewItem {
  wordId: string;
  surah: number;
  ayah: number;
  position: number;
  attempts: number;
  correct: number;
  mistakes: number;
  /** Unassisted mistakes within the bounded recent window (or all mistakes for legacy entries). */
  unassistedMistakes: number;
  assistedMistakes: number;
  lastAt: string;
  lastOutcome: string;
  score: number;
  priority: ReviewPriority;
  recent: HifzRecentEntry[];
}

/** Parses "surah:ayah:position" into positive integers, or null when malformed. */
export function parseWordId(wordId: string): ParsedWordId | null {
  const parts = wordId.split(":");
  if (parts.length !== 3) return null;
  const [surahText, ayahText, positionText] = parts;
  if (
    !/^\d+$/.test(surahText ?? "") ||
    !/^\d+$/.test(ayahText ?? "") ||
    !/^\d+$/.test(positionText ?? "")
  ) {
    return null;
  }
  const surah = Number(surahText);
  const ayah = Number(ayahText);
  const position = Number(positionText);
  if (
    !Number.isSafeInteger(surah) ||
    !Number.isSafeInteger(ayah) ||
    !Number.isSafeInteger(position) ||
    surah < 1 ||
    surah > 114 ||
    ayah < 1 ||
    position < 1
  ) {
    return null;
  }
  return { surah, ayah, position };
}

/**
 * Ranks words with recurring unassisted mistakes first (2+ before 1), then most recent, then
 * word id. Words with only assisted attempts or no active unassisted mistakes are excluded.
 */
export function buildReviewQueue(
  history: HifzHistory,
  limit: number = DEFAULT_REVIEW_LIMIT,
): ReviewItem[] {
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  if (max <= 0) return [];

  const items: ReviewItem[] = [];
  for (const [wordId, entry] of Object.entries(history)) {
    const parsed = parseWordId(wordId);
    if (!parsed) continue;
    if (entry.mistakes <= 0) continue;

    const hasRecent = entry.recent.length > 0;
    const assistedOnly =
      hasRecent && entry.recent.every((recent) => recent.assisted);
    if (assistedOnly) continue;

    const unassistedMistakes = hasRecent
      ? entry.recent.filter(
          (recent) => !recent.assisted && recent.outcome !== "correct",
        ).length
      : entry.mistakes;
    const assistedMistakes = entry.recent.filter(
      (recent) => recent.assisted && recent.outcome !== "correct",
    ).length;
    const activeMistakes = hasRecent ? unassistedMistakes : entry.mistakes;
    if (activeMistakes <= 0) continue;

    const recurring = activeMistakes >= 2;
    const timestamp = Date.parse(entry.lastAt);
    const recency = Number.isFinite(timestamp) ? timestamp : 0;
    const tier = recurring ? 2 : 1;
    items.push({
      wordId,
      surah: parsed.surah,
      ayah: parsed.ayah,
      position: parsed.position,
      attempts: entry.attempts,
      correct: entry.correct,
      mistakes: entry.mistakes,
      unassistedMistakes,
      assistedMistakes,
      lastAt: entry.lastAt,
      lastOutcome: entry.lastOutcome,
      score: tier * 1e15 + recency,
      priority: recurring ? "high" : "medium",
      recent: [...entry.recent],
    });
  }

  items.sort((a, b) => {
    const tierA = a.priority === "high" ? 2 : 1;
    const tierB = b.priority === "high" ? 2 : 1;
    if (tierA !== tierB) return tierB - tierA;
    if (a.lastAt !== b.lastAt) return b.lastAt.localeCompare(a.lastAt);
    return a.wordId.localeCompare(b.wordId);
  });

  return items.slice(0, max);
}

export interface AyahRange {
  surah: number;
  from: number;
  to: number;
}

/** Clamps a retry/open passage around an ayah to the surah's bounds. */
export function surroundingAyahRange(
  surah: number,
  ayah: number,
  ayahCount: number,
  context = 1,
): AyahRange {
  const count = Number.isFinite(ayahCount)
    ? Math.max(1, Math.floor(ayahCount))
    : 1;
  const center = Number.isFinite(ayah)
    ? Math.min(Math.max(1, Math.floor(ayah)), count)
    : 1;
  const span = Number.isFinite(context) ? Math.max(0, Math.floor(context)) : 1;
  return {
    surah,
    from: Math.max(1, center - span),
    to: Math.min(count, center + span),
  };
}

/** Convenience helper for opening a review item with surrounding ayat. */
export function reviewItemRange(
  item: Pick<ReviewItem, "surah" | "ayah">,
  ayahCount: number,
  context = 1,
): AyahRange {
  return surroundingAyahRange(item.surah, item.ayah, ayahCount, context);
}
