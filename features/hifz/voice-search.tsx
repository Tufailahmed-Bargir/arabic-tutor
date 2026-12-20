"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, LoaderCircle, Mic, Search, Square } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  isRecognitionSupported,
  listenArabic,
  type ArabicStream,
  type Listener,
} from "@/lib/recognition";
import {
  hasLocalSpeech,
  localHost,
  localSpeech,
  speechErrorMessage,
} from "./local-speech";
import { getSurah } from "./quran";
import { searchQuran, type VoiceSearchResult } from "./search";
import type { Passage } from "./setup-form";
import { isSpeechErrorCode } from "./speech-errors";

type SearchStatus = "idle" | "starting" | "listening" | "searching";

interface SearchError {
  message: string;
  retry: "listen" | "search";
}

const noopSubscribe = () => () => {};
const RESULT_LIMIT = 12;
const FOLLOWING_AYAT = 2;
const LOCAL_UNAVAILABLE =
  "Local recognition isn't ready on this PC, usually because the Hifz speech model is missing. Restore the model and try again. Browser speech isn't used automatically on this PC.";
const NO_SPEECH =
  "No speech was recognised. Check microphone access and try again.";
const INDEX_ERROR =
  "Couldn't search the Quran text. Check your connection and try again.";

function mergeResults(
  lists: readonly VoiceSearchResult[][],
): VoiceSearchResult[] {
  const byLocation = new Map<string, VoiceSearchResult>();
  for (const list of lists) {
    for (const result of list) {
      const key = `${result.surah}:${result.ayah}:${result.startWord}:${result.endWord}`;
      const previous = byLocation.get(key);
      if (!previous) {
        byLocation.set(key, result);
        continue;
      }
      byLocation.set(key, {
        ...(result.score > previous.score ? result : previous),
        ambiguous: result.ambiguous || previous.ambiguous,
      });
    }
  }
  return [...byLocation.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.surah - b.surah ||
        a.ayah - b.ayah ||
        a.startWord - b.startWord,
    )
    .slice(0, RESULT_LIMIT);
}

interface VoiceSearchProps {
  /** Opens the matched ayah plus a few following ayat, clamped to the surah. */
  onOpen: (passage: Passage) => void;
}

/**
 * Optional voice search over all 114 surahs. On the desktop app it uses local speech until the
 * learner stops, then searches the offline index. Elsewhere browser speech is only enabled after
 * an explicit accepted disclosure and is never automatic. Searches are never saved as progress.
 */
