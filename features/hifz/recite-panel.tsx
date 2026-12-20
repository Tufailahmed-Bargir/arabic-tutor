"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Eye, LoaderCircle, Mic, Square } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { progressActions } from "@/features/progress/use-progress";
import { cn } from "@/lib/utils";
import { MushafView } from "./mushaf-view";
import { getSurah } from "./quran";
import { summarize, type HifzSession, type HifzSummary } from "./session";
import { Summary } from "./summary";
import type { Passage } from "./setup-form";
import type { QuranWord } from "./types";
import { useRecitation } from "./use-recitation";

interface RecitePanelProps {
  passage: Passage;
  words: readonly QuranWord[];
  onRetry: (passage: Passage) => void;
  onChangePassage: () => void;
}

export function RecitePanel({
  passage,
  words,
  onRetry,
  onChangePassage,
}: RecitePanelProps) {
  const surah = getSurah(passage.surah);
  const [peek, setPeek] = useState(false);
  const [summary, setSummary] = useState<HifzSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const assisted = useRef(false);
  const [practice, setPractice] = useState(false);
  const [hint, setHint] = useState<number | null>(null);
  function assist() {
    assisted.current = true;
    setPractice(true);
  }
  function complete(session: HifzSession) {
    const result = summarize(words, session);
    setSummary(result);
    setPeek(true);
    if (assisted.current || !result.ayahOutcomes.length) return;
    progressActions.recordHifz(passage.surah, result.ayahOutcomes);
    const count = result.ayahOutcomes.length;
    toast.success(
      count + " complete " + (count === 1 ? "ayah" : "ayat") + " recorded.",
    );
  }

  const { local, session, interim, heard, status, start, stop, pause, resume } =
    useRecitation({
      words,
      onComplete: complete,
      onError: (message) => {
        setError(message);
      },
    });

  // Start listening as soon as the passage opens; the user pressed "Start reciting" to get here.
  useEffect(() => {
    void start();
  }, [start]);

  useEffect(() => {
    if (summary)
      document
        .getElementById("hifz-summary-title")
        ?.scrollIntoView({ block: "center" });
  }, [summary]);
  const tentative = useMemo(() => new Set(interim), [interim]);
  const listening = status === "listening";
  const mistakes = session.results.filter(
    (r) => r && r.status !== "correct",
  ).length;
  const settled = session.cursor;
  const position = Math.max(settled, (interim.at(-1) ?? -1) + 1);
  const currentWord = words[position];
  const paused = status === "paused";
  const busy = status === "starting" || status === "stopping";
  const unfinished = words[settled];

  function begin() {
    setError(null);
    setSummary(null);
    setPeek(false);
    setHint(null);
    void start();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-tight">
            {surah?.name}{" "}
            <span
              lang="ar"
              className="font-arabic text-muted-foreground font-normal"
            >
              {surah?.arabic}
            </span>
          </h2>
          <p className="text-muted-foreground text-sm">
            {passage.from === passage.to
              ? `Ayah ${passage.from}`
              : `Ayat ${passage.from}–${passage.to}`}{" "}
            · {words.length} words
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <Eye className="text-muted-foreground size-4" aria-hidden />
          Peek
          <Switch
            checked={peek}
            onCheckedChange={(value) => {
              if (value && !summary) assist();
              setPeek(value);
            }}
            aria-label="Show the whole passage"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {practice
            ? "Assisted practice · progress won’t be saved"
            : summary
              ? summary.ayahOutcomes.length === 1
                ? "1 complete ayah recorded"
                : summary.ayahOutcomes.length + " complete ayat recorded"
              : "Memory check · using a hint or Peek makes this practice"}
        </span>
        {!summary && (
          <Button variant="ghost" size="sm" onClick={onChangePassage}>
            Change passage
          </Button>
        )}
      </div>
      {local && !summary && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950"
        >
          Offline Arabic recognition · Recite one ayah at a time. Pause briefly
          between ayat for the highlights to update. Finish checks the last
          phrase.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {summary && (
        <Summary
          summary={summary}
          onPractice={(ayah) => onRetry({ ...passage, from: ayah, to: ayah })}
          onResume={
            unfinished && settled > 0
              ? () => onRetry({ ...passage, from: unfinished.ayah })
              : undefined
          }
          onRetryFromMistake={
            summary.firstMistake
              ? () =>
                  onRetry({
                    ...passage,
                    from: summary.firstMistake?.ayah ?? passage.from,
                  })
              : null
          }
          onRetry={() => onRetry(passage)}
          onChangePassage={onChangePassage}
        />
      )}

      <div className="bg-card rounded-2xl border p-4 shadow-sm sm:p-6">
        <MushafView
          words={words}
          results={session.results}
          tentative={tentative}
          cursor={listening || paused ? position : null}
          hint={summary ? null : hint}
          peek={peek}
        />
      </div>

      {status !== "done" && (
        <div className="bg-background/95 sticky bottom-20 z-30 space-y-3 rounded-2xl border p-3 shadow-lg backdrop-blur md:bottom-4">
          {(listening || paused) && (
            <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
              <span>
                {currentWord
                  ? "Ayah " +
                    currentWord.ayah +
                    " · Word " +
                    currentWord.position
                  : "Waiting for confirmation"}
              </span>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!currentWord || peek}
                  onClick={() => {
                    assist();
                    setHint(position);
                  }}
                >
                  Word hint
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setError(null);
                    if (paused) void resume();
                    else void pause();
                  }}
                >
                  {paused ? "Resume" : "Pause"}
                </Button>
              </div>
            </div>
          )}
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="lg"
              variant={listening ? "destructive" : "default"}
              className="h-12 shrink-0 px-5"
              onClick={listening || paused ? () => void stop() : begin}
              disabled={busy}
              aria-pressed={listening}
            >
              {busy ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : listening || paused ? (
                <Square aria-hidden />
              ) : (
                <Mic aria-hidden />
              )}
              {busy
                ? status === "starting"
                  ? "Starting…"
                  : "Finishing…"
                : listening || paused
                  ? "Finish"
                  : "Start reciting"}
            </Button>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1 text-sm font-medium">
                {listening && (
                  <span className="relative flex size-2.5" aria-hidden>
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />
                    <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
                  </span>
                )}
                {listening
                  ? "Listening"
                  : status === "starting"
                    ? "Waiting for the microphone"
                    : paused
                      ? "Paused"
                      : status === "stopping"
                        ? "Checking"
                        : "Ready"}
                <span className="text-muted-foreground font-normal tabular-nums">
                  · {position}/{words.length}
                  {mistakes > 0 && (
                    <span className="text-red-600 dark:text-red-400">
                      {" "}
                      · {mistakes} {mistakes === 1 ? "mistake" : "mistakes"}
                    </span>
                  )}
                </span>
              </p>
              <p
                lang="ar"
                dir="rtl"
                className={cn(
                  "font-arabic text-muted-foreground truncate text-base",
                  !heard && "opacity-0",
                )}
                aria-hidden
              >
                {heard || "…"}
              </p>
            </div>
          </div>

          <p className="sr-only" aria-live="polite">
            {mistakes > 0 ? `${mistakes} mistakes so far` : ""}
          </p>
        </div>
      )}
    </div>
  );
}
