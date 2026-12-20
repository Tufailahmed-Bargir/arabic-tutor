"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lightbulb,
  LoaderCircle,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { progressActions } from "@/features/progress/use-progress";
import { isRecognitionSupported } from "@/lib/recognition";
import type { HifzMode, HifzSettings } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { buildHifzAttemptDetails } from "./attempt-details";
import { localHost } from "./local-speech";
import { MushafView } from "./mushaf-view";
import { createHifzRunId } from "./progress";
import { getSurah } from "./quran";
import { summarize, type HifzSession, type HifzSummary } from "./session";
import { Summary } from "./summary";
import type { Passage } from "./setup-form";
import type { QuranWord } from "./types";
import { useRecitation } from "./use-recitation";

const noopSubscribe = () => () => {};

const MODES: { id: HifzMode; label: string; description: string }[] = [
  {
    id: "follow",
    label: "Follow-along",
    description:
      "Text stays visible as you recite. Follow-along counts as assisted practice.",
  },
  {
    id: "hidden",
    label: "Hidden",
    description:
      "Text is hidden until you recite each word. A hint, Peek or Reveal ayah makes the attempt assisted.",
  },
  {
    id: "blind",
    label: "Blind test",
    description:
      "All text and feedback stay hidden. Mistakes, alerts and the summary appear only when you finish.",
  },
];

interface RecitePanelProps {
  passage: Passage;
  words: readonly QuranWord[];
  settings: HifzSettings;
  focusWordId?: string | null;
  onRetry: (passage: Passage) => void;
  onChangePassage: () => void;
}

