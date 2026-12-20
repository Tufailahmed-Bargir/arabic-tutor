"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  MicOff,
  RotateCcw,
  SkipForward,
  Undo2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { progressActions } from "@/features/progress/use-progress";
import { cn } from "@/lib/utils";
import type { WordResult } from "./align";
import { undoHifzMistakeEdit, type HifzMistakeEditAction } from "./progress";
import type { HifzSession, HifzSummary, Mistake } from "./session";
import { editSessionWord, undoSessionWordEdit } from "./summary-edit";
import type { QuranWord } from "./types";

interface UndoEntry {
  wordId: string;
  action: HifzMistakeEditAction;
}

interface SummaryProps {
  summary: HifzSummary;
  session: HifzSession;
  words: readonly QuranWord[];
  /** The recorded run id, or null when nothing was saved (for example silence). */
  runId: string | null;
  assisted: boolean;
  focusWordId?: string | null;
  surahName?: string;
  onRetryFromMistake: ((word: QuranWord) => void) | null;
  onRetry: () => void;
  onPractice: (ayah: number) => void;
  onResume?: () => void;
  onChangePassage: () => void;
}

const MISTAKE_CLASS: Record<Mistake["status"], string> = {
  wrong: "border-red-500/30 bg-red-500/5",
  skipped: "border-amber-500/30 bg-amber-500/5",
  uncertain: "border-sky-500/30 bg-sky-500/5",
};

const MISTAKE_LABEL: Record<Mistake["status"], string> = {
  wrong: "Substituted",
  skipped: "Skipped",
  uncertain: "Uncertain",
};

function focusMessage(
  word: QuranWord | null,
  result: WordResult | undefined,
  outside: boolean,
): string {
  if (outside) return "That word is outside the current passage.";
  if (!word) return "That word could not be located in this passage.";
  if (!result) {
    return `This word was not reached this time, so the mistake could not be rechecked (${word.id}).`;
  }
  if (result.status === "correct") {
    return result.corrected || result.outcome === "self-corrected"
      ? `The same mistake did not return at ${word.id}: the word was correct after a self-correction.`
      : `The same mistake did not return at ${word.id}: this word was correct this time.`;
  }
  if (result.status === "uncertain") {
    return `The word at ${word.id} was uncertain this time, not clean. Repeat it to confirm.`;
  }
  return `The same mistake returned at ${word.id} (${MISTAKE_LABEL[result.status].toLowerCase()}).`;
}

