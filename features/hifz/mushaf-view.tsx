"use client";

import { Fragment, useEffect, useRef } from "react";
import { EyeOff } from "lucide-react";

import { toArabicIndic } from "@/lib/arabic";
import { cn } from "@/lib/utils";
import type { WordResult, WordStatus } from "./align";
import type { QuranWord } from "./types";

const STATUS_CLASSES: Record<WordStatus, string> = {
  correct: "text-emerald-700 dark:text-emerald-400",
  wrong:
    "text-red-700 dark:text-red-400 bg-red-500/10 decoration-red-500/70 underline decoration-wavy underline-offset-[0.55em]",
  skipped:
    "text-amber-700 dark:text-amber-400 bg-amber-500/15 decoration-amber-600/70 line-through decoration-dashed",
  uncertain:
    "text-sky-700 dark:text-sky-300 bg-sky-500/10 decoration-sky-600/70 underline decoration-dotted underline-offset-[0.55em]",
};

const STATUS_MARKERS: Partial<Record<WordStatus, string>> = {
  wrong: "✕",
  skipped: "∅",
  uncertain: "?",
};

const STATUS_LABELS: Record<WordStatus, string> = {
  correct: "correct",
  wrong: "mistake",
  skipped: "skipped",
  uncertain: "uncertain, repeat",
};

interface MushafViewProps {
  words: readonly QuranWord[];
  results: readonly (WordResult | undefined)[];
  /** Words the current (unsettled) speech seems to have recited correctly. */
  tentative: ReadonlySet<number>;
  /** Index of the next word to recite while listening, or null. */
  cursor: number | null;
  /** Show every word, recited or not. */
  peek: boolean;
  hint?: number | null;
  /** Reveal one ayah while practising; future words in other ayat stay hidden. */
  revealedAyah?: number | null;
  /** Hide every result cue (blind test) until the summary is shown. */
  hideResults?: boolean;
  /** Replace the passage with a blind-test placeholder. */
  blind?: boolean;
}

function resultLabel(word: QuranWord, result: WordResult): string | undefined {
  if (result.status === "correct") {
    return result.corrected || result.outcome === "self-corrected"
      ? `${word.uthmani} — self-corrected`
      : undefined;
  }
  const base = `${word.uthmani} — ${STATUS_LABELS[result.status]}`;
  return result.status === "wrong" && result.heard
    ? `${base}, heard ${result.heard}`
    : base;
}

/**
 * The passage in Uthmani script. Unrecited words are masked but keep their width, so revealing them
 * never reflows the page. Mistake cues combine colour with a shape and a screen-reader label, and
 * unrevealed words are removed from the accessibility tree.
 */
export function MushafView({
  words,
  results,
  tentative,
  cursor,
  peek,
  hint,
  revealedAyah,
  hideResults = false,
  blind = false,
}: MushafViewProps) {
  const active = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = active.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < 60 || rect.bottom > window.innerHeight - 245)
      el.scrollIntoView({ block: "center" });
  }, [cursor]);

  if (blind) {
    return (
      <div className="bg-muted/40 flex min-h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center">
        <span className="bg-background text-muted-foreground grid size-10 place-items-center rounded-full border">
          <EyeOff className="size-4" aria-hidden />
        </span>
        <p className="font-medium">Blind test</p>
        <p className="text-muted-foreground max-w-sm text-sm">
          The passage is hidden. Keep reciting from memory; feedback appears
          when you finish.
        </p>
      </div>
    );
  }

  return (
    <div
      lang="ar"
      dir="rtl"
      className="font-quran text-justify text-[1.7rem] leading-[2.65] sm:text-[2rem] sm:leading-[2.8]"
    >
      {words.map((word, index) => {
        const result = hideResults ? undefined : results[index];
        const tentativeCorrect = !result && tentative.has(index);
        const revealed =
          peek ||
          (revealedAyah !== null &&
            revealedAyah !== undefined &&
            word.ayah === revealedAyah) ||
          hint === index ||
          result !== undefined;
        const marker = result ? STATUS_MARKERS[result.status] : undefined;
        const label = result ? resultLabel(word, result) : undefined;
        const newPage = index > 0 && words[index - 1]?.page !== word.page;
        return (
          <Fragment key={word.id}>
            {newPage && (
              <span
                dir="ltr"
                className="text-muted-foreground my-2 flex items-center gap-3 font-sans text-xs leading-none"
              >
                <span className="bg-border h-px flex-1" aria-hidden />
                Page {word.page}
                <span className="bg-border h-px flex-1" aria-hidden />
              </span>
            )}
            <span
              ref={cursor === index ? active : null}
              aria-current={cursor === index && revealed ? "step" : undefined}
              aria-hidden={!revealed ? true : undefined}
              aria-label={label}
              className={cn(
                "rounded-md px-0.5 transition-colors duration-300",
                result && STATUS_CLASSES[result.status],
                hint === index && !result && "bg-blue-100 text-blue-950",
                tentativeCorrect &&
                  !revealed &&
                  "bg-emerald-500/10 ring-1 ring-emerald-500/30 ring-inset",
                tentativeCorrect &&
                  revealed &&
                  "text-emerald-700/60 dark:text-emerald-400/60",
                !revealed && "bg-muted text-transparent select-none",
                cursor === index &&
                  "ring-primary/50 ring-2 ring-offset-2 ring-offset-transparent",
              )}
            >
              {word.uthmani}
              {marker && revealed && (
                <span
                  className="ms-0.5 inline-block align-middle font-sans text-[0.55em] leading-none font-semibold"
                  aria-hidden
                >
                  {marker}
                </span>
              )}
            </span>{" "}
            {word.ayahEnd && (
              <>
                <span
                  className="text-muted-foreground font-arabic text-[0.75em] whitespace-nowrap"
                  aria-label={`End of ayah ${word.ayah}`}
                >
                  ﴿{toArabicIndic(word.ayah)}﴾
                </span>{" "}
              </>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