export function RecitePanel({
  passage,
  words,
  settings,
  focusWordId,
  onRetry,
  onChangePassage,
}: RecitePanelProps) {
  const surah = getSurah(passage.surah);
  // Server render and hydration use the non-local defaults; the client snapshot updates after.
  const isLocal = useSyncExternalStore(
    noopSubscribe,
    () => localHost(),
    () => false,
  );
  const browserSupported = useSyncExternalStore(
    noopSubscribe,
    () => isRecognitionSupported(),
    () => false,
  );

  const [mode, setMode] = useState<HifzMode>(settings.mode);
  const [alerts, setAlerts] = useState(settings.alerts);
  const [pauseOnError, setPauseOnError] = useState(settings.pauseOnError);
  const [allowBrowserSpeech, setAllowBrowserSpeech] = useState(false);
  const [peek, setPeek] = useState(settings.mode === "follow");
  const [hint, setHint] = useState<number | null>(null);
  const [revealedAyah, setRevealedAyah] = useState<number | null>(null);
  const [practice, setPractice] = useState(settings.mode === "follow");
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<HifzSummary | null>(null);
  const [settledSession, setSettledSession] = useState<HifzSession | null>(
    null,
  );
  const [runId, setRunId] = useState(() => createHifzRunId());
  const [savedRunId, setSavedRunId] = useState<string | null>(null);
  const [alertWord, setAlertWord] = useState<number | null>(null);
  const [alertCount, setAlertCount] = useState(0);
  const [uncertainCount, setUncertainCount] = useState(0);

  const runIdRef = useRef(runId);
  const recordedRef = useRef<string | null>(null);
  const assistedRef = useRef(settings.mode === "follow");

  const complete = useCallback(
    (settled: HifzSession) => {
      const result = summarize(words, settled);
      setSummary(result);
      setSettledSession(settled);
      setPeek(true);
      setHint(null);
      setRevealedAyah(null);
      setAlertWord(null);
      setAlertCount(0);
      setUncertainCount(0);

      const assisted = assistedRef.current || mode === "follow";
      if (result.reached === 0) {
        toast.info("Nothing was recognised — no grade was recorded.");
        return;
      }
      const id = runIdRef.current;
      if (recordedRef.current === id) return;
      recordedRef.current = id;
      progressActions.recordHifzAttempt(
        buildHifzAttemptDetails({
          session: settled,
          summary: result,
          words,
          runId: id,
          assisted,
          surah: passage.surah,
          from: passage.from,
          to: passage.to,
        }),
      );
      setSavedRunId(id);
      if (assisted) {
        toast.success("Assisted practice saved. Mastery wasn't raised.");
      } else {
        const count = result.ayahOutcomes.length;
        toast.success(
          `${count} ${count === 1 ? "ayah result" : "ayah results"} recorded.`,
        );
      }
    },
    [mode, passage, words],
  );

  const {
    local,
    session,
    interim,
    heard,
    status,
    start,
    stop,
    pause,
    resume,
    retryFrom,
  } = useRecitation({
    words,
    mode,
    alerts,
    pauseOnError,
    allowBrowserSpeech,
    onComplete: complete,
    onError: (message) => setError(message),
    onAlert: (count, firstIndex) => {
      if (mode === "blind" || !(alerts || pauseOnError)) return;
      setAlertWord(firstIndex);
      setAlertCount(count);
    },
    onUncertain: (count) => {
      if (mode !== "blind") setUncertainCount(count);
    },
  });

  const active =
    status === "starting" ||
    status === "listening" ||
    status === "pausing" ||
    status === "stopping";
  const listening = status === "listening";
  const paused = status === "paused";
  const busy = active && !listening;
  const done = status === "done";
  const blind = mode === "blind";
  const hasProgress =
    session.results.some((result) => result !== undefined) ||
    session.insertions.length > 0 ||
    session.carry.length > 0;
  const tentative = useMemo(
    () => new Set(blind ? [] : interim),
    [blind, interim],
  );
  const settled = session.cursor;
  const position = Math.min(
    words.length,
    Math.max(settled, (interim.at(-1) ?? -1) + 1),
  );
  const mistakes = session.results.filter(
    (result) =>
      result && (result.status === "wrong" || result.status === "skipped"),
  ).length;
  const firstMistakeIndex = session.results.findIndex(
    (result) =>
      result && (result.status === "wrong" || result.status === "skipped"),
  );
  const unfinished = words[settled];
  const canStart = isLocal || (browserSupported && allowBrowserSpeech);
  const showAlertBanner =
    !blind && !summary && alertCount > 0 && (alerts || pauseOnError);
  const alertedWord = alertWord !== null ? words[alertWord] : undefined;
  const alertedResult =
    alertWord !== null ? session.results[alertWord] : undefined;
  const retryIndex =
    alertWord ?? (firstMistakeIndex >= 0 ? firstMistakeIndex : null);
  const supportIndex = alertWord ?? position;
  const supportWord = words[supportIndex];

  function markAssisted() {
    assistedRef.current = true;
    setPractice(true);
  }

  const startRun = useCallback(() => {
    setError(null);
    setSummary(null);
    setSettledSession(null);
    setHint(null);
    setRevealedAyah(null);
    setAlertWord(null);
    setAlertCount(0);
    setUncertainCount(0);
    setPeek(mode === "follow");
    assistedRef.current = mode === "follow";
    setPractice(mode === "follow");
    const id = createHifzRunId();
    runIdRef.current = id;
    setRunId(id);
    setSavedRunId(null);
    start();
  }, [mode, start]);

  const startRunRef = useRef(startRun);
  useEffect(() => {
    startRunRef.current = startRun;
  }, [startRun]);

  // On a configured desktop the page starts listening immediately; elsewhere the learner must
  // opt into browser speech first, so we leave the panel ready until they press Start.
  useEffect(() => {
    if (!isLocal) return;
    startRunRef.current();
  }, [isLocal]);

  function resumeRun() {
    setError(null);
    setAlertWord(null);
    setAlertCount(0);
    setUncertainCount(0);
    resume();
  }

  function retryFromMistake(index: number) {
    if (index < 0 || index >= words.length) return;
    if (busy) return;
    setError(null);
    setSummary(null);
    setSettledSession(null);
    setHint(null);
    setRevealedAyah(null);
    setAlertWord(null);
    setAlertCount(0);
    setUncertainCount(0);
    setPeek(mode === "follow");
    const id = createHifzRunId();
    runIdRef.current = id;
    setRunId(id);
    setSavedRunId(null);
    retryFrom(index);
  }

  function changeMode(next: HifzMode) {
    if (next === mode || active || summary) return;
    setMode(next);
    progressActions.setHifzSettings({ mode: next });
    setHint(null);
    setRevealedAyah(null);
    setAlertWord(null);
    setAlertCount(0);
    setUncertainCount(0);
    setError(null);
    if (next === "follow") {
      setPeek(true);
      markAssisted();
    } else {
      setPeek(false);
      if (!hasProgress) {
        assistedRef.current = false;
        setPractice(false);
      }
    }
  }

  function changeAlerts(value: boolean) {
    setAlerts(value);
    progressActions.setHifzSettings({ alerts: value });
  }

  function changePauseOnError(value: boolean) {
    setPauseOnError(value);
    progressActions.setHifzSettings({ pauseOnError: value });
  }

  function showHint() {
    if (blind || mode !== "hidden" || summary || peek) return;
    if (!supportWord) return;
    markAssisted();
    setHint(supportIndex);
  }

  function showRevealAyah() {
    if (blind || mode !== "hidden" || summary) return;
    if (!supportWord) return;
    markAssisted();
    setRevealedAyah(supportWord.ayah);
  }

  function togglePeek(value: boolean) {
    if (mode !== "hidden" || summary) return;
    if (value) markAssisted();
    setPeek(value);
  }

  useEffect(() => {
    if (!summary) return;
    document
      .getElementById("hifz-summary-title")
      ?.scrollIntoView({ block: "center" });
  }, [summary]);

  // Keyboard controls. Focus inside a form control or button keeps its native key behaviour.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          "input, textarea, select, button, [role='switch'], [contenteditable]",
        )
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === " " || event.code === "Space") {
        if (status === "listening") {
          event.preventDefault();
          pause();
        } else if (status === "paused") {
          event.preventDefault();
          resumeRun();
        }
      } else if (key === "f") {
        if (status === "listening" || status === "paused") {
          event.preventDefault();
          stop();
        }
      } else if (key === "h") {
        if (mode === "hidden" && !summary && supportWord && !peek) {
          event.preventDefault();
          showHint();
        }
      } else if (key === "p") {
        if (mode === "hidden" && !summary) {
          event.preventDefault();
          togglePeek(!peek);
        }
      } else if (key === "r") {
        if (
          !blind &&
          alertWord !== null &&
          (status === "paused" || status === "listening")
        ) {
          event.preventDefault();
          retryFromMistake(alertWord);
        } else if (summary?.firstMistake) {
          event.preventDefault();
          onRetry({ ...passage, from: summary.firstMistake.ayah });
        } else if (
          !blind &&
          firstMistakeIndex >= 0 &&
          (status === "paused" || status === "listening")
        ) {
          event.preventDefault();
          retryFromMistake(firstMistakeIndex);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const modeInfo = MODES.find((item) => item.id === mode) ?? MODES[1]!;
  const legend = blind
    ? "Space pause/resume · F finish"
    : mode === "hidden"
      ? "Space pause/resume · F finish · H hint · P peek · R retry"
      : "Space pause/resume · F finish · R retry";
  const statusLabel =
    status === "starting"
      ? "Preparing microphone…"
      : status === "listening"
        ? "Listening"
        : status === "paused"
          ? "Paused"
          : status === "pausing"
            ? "Pausing…"
            : status === "stopping"
              ? "Finishing…"
              : status === "done"
                ? "Done"
                : "Ready";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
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
        {!summary && (
          <Button variant="ghost" size="sm" onClick={onChangePassage}>
            <Undo2 aria-hidden /> Change passage
          </Button>
        )}
      </div>

      {!summary && (
        <div className="bg-card space-y-3 rounded-2xl border p-3 shadow-sm sm:p-4">
          <div className="space-y-1.5">
            <p id="hifz-mode-label" className="text-sm font-medium">
              Practice mode
            </p>
            <div
              role="group"
              aria-labelledby="hifz-mode-label"
              className="bg-muted grid grid-cols-3 gap-1 rounded-xl p-1"
            >
              {MODES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={mode === item.id}
                  disabled={active || mode === item.id || Boolean(summary)}
                  onClick={() => changeMode(item.id)}
                  className={cn(
                    "focus-visible:ring-ring/50 rounded-lg px-1.5 py-1.5 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:cursor-default sm:px-2 sm:text-sm",
                    mode === item.id
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">
              {modeInfo.description}
              {active
                ? " Pause or finish to change mode; your current run is kept."
                : ""}
            </p>
          </div>

          {!blind ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-2.5">
                <span>
                  <span className="block text-xs font-medium">
                    Pause after confirmed mistake
                  </span>
                  <span className="text-muted-foreground block text-[11px]">
                    Stops the mic so you can retry or ask for help.
                  </span>
                </span>
                <Switch
                  checked={pauseOnError}
                  onCheckedChange={changePauseOnError}
                  aria-label="Pause after a confirmed mistake"
                />
              </label>
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-2.5">
                <span>
                  <span className="block text-xs font-medium">
                    Alert on mistake
                  </span>
                  <span className="text-muted-foreground block text-[11px]">
                    One optional vibration and visual alert per mistake.
                  </span>
                </span>
                <Switch
                  checked={alerts}
                  onCheckedChange={changeAlerts}
                  aria-label="Alert on a confirmed mistake"
                />
              </label>
            </div>
          ) : (
            <p className="bg-muted/50 text-muted-foreground rounded-xl p-2.5 text-xs">
              Blind test: no per-word feedback, hints, Peek or mistake alerts
              during the test. The passage and summary appear at Finish.
            </p>
          )}

          {!isLocal && !summary && (
            <div className="space-y-1.5 rounded-xl border p-2.5">
              <label className="flex cursor-pointer items-start justify-between gap-3">
                <span>
                  <span className="block text-xs font-medium">
                    Use browser speech
                  </span>
                  <span className="text-muted-foreground block text-[11px]">
                    {browserSupported
                      ? "Off by default. When on, your browser's recognition service may receive what you say. Audio isn't saved here."
                      : "This browser can't recognise speech. Use Chrome, Edge or Safari, or open the desktop app for offline recognition."}
                  </span>
                </span>
                <Switch
                  checked={allowBrowserSpeech}
                  onCheckedChange={setAllowBrowserSpeech}
                  disabled={!browserSupported || active}
                  aria-label="Use browser speech recognition"
                />
              </label>
              {allowBrowserSpeech && browserSupported && (
                <p className="text-muted-foreground text-[11px]">
                  Browser speech is on for this attempt. It may send audio to
                  its provider and is never switched on automatically.
                </p>
              )}
            </div>
          )}

          {isLocal && (
            <p className="text-muted-foreground text-[11px]">
              {local === false
                ? "Local recognition on this PC needs the Hifz speech model. Browser speech isn't used automatically on this PC."
                : "Offline recognition runs on this PC. Audio stays in memory and is never saved."}
            </p>
          )}
        </div>
      )}

      {!summary && (
        <p className="text-muted-foreground text-xs">
          {blind
            ? "Blind test · feedback at Finish"
            : practice
              ? "Assisted practice · mastery isn't raised"
              : "Unassisted check · no hints used yet"}
          {mode === "follow"
            ? " · text visible"
            : mode === "hidden"
              ? " · hints, Peek or Reveal ayah make this practice"
              : ""}
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive/5 flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3 text-sm"
        >
          <p className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={hasProgress ? resumeRun : startRun}
              disabled={active}
            >
              {hasProgress ? "Resume from last word" : "Try again"}
            </Button>
            {!isLocal && browserSupported && !allowBrowserSpeech && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAllowBrowserSpeech(true)}
              >
                Turn on browser speech
              </Button>
            )}
          </div>
        </div>
      )}

      {summary && settledSession && (
        <Summary
          key={savedRunId ?? runId}
          summary={summary}
          session={settledSession}
          words={words}
          runId={savedRunId}
          assisted={practice}
          focusWordId={focusWordId}
          surahName={surah?.name}
          onRetryFromMistake={(word) =>
            onRetry({ ...passage, from: word.ayah })
          }
          onPractice={(ayah) => onRetry({ ...passage, from: ayah, to: ayah })}
          onResume={
            unfinished && settled > 0
              ? () => onRetry({ ...passage, from: unfinished.ayah })
              : undefined
          }
          onRetry={() => onRetry(passage)}
          onChangePassage={onChangePassage}
        />
      )}

      <div className="bg-card rounded-2xl border p-4 shadow-sm sm:p-6">
        {local && !summary && (
          <p
            role="status"
            className="mb-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-200"
          >
            Offline Arabic recognition · audio stays in memory on this PC. Pause
            briefly between ayat for highlights to update. Finish checks the
            last phrase.
          </p>
        )}
        <MushafView
          words={words}
          results={
            summary && settledSession ? settledSession.results : session.results
          }
          tentative={tentative}
          cursor={
            listening || paused || status === "pausing"
              ? blind
                ? null
                : position
              : null
          }
          hint={summary ? null : mode === "hidden" ? hint : null}
          peek={summary ? true : mode === "follow" ? true : peek}
          revealedAyah={
            summary ? null : mode === "hidden" ? revealedAyah : null
          }
          hideResults={blind && !summary}
          blind={blind && !summary}
        />
      </div>

      {!done && (
        <div className="bg-background/95 sticky bottom-20 z-30 space-y-3 rounded-2xl border p-3 shadow-lg backdrop-blur md:bottom-4">
          {!blind && !summary && uncertainCount > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 p-2.5 text-xs"
            >
              <p>
                {uncertainCount}{" "}
                {uncertainCount === 1 ? "word was" : "words were"} uncertain
                from low-confidence audio. Repeat{" "}
                {uncertainCount === 1 ? "it" : "them"} for a clean result —
                uncertain words are not marked clean.
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setUncertainCount(0)}
              >
                Dismiss
              </Button>
            </div>
          )}

          {showAlertBanner && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs"
            >
              <p className="font-medium">
                {alertCount} {alertCount === 1 ? "mistake" : "mistakes"}{" "}
                confirmed
                {alertedWord && (
                  <>
                    {" "}
                    · Ayah {alertedWord.ayah} · word {alertedWord.position}
                  </>
                )}
                {alertedResult?.heard && (
                  <>
                    {" "}
                    · heard{" "}
                    <span lang="ar" dir="rtl" className="font-arabic text-sm">
                      {alertedResult.heard}
                    </span>
                  </>
                )}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {retryIndex !== null && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => retryFromMistake(retryIndex)}
                  >
                    <SkipForward aria-hidden /> Retry from mistake
                  </Button>
                )}
                {mode === "hidden" && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={showHint}
                      disabled={!supportWord || peek}
                    >
                      <Lightbulb aria-hidden /> Word hint
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={showRevealAyah}
                      disabled={!supportWord || peek}
                    >
                      <Eye aria-hidden /> Reveal ayah
                    </Button>
                  </>
                )}
                {status === "paused" ? (
                  <Button size="sm" onClick={resumeRun}>
                    <Play aria-hidden /> Resume
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAlertWord(null);
                      setAlertCount(0);
                    }}
                  >
                    Keep going
                  </Button>
                )}
              </div>
              {status === "paused" && (
                <p className="text-muted-foreground">
                  Paused after the mistake. Retry from it, ask for help, or
                  resume from this word.
                </p>
              )}
            </div>
          )}

          {!blind && (listening || paused) && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-sm">
              <span className="min-w-0">
                {supportWord
                  ? `Ayah ${supportWord.ayah} · Word ${supportWord.position}`
                  : "Waiting for confirmation"}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {!showAlertBanner && firstMistakeIndex >= 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => retryFromMistake(firstMistakeIndex)}
                  >
                    <RotateCcw aria-hidden /> Retry from mistake
                  </Button>
                )}
                {mode === "hidden" && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={showHint}
                      disabled={!supportWord || peek}
                    >
                      <Lightbulb aria-hidden /> Word hint
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={showRevealAyah}
                      disabled={!supportWord || peek}
                    >
                      <Eye aria-hidden /> Reveal ayah
                    </Button>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <EyeOff
                        className="text-muted-foreground size-3.5"
                        aria-hidden
                      />
                      Peek
                      <Switch
                        checked={peek}
                        onCheckedChange={togglePeek}
                        aria-label="Show the whole passage"
                      />
                    </label>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {listening ? (
              <>
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  className="h-12 shrink-0 px-4"
                  onClick={pause}
                >
                  <Pause aria-hidden /> Pause
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="destructive"
                  className="h-12 shrink-0 px-4"
                  onClick={stop}
                >
                  <Square aria-hidden /> Finish
                </Button>
              </>
            ) : paused ? (
              <>
                <Button
                  type="button"
                  size="lg"
                  className="h-12 shrink-0 px-4"
                  onClick={resumeRun}
                >
                  <Play aria-hidden /> Resume
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  className="h-12 shrink-0 px-4"
                  onClick={stop}
                >
                  <Square aria-hidden /> Finish
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="lg"
                className="h-12 shrink-0 px-5"
                onClick={startRun}
                disabled={busy || !canStart}
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" aria-hidden />
                ) : (
                  <Mic aria-hidden />
                )}
                {busy
                  ? status === "starting"
                    ? "Preparing…"
                    : status === "pausing"
                      ? "Pausing…"
                      : "Finishing…"
                  : "Start reciting"}
              </Button>
            )}
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1 text-sm font-medium">
                {listening && (
                  <span className="relative flex size-2.5" aria-hidden>
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />
                    <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
                  </span>
                )}
                <span role="status" aria-live="polite" aria-atomic="true">
                  {statusLabel}
                </span>
                {!blind ? (
                  <span className="text-muted-foreground font-normal tabular-nums">
                    · {position}/{words.length}
                    {mistakes > 0 && (
                      <span className="text-red-600 dark:text-red-400">
                        {" "}
                        · {mistakes} {mistakes === 1 ? "mistake" : "mistakes"}
                      </span>
                    )}
                    {uncertainCount > 0 && (
                      <span className="text-sky-600 dark:text-sky-400">
                        {" "}
                        · {uncertainCount} uncertain
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground font-normal">
                    · text hidden until Finish
                  </span>
                )}
              </p>
              {status === "idle" && !canStart && (
                <p className="text-muted-foreground text-xs">
                  {browserSupported
                    ? "Turn on browser speech above to start."
                    : "Speech recognition isn't available in this browser."}
                </p>
              )}
              {!blind && heard && (
                <p
                  lang="ar"
                  dir="rtl"
                  className="font-arabic text-muted-foreground truncate text-base"
                  aria-hidden
                >
                  {heard}
                </p>
              )}
            </div>
          </div>

          <p className="text-muted-foreground text-[11px] leading-relaxed">
            {legend}
          </p>
          <p className="sr-only" aria-live="polite">
            {!blind && alertCount > 0
              ? `${alertCount} ${alertCount === 1 ? "mistake" : "mistakes"} confirmed.`
              : ""}
          </p>
        </div>
      )}
    </div>
  );
}