export function Summary({
  summary,
  session,
  words,
  runId,
  assisted,
  focusWordId,
  surahName,
  onRetryFromMistake,
  onRetry,
  onPractice,
  onResume,
  onChangePassage,
}: SummaryProps) {
  const [current, setCurrent] = useState(() => ({ session, summary }));
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const reached = current.summary.reached;
  const total = current.summary.total;

  const correctWordsByAyah = useMemo(() => {
    const map = new Map<number, QuranWord[]>();
    words.forEach((word, index) => {
      const result = current.session.results[index];
      if (result?.status !== "correct") return;
      const list = map.get(word.ayah) ?? [];
      list.push(word);
      map.set(word.ayah, list);
    });
    return [...map];
  }, [current.session, words]);

  const correctedWords = useMemo(
    () =>
      words.filter((_, index) => {
        const result = current.session.results[index];
        return (
          result?.status === "correct" &&
          (result.corrected || result.outcome === "self-corrected")
        );
      }),
    [current.session, words],
  );

  const addedInsertions = current.summary.insertions.filter(
    (insertion) => insertion.kind === "added",
  );

  const focusIndex = focusWordId
    ? words.findIndex((word) => word.id === focusWordId)
    : -1;
  const focusWord = focusIndex >= 0 ? (words[focusIndex] ?? null) : null;
  const focusResult =
    focusIndex >= 0 ? current.session.results[focusIndex] : undefined;

  function applyEdit(wordId: string, action: HifzMistakeEditAction) {
    const edit = editSessionWord(current.session, words, wordId, action);
    if (!edit) return;
    setCurrent({ session: edit.session, summary: edit.summary });
    setUndoStack((stack) => [...stack, { wordId, action }]);
    if (runId) progressActions.editHifzMistake({ runId, wordId, action });
    setNotice(
      runId
        ? action === "dismiss"
          ? "False flag dismissed and saved."
          : "Missed mistake marked and saved."
        : "Summary updated. This attempt was not saved.",
    );
  }

  function undoLastEdit() {
    const entry = undoStack.at(-1);
    if (!entry) return;
    const edit = undoSessionWordEdit(
      current.session,
      words,
      entry.wordId,
      entry.action,
    );
    if (!edit) return;
    setCurrent({ session: edit.session, summary: edit.summary });
    setUndoStack((stack) => stack.slice(0, -1));
    if (runId) {
      progressActions.editHifzMistake(
        undoHifzMistakeEdit({
          runId,
          wordId: entry.wordId,
          action: entry.action,
        }),
      );
    }
    setNotice(runId ? "Edit undone and saved." : "Edit undone.");
  }

  if (reached === 0) {
    return (
      <section
        aria-labelledby="hifz-summary-title"
        className="bg-card flex flex-col items-center gap-3 rounded-2xl border p-6 text-center shadow-sm"
      >
        <span className="bg-muted text-muted-foreground grid size-12 place-items-center rounded-full">
          <MicOff className="size-5" aria-hidden />
        </span>
        <h2 id="hifz-summary-title" className="text-lg font-semibold">
          Nothing was recognised
        </h2>
        <p className="text-muted-foreground max-w-sm text-sm">
          No passage words were matched, so no grade was recorded and nothing
          was saved. Check the microphone, then try again from the first ayah.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={onRetry}>
            <RotateCcw aria-hidden /> Try again
          </Button>
          <Button type="button" variant="outline" onClick={onChangePassage}>
            Change passage
          </Button>
        </div>
      </section>
    );
  }

  const stats = [
    {
      label: "Correct",
      value: current.summary.correct,
      className: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: "Wrong",
      value: current.summary.wrong,
      className: "text-red-600 dark:text-red-400",
    },
    {
      label: "Skipped",
      value: current.summary.skipped,
      className: "text-amber-600 dark:text-amber-400",
    },
    {
      label: "Uncertain",
      value: current.summary.uncertain,
      className: "text-sky-600 dark:text-sky-400",
    },
  ];

  return (
    <section
      aria-labelledby="hifz-summary-title"
      className="bg-card animate-in fade-in slide-in-from-bottom-2 space-y-5 rounded-2xl border p-4 shadow-sm duration-300 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="hifz-summary-title" className="text-lg font-semibold">
            Attempt summary
          </h2>
          <p className="text-muted-foreground text-sm">
            {assisted ? "Assisted practice" : "Unassisted attempt"}
            {surahName ? ` · ${surahName}` : ""}
          </p>
        </div>
        <Badge variant={assisted ? "secondary" : "outline"}>
          {assisted ? "Mastery not raised" : "Counts toward mastery"}
        </Badge>
      </div>

      {assisted && (
        <p className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
          This was assisted practice. It is kept in your history for review, but
          it does not raise ayah mastery.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="bg-muted/30 rounded-xl border p-3">
          <p className="text-muted-foreground text-xs">Completion</p>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">
            {reached} of {total} words covered
          </p>
          <p className="text-muted-foreground text-xs">
            {total - reached > 0
              ? `${total - reached} ${total - reached === 1 ? "word" : "words"} still unreached`
              : "The whole passage was reached"}
          </p>
        </div>
        <div className="bg-muted/30 rounded-xl border p-3">
          <p className="text-muted-foreground text-xs">Accuracy</p>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">
            {current.summary.accuracy}% of reached words matched
          </p>
          <p className="text-muted-foreground text-xs">
            {current.summary.correct} of {reached} reached words matched
          </p>
        </div>
      </div>

      <dl className="flex flex-wrap gap-x-5 gap-y-2">
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt className="text-muted-foreground text-xs">{stat.label}</dt>
            <dd
              className={cn(
                "text-lg font-semibold tabular-nums",
                stat.className,
              )}
            >
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      {current.summary.unreached > 0 && (
        <p className="text-muted-foreground text-sm">
          You stopped with {current.summary.unreached}{" "}
          {current.summary.unreached === 1 ? "word" : "words"} still to recite.
          Unreached words are not counted as skipped or as mistakes.
        </p>
      )}

      <div className="space-y-2 rounded-xl border p-3">
        <p className="text-sm">
          <span className="font-medium">First pass:</span>{" "}
          {current.summary.firstPassCorrect} of {reached} reached words were
          right before any correction.{" "}
          <span className="font-medium">Final:</span> {current.summary.correct}{" "}
          correct. Self-corrected stumbles stay in your review history but are
          not charged twice.
        </p>
        <p className="text-muted-foreground text-sm">
          Extra words added: {current.summary.added}
          {current.summary.added > 0
            ? " — added words are reported separately and count against a clean ayah."
            : ""}{" "}
          · Harmless repeats: {current.summary.repeated} · Self-corrected
          retries: {current.summary.selfCorrected}
        </p>
      </div>

      {focusWordId && (
        <div
          role="status"
          className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-sm"
        >
          <p className="font-medium">Review recheck</p>
          <p className="text-muted-foreground mt-1">
            {focusMessage(focusWord, focusResult, focusIndex < 0)}
          </p>
        </div>
      )}

      {correctedWords.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Corrections kept for review</h3>
          <ul className="flex flex-wrap gap-2">
            {correctedWords.map((word) => (
              <li
                key={word.id}
                className="rounded-lg bg-emerald-500/10 px-2 py-1 text-sm"
              >
                <span lang="ar" className="font-quran text-xl leading-loose">
                  {word.uthmani}
                </span>
                <span className="text-muted-foreground block text-[11px]">
                  Ayah {word.ayah} · word {word.position} · self-corrected
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {current.summary.mistakesByAyah.length === 0 ? (
        <p className="flex items-start gap-2 rounded-xl bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          No confirmed word mistakes among the reached words.
        </p>
      ) : (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Confirmed mistakes</h3>
          <ol className="space-y-3">
            {current.summary.mistakesByAyah.map(({ ayah, mistakes }) => (
              <li key={ayah} className="rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-muted-foreground text-xs font-medium">
                    Ayah {ayah}
                  </h4>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onPractice(ayah)}
                    aria-label={`Practise ayah ${ayah}${surahName ? ` of ${surahName}` : ""}`}
                  >
                    Practise ayah {ayah}
                  </Button>
                </div>
                <ul className="mt-2 space-y-2">
                  {mistakes.map((mistake) => (
                    <li
                      key={mistake.word.id}
                      className={cn(
                        "flex flex-wrap items-start justify-between gap-3 rounded-lg border p-2.5",
                        MISTAKE_CLASS[mistake.status],
                      )}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span
                            lang="ar"
                            className="font-quran text-2xl leading-loose"
                          >
                            {mistake.word.uthmani}
                          </span>
                          <Badge variant="outline">
                            {MISTAKE_LABEL[mistake.status]}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground text-xs">
                          Ayah {mistake.word.ayah} · word{" "}
                          {mistake.word.position} · {mistake.word.id}
                        </p>
                        {mistake.heard && (
                          <p className="text-xs">
                            Heard{" "}
                            <span
                              lang="ar"
                              dir="rtl"
                              className="font-arabic text-sm"
                            >
                              {mistake.heard}
                            </span>
                          </p>
                        )}
                        <p className="text-xs">
                          Correct:{" "}
                          <span
                            lang="ar"
                            dir="rtl"
                            className="font-quran text-base"
                          >
                            {mistake.word.uthmani}
                          </span>
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => applyEdit(mistake.word.id, "dismiss")}
                        aria-label={`Dismiss the false flag on ${mistake.word.uthmani} at ayah ${mistake.word.ayah}, word ${mistake.word.position}`}
                      >
                        Dismiss false flag
                      </Button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}

      {addedInsertions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Extra words added</h3>
          <ul className="space-y-1.5">
            {addedInsertions.map((insertion, index) => (
              <li
                key={`${insertion.ayah}:${insertion.heard}:${index}`}
                className="rounded-lg border border-red-500/20 bg-red-500/5 p-2 text-sm"
              >
                <span lang="ar" className="font-quran text-xl">
                  {insertion.heard}
                </span>
                <span className="text-muted-foreground ms-2 text-xs">
                  Ayah {insertion.ayah} · after{" "}
                  {insertion.afterWordId ?? "the start"} · before{" "}
                  {insertion.beforeWordId ?? "the end"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {runId && correctWordsByAyah.length > 0 && (
        <details className="rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            Mark a missed mistake
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            If the checker missed a word you actually got wrong, mark it here.
            It is saved and counted against the clean attempt.
          </p>
          <div className="mt-3 max-h-64 space-y-3 overflow-y-auto pe-1">
            {correctWordsByAyah.map(([ayah, ayahWords]) => (
              <div key={ayah}>
                <p className="text-muted-foreground text-xs">Ayah {ayah}</p>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {ayahWords.map((word) => (
                    <li key={word.id}>
                      <button
                        type="button"
                        onClick={() => applyEdit(word.id, "mark-missed")}
                        aria-label={`Mark ${word.uthmani} at ayah ${ayah}, word ${word.position}, as missed`}
                        className="hover:bg-muted focus-visible:ring-ring/50 flex flex-col items-center rounded-lg border px-2 py-1 transition-colors focus-visible:ring-3 focus-visible:outline-none"
                      >
                        <span
                          lang="ar"
                          className="font-quran text-xl leading-loose"
                        >
                          {word.uthmani}
                        </span>
                        <span className="text-muted-foreground text-[10px]">
                          Mark missed
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}

      {(notice || undoStack.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className="bg-muted/50 flex flex-wrap items-center gap-2 rounded-xl p-2 text-xs"
        >
          <span className="flex-1">
            {notice ?? "Edits are saved to this browser's Hifz history."}
          </span>
          {undoStack.length > 0 && (
            <Button variant="outline" size="sm" onClick={undoLastEdit}>
              <Undo2 aria-hidden /> Undo
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {onResume && (
          <Button type="button" onClick={onResume}>
            Continue from unfinished ayah
          </Button>
        )}
        {onRetryFromMistake && current.summary.firstMistake && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const word = current.summary.firstMistake;
              if (word) onRetryFromMistake(word);
            }}
          >
            <SkipForward aria-hidden /> Retry from first mistake
          </Button>
        )}
        <Button
          type="button"
          variant={current.summary.firstMistake ? "outline" : "default"}
          onClick={onRetry}
        >
          <RotateCcw aria-hidden /> Recite again
        </Button>
        <Button type="button" variant="ghost" onClick={onChangePassage}>
          <Undo2 aria-hidden /> Change passage
        </Button>
      </div>
    </section>
  );
}