export function VoiceSearch({ onOpen }: VoiceSearchProps) {
  const isLocal = useSyncExternalStore<boolean | null>(
    noopSubscribe,
    () => localHost(),
    () => null,
  );
  const browserSupported = useSyncExternalStore(
    noopSubscribe,
    () => isRecognitionSupported(),
    () => false,
  );

  const [status, setStatus] = useState<SearchStatus>("idle");
  const [transcript, setTranscript] = useState("");
  const [interim, setInterim] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [results, setResults] = useState<VoiceSearchResult[] | null>(null);
  const [error, setError] = useState<SearchError | null>(null);
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);

  const generationRef = useRef(0);
  const transcriptRef = useRef("");
  const streamRef = useRef<ArabicStream | null>(null);
  const listenerRef = useRef<Listener | null>(null);
  const lastSearchRef = useRef<string[]>([]);

  // Release the microphone and invalidate any in-flight result when the panel closes.
  useEffect(
    () => () => {
      generationRef.current++;
      const stream = streamRef.current;
      streamRef.current = null;
      if (stream?.cancel) stream.cancel();
      else void stream?.stop();
      const listener = listenerRef.current;
      listenerRef.current = null;
      listener?.stop();
    },
    [],
  );

  function clearOutput() {
    setError(null);
    setResults(null);
    setSearched(null);
    setTranscript("");
    setInterim("");
    transcriptRef.current = "";
    lastSearchRef.current = [];
  }

  async function searchTexts(
    texts: readonly string[],
    run: number,
    heardLabel?: string,
  ) {
    const cleaned = texts.map((text) => text.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      if (run !== generationRef.current) return;
      setStatus("idle");
      setSearchError({ message: NO_SPEECH, retry: "listen" });
      return;
    }
    lastSearchRef.current = cleaned;
    if (run !== generationRef.current) return;
    setStatus("searching");
    setSearched(heardLabel ?? cleaned[0] ?? null);
    try {
      const lists = await Promise.all(
        cleaned.map((text) => searchQuran(text, { limit: RESULT_LIMIT })),
      );
      if (run !== generationRef.current) return;
      setResults(mergeResults(lists));
      setStatus("idle");
    } catch {
      if (run !== generationRef.current) return;
      setStatus("idle");
      setResults(null);
      setSearchError({ message: INDEX_ERROR, retry: "search" });
    }
  }

  function setSearchError(next: SearchError) {
    setError(next);
  }

  async function startLocal() {
    if (status !== "idle") return;
    const run = ++generationRef.current;
    clearOutput();
    setStatus("starting");

    const available = await hasLocalSpeech().catch(() => false);
    if (run !== generationRef.current) return;
    if (!available) {
      setStatus("idle");
      setSearchError({ message: LOCAL_UNAVAILABLE, retry: "listen" });
      return;
    }

    let stream: ArabicStream;
    try {
      stream = await localSpeech({
        onFinal(text) {
          if (run !== generationRef.current) return;
          const clean = text.trim();
          if (!clean) return;
          transcriptRef.current = transcriptRef.current
            ? `${transcriptRef.current} ${clean}`
            : clean;
          setTranscript(transcriptRef.current);
          setInterim("");
        },
        onInterim(text) {
          if (run === generationRef.current) setInterim(text);
        },
        onError(code) {
          if (run !== generationRef.current) return;
          generationRef.current++;
          streamRef.current = null;
          setInterim("");
          setStatus("idle");
          setSearchError({
            message: isSpeechErrorCode(code)
              ? speechErrorMessage(code)
              : speechErrorMessage("worker-failed"),
            retry: "listen",
          });
        },
      });
    } catch {
      if (run !== generationRef.current) return;
      setStatus("idle");
      setSearchError({
        message: speechErrorMessage("worker-failed"),
        retry: "listen",
      });
      return;
    }

    if (run !== generationRef.current) {
      stream.cancel?.();
      return;
    }
    streamRef.current = stream;
    setStatus("listening");
  }

  async function stopLocal() {
    const stream = streamRef.current;
    if (!stream || status !== "listening") return;
    streamRef.current = null;
    const run = generationRef.current;
    setInterim("");
    setStatus("searching");
    try {
      await stream.stop();
    } catch {
      // A stream that already failed has nothing left to flush.
    }
    if (run !== generationRef.current) return;
    await searchTexts(
      [transcriptRef.current],
      run,
      transcriptRef.current || undefined,
    );
  }

  function startBrowser() {
    if (status !== "idle" || !disclosureAccepted || !browserSupported) {
      return;
    }
    const run = ++generationRef.current;
    clearOutput();
    setStatus("listening");
    const listener = listenArabic();
    listenerRef.current = listener;
    void listener.result.then((alternatives) => {
      if (run !== generationRef.current) return;
      listenerRef.current = null;
      const cleaned = alternatives.map((text) => text.trim()).filter(Boolean);
      if (cleaned.length === 0) {
        setStatus("idle");
        setSearchError({ message: NO_SPEECH, retry: "listen" });
        return;
      }
      setTranscript(cleaned[0] ?? "");
      void searchTexts(cleaned, run, cleaned[0]);
    });
  }

  function stopBrowser() {
    const listener = listenerRef.current;
    if (!listener || status !== "listening") return;
    setStatus("searching");
    listener.stop();
  }

  function retryError() {
    if (!error || status !== "idle") return;
    const retry = error.retry;
    setError(null);
    if (retry === "search") {
      const texts = lastSearchRef.current.slice();
      if (texts.length === 0) return;
      const run = ++generationRef.current;
      void searchTexts(texts, run, searched ?? texts[0]);
      return;
    }
    if (isLocal) void startLocal();
    else startBrowser();
  }

  function openFrom(result: VoiceSearchResult) {
    const surah = getSurah(result.surah);
    if (!surah) return;
    const from = Math.min(Math.max(1, result.ayah), surah.ayahs);
    const to = Math.min(surah.ayahs, from + FOLLOWING_AYAT);
    onOpen({ surah: result.surah, from, to });
  }

  const listening = status === "listening";
  const searching = status === "searching";
  const starting = status === "starting";
  const anyAmbiguous = results?.some((result) => result.ambiguous) ?? false;
  const retryDisabled =
    error?.retry === "listen" &&
    isLocal === false &&
    (!disclosureAccepted || !browserSupported);

  return (
    <section
      aria-labelledby="hifz-voice-title"
      className="bg-card space-y-4 rounded-2xl border p-4 shadow-sm sm:p-6"
    >
      <div className="space-y-1">
        <h2
          id="hifz-voice-title"
          className="flex items-center gap-2 text-lg font-semibold"
        >
          <Search className="size-4" aria-hidden />
          Voice search
        </h2>
        <p className="text-muted-foreground text-xs">
          Optional. Speak a distinctive phrase to find it across all 114 surahs,
          then start reciting from that ayah. Searches never count as practice
          or get saved.
        </p>
      </div>

      {isLocal === null ? (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-9 w-44" />
          <Skeleton className="h-4 w-64" />
        </div>
      ) : isLocal ? (
        <div className="space-y-2">
          {listening ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={() => void stopLocal()}>
                <Square aria-hidden /> Stop &amp; search
              </Button>
              <span
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 text-sm"
              >
                <span className="relative flex size-2.5" aria-hidden>
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
                </span>
                Listening on this PC…
              </span>
            </div>
          ) : (
            <Button
              type="button"
              onClick={() => void startLocal()}
              disabled={status !== "idle"}
            >
              {starting || searching ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : (
                <Mic aria-hidden />
              )}
              {starting
                ? "Preparing microphone…"
                : searching
                  ? "Searching…"
                  : "Search by voice"}
            </Button>
          )}
          <p className="text-muted-foreground text-xs">
            Offline recognition runs on this PC. Speech stays in memory and is
            never saved.
          </p>
          {listening && (interim || transcript) && (
            <p
              lang="ar"
              dir="rtl"
              className="font-arabic bg-muted/40 rounded-xl border p-2.5 text-base"
            >
              {interim || transcript}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border p-3">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={disclosureAccepted}
              onChange={(event) => setDisclosureAccepted(event.target.checked)}
              disabled={listening || starting || searching}
              className="accent-primary mt-0.5 size-4 shrink-0"
            />
            <span className="text-xs">
              I understand that using browser speech sends what I say to my
              browser&apos;s recognition service for this search. Hifz saves no
              audio and no attempt from a search.
            </span>
          </label>
          {!browserSupported && (
            <p className="text-muted-foreground text-xs">
              This browser can&apos;t recognise speech. Use Chrome, Edge or
              Safari, or open the desktop app for offline recognition.
            </p>
          )}
          {listening ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={stopBrowser}>
                <Square aria-hidden /> Stop &amp; search
              </Button>
              <span
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 text-sm"
              >
                <span className="relative flex size-2.5" aria-hidden>
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-60" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
                </span>
                Listening with browser speech…
              </span>
            </div>
          ) : (
            <Button
              type="button"
              onClick={startBrowser}
              disabled={
                !disclosureAccepted || !browserSupported || status !== "idle"
              }
            >
              {searching ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : (
                <Mic aria-hidden />
              )}
              {searching ? "Searching…" : "Use browser speech"}
            </Button>
          )}
        </div>
      )}

      {starting && (
        <p
          role="status"
          aria-live="polite"
          className="text-muted-foreground flex items-center gap-2 text-xs"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          Preparing the microphone…
        </p>
      )}
      {searching && (
        <p
          role="status"
          aria-live="polite"
          className="text-muted-foreground flex items-center gap-2 text-xs"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          Searching all 114 surahs…
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive/5 flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3 text-sm"
        >
          <p className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{error.message}</span>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={retryError}
            disabled={status !== "idle" || retryDisabled}
          >
            Try again
          </Button>
        </div>
      )}

      {searched && results !== null && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-xs">
            Heard:{" "}
            <span lang="ar" dir="rtl" className="font-arabic text-sm">
              {searched}
            </span>
          </p>

          {results.length === 0 ? (
            <div
              role="status"
              className="bg-muted/30 rounded-xl border border-dashed p-4 text-center"
            >
              <p className="text-sm font-medium">No matching ayah found</p>
              <p className="text-muted-foreground mt-1 text-xs">
                Try a longer or more distinctive phrase from the ayah.
              </p>
            </div>
          ) : (
            <>
              {results.length > 1 && (
                <p
                  role="status"
                  className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs"
                >
                  {anyAmbiguous
                    ? "Some phrases tie across more than one location. Nothing opens automatically — choose the ayah you meant."
                    : "More than one match was found. Nothing opens automatically — choose the ayah you meant."}
                </p>
              )}
              <ul className="space-y-2">
                {results.map((result) => {
                  const surah = getSurah(result.surah);
                  const surahName = surah?.name ?? `Surah ${result.surah}`;
                  const to = surah
                    ? Math.min(surah.ayahs, result.ayah + FOLLOWING_AYAT)
                    : result.ayah;
                  return (
                    <li
                      key={`${result.surah}:${result.ayah}:${result.startWord}:${result.endWord}`}
                      className="bg-muted/20 space-y-2 rounded-xl border p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">
                          {surahName}{" "}
                          <span
                            lang="ar"
                            className="font-arabic text-muted-foreground"
                          >
                            {surah?.arabic}
                          </span>
                        </p>
                        <Badge variant="outline">Ayah {result.ayah}</Badge>
                        {result.ambiguous && (
                          <Badge variant="secondary">Multiple matches</Badge>
                        )}
                      </div>
                      <p
                        lang="ar"
                        dir="rtl"
                        className="font-quran text-2xl leading-loose"
                      >
                        {result.text}
                      </p>
                      {result.matchText !== result.text && (
                        <p className="text-muted-foreground text-xs">
                          Matched phrase:{" "}
                          <span
                            lang="ar"
                            dir="rtl"
                            className="font-quran text-foreground text-lg"
                          >
                            {result.matchText}
                          </span>
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-muted-foreground text-xs">
                          Opens ayah {result.ayah}
                          {to > result.ayah ? `–${to}` : ""} to recite from
                          here.
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openFrom(result)}
                          aria-label={`Open ${surahName} at ayah ${result.ayah} and recite from here`}
                        >
                          Open from here
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
