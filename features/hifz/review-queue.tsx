"use client";

import { ListChecks, Repeat } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useProgress } from "@/features/progress/use-progress";
import { getSurah } from "./quran";
import { buildReviewQueue, reviewItemRange, type ReviewItem } from "./review";
import type { Passage } from "./setup-form";

const OUTCOME_LABELS: Record<string, string> = {
  correct: "Correct",
  substituted: "Substituted",
  skipped: "Skipped",
  uncertain: "Uncertain",
  "self-corrected": "Self-corrected",
  added: "Added",
};

interface ReviewQueueProps {
  /** Opens the item's ayah with surrounding context and focuses the word for recheck. */
  onOpen: (passage: Passage, focusWordId: string) => void;
}

function ReviewRow({
  item,
  onOpen,
}: {
  item: ReviewItem;
  onOpen: ReviewQueueProps["onOpen"];
}) {
  const surah = getSurah(item.surah);
  const surahName = surah?.name ?? `Surah ${item.surah}`;
  const lastOutcome =
    OUTCOME_LABELS[item.lastOutcome] ?? item.lastOutcome ?? "Unknown";
  const recurring = item.priority === "high";

  function openWithContext() {
    if (!surah) return;
    const range = reviewItemRange(item, surah.ayahs, 1);
    onOpen(range, item.wordId);
  }

  return (
    <li className="bg-muted/20 flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">
            {surahName}{" "}
            <span lang="ar" className="font-arabic text-muted-foreground">
              {surah?.arabic}
            </span>
          </p>
          <Badge variant={recurring ? "destructive" : "secondary"}>
            {recurring ? "Recurring" : "Needs review"}
          </Badge>
        </div>
        <p className="text-muted-foreground text-xs">
          Ayah {item.ayah} · Word {item.position} · {item.wordId}
        </p>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <div className="flex gap-1">
            <dt className="text-muted-foreground">Mistakes:</dt>
            <dd className="font-medium tabular-nums">{item.mistakes}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-muted-foreground">Attempts:</dt>
            <dd className="font-medium tabular-nums">{item.attempts}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-muted-foreground">Unassisted mistakes:</dt>
            <dd className="font-medium tabular-nums">
              {item.unassistedMistakes}
            </dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-muted-foreground">Last outcome:</dt>
            <dd className="font-medium">{lastOutcome}</dd>
          </div>
        </dl>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={openWithContext}
        disabled={!surah}
        aria-label={`Open ${surahName}, ayah ${item.ayah}, word ${item.position}, with surrounding ayat`}
      >
        Open with context
      </Button>
    </li>
  );
}

/**
 * Ranked review queue from bounded per-word history. Recurring unassisted mistakes come first;
 * assisted-only practice is never surfaced as a weakness.
 */
export function ReviewQueue({ onOpen }: ReviewQueueProps) {
  const progress = useProgress();

  if (!progress) {
    return (
      <section
        aria-labelledby="hifz-review-title"
        className="bg-card space-y-4 rounded-2xl border p-4 shadow-sm sm:p-6"
      >
        <div className="space-y-1">
          <h2 id="hifz-review-title" className="text-lg font-semibold">
            Review queue
          </h2>
          <Skeleton className="h-4 w-52" />
        </div>
        <Skeleton className="h-20 w-full" />
      </section>
    );
  }

  const items = buildReviewQueue(progress.hifzHistory);

  return (
    <section
      aria-labelledby="hifz-review-title"
      className="bg-card space-y-4 rounded-2xl border p-4 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2
            id="hifz-review-title"
            className="flex items-center gap-2 text-lg font-semibold"
          >
            <ListChecks className="size-4" aria-hidden />
            Review queue
          </h2>
          <p className="text-muted-foreground text-xs">
            Words with unassisted mistakes, recurring ones first. Open an ayah
            with context and retry the word.
          </p>
        </div>
        {items.length > 0 && (
          <Badge variant="outline">{items.length} to review</Badge>
        )}
      </div>

      {items.length === 0 ? (
        <div className="bg-muted/30 flex flex-col items-center gap-2 rounded-xl border border-dashed p-5 text-center">
          <span className="bg-background text-muted-foreground grid size-10 place-items-center rounded-full border">
            <Repeat className="size-4" aria-hidden />
          </span>
          <p className="text-sm font-medium">No recurring mistakes yet</p>
          <p className="text-muted-foreground max-w-sm text-xs">
            Finish an unassisted attempt and any word you miss will appear here.
            Assisted practice stays in history but does not create a review
            item.
          </p>
        </div>
      ) : (
        <ol className="space-y-2">
          {items.map((item) => (
            <ReviewRow key={item.wordId} item={item} onOpen={onOpen} />
          ))}
        </ol>
      )}
    </section>
  );
}
