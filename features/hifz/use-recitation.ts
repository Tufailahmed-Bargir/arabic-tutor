"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { HifzMode } from "@/lib/storage";
import {
  isRecognitionSupported,
  streamArabic,
  type ArabicStream,
  type StreamHandlers,
} from "@/lib/recognition";
import {
  hasLocalSpeech,
  localHost,
  localSpeech,
  speechErrorMessage,
} from "./local-speech";
import { isSpeechErrorCode } from "./speech-errors";
import {
  applyFinal,
  createSession,
  expectedForms,
  finishSession,
  isFinished,
  previewInterim,
  type HifzSession,
} from "./session";
import type { QuranWord } from "./types";

export type RecitationStatus =
  | "idle"
  | "starting"
  | "listening"
  | "paused"
  | "pausing"
  | "stopping"
  | "done";

const MISTAKE_BUZZ_MS = 35;

const BROWSER_ERRORS: Record<string, string> = {
  "not-allowed":
    "Microphone access was blocked. Allow it in your browser's site settings and try again.",
  "service-not-allowed":
    "Your browser's speech service is turned off. Enable it, or try Chrome or Edge.",
  "audio-capture": "No microphone could be started on this device.",
  network:
    "Your browser's speech service couldn't connect. Check your connection and try again.",
  "language-not-supported":
    "Your browser's speech service doesn't support Arabic. Try Chrome or Edge.",
  "start-failed": "Speech recognition couldn't start. Try again.",
  "restart-loop":
    "Speech recognition kept stopping. Pause for a moment, then resume.",
};

const BROWSER_OFF_MESSAGE =
  "Browser speech is off. Turn on browser speech to let your browser's recognition service check your recitation.";
const LOCAL_UNAVAILABLE_MESSAGE =
  "Local recognition isn't ready on this PC, usually because the Hifz speech model is missing. Restore the model and try again. Browser speech isn't used automatically on this PC.";
const BROWSER_UNSUPPORTED_MESSAGE =
  "This browser can't recognise speech. Use Chrome, Edge or Safari, or open the desktop app for offline recognition.";

function hasSpeech(session: HifzSession): boolean {
  return (
    session.results.some((result) => result !== undefined) ||
    session.carry.length > 0 ||
    session.insertions.length > 0
  );
}

function messageFor(code: string, local: boolean): string {
  if (local) {
    return isSpeechErrorCode(code)
      ? speechErrorMessage(code)
      : speechErrorMessage("worker-failed");
  }
  return BROWSER_ERRORS[code] ?? "Listening stopped unexpectedly. Try again.";
}

export interface RecitationOptions {
  words: readonly QuranWord[];
  /** Called once with the settled session when recitation ends. */
  onComplete: (session: HifzSession) => void;
  onError: (message: string) => void;
  mode: HifzMode;
  alerts: boolean;
  pauseOnError: boolean;
  /** Browser recognition is never enabled unless the learner explicitly opts in. */
  allowBrowserSpeech: boolean;
  /**
   * Called once per final segment with newly confirmed mistakes. `firstIndex` points at the first
   * expected word among them, or null when only an extra word was added.
   */
  onAlert?: (newMistakes: number, firstIndex: number | null) => void;
  onUncertain?: (count: number) => void;
}

function firstMistakeIndex(
  session: HifzSession,
  fromIndex: number,
): number | null {
  for (let index = fromIndex; index < session.cursor; index++) {
    const result = session.results[index];
    if (result?.status === "wrong" || result?.status === "skipped") {
      return index;
    }
  }
  return null;
}

/**
 * Continuous recitation against a passage. Settled results are kept when recognition fails or the
 * learner pauses; a false score is never completed. Local recognition is used on the desktop app,
 * browser recognition only after explicit opt-in, and no cloud fallback is attempted.
 */
export function useRecitation({
  words,
  onComplete,
  onError,
  mode,
  alerts,
  pauseOnError,
  allowBrowserSpeech,
  onAlert,
  onUncertain,
}: RecitationOptions) {
  const forms = useMemo(() => expectedForms(words), [words]);
  const [session, setSession] = useState(() => createSession(words.length));
  const [interim, setInterim] = useState<number[]>([]);
  const [heard, setHeard] = useState("");
  const [status, setStatus] = useState<RecitationStatus>("idle");
  const [local, setLocal] = useState<boolean | null>(null);

  const sessionRef = useRef(session);
  const streamRef = useRef<ArabicStream | null>(null);
  const finishingRef = useRef(false);
  const completedRef = useRef(false);
  const generation = useRef(0);
  const callbacks = useRef({
    onComplete,
    onError,
    onAlert,
    onUncertain,
    mode,
    alerts,
    pauseOnError,
    allowBrowserSpeech,
  });

  useEffect(() => {
    callbacks.current = {
      onComplete,
      onError,
      onAlert,
      onUncertain,
      mode,
      alerts,
      pauseOnError,
      allowBrowserSpeech,
    };
  });

  const update = useCallback((next: HifzSession) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const fail = useCallback((run: number, code: string, isLocal: boolean) => {
    if (run !== generation.current) return;
    generation.current++;
    finishingRef.current = false;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream?.cancel) stream.cancel();
    else void stream?.stop();
    setInterim([]);
    setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
    callbacks.current.onError(messageFor(code, isLocal));
  }, []);

  const finish = useCallback(
    async (intent: "finish" | "pause") => {
      if (finishingRef.current) return;
      if (intent === "finish" && completedRef.current) return;
      finishingRef.current = true;
      const run = generation.current;
      const stream = streamRef.current;
      streamRef.current = null;
      setStatus(intent === "pause" ? "pausing" : "stopping");

      // Local stop flushes the last phrase and waits for every pending final. Browser stop races a
      // short timeout. Either way, finals already delivered are applied by onFinal.
      try {
        await stream?.stop();
      } catch {
        // A stream that has already failed has nothing left to flush.
      }
      if (run !== generation.current) {
        // A newer run owns the panel now; leave its in-flight state untouched.
        return;
      }
      generation.current++;
      setInterim([]);

      if (intent === "pause") {
        finishingRef.current = false;
        setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
        return;
      }

      if (!hasSpeech(sessionRef.current)) {
        finishingRef.current = false;
        setStatus("idle");
        callbacks.current.onError(speechErrorMessage("silence"));
        return;
      }

      const settled = finishSession(sessionRef.current, forms);
      update(settled);
      completedRef.current = true;
      finishingRef.current = false;
      setStatus("done");
      callbacks.current.onComplete(settled);
    },
    [forms, update],
  );

  const begin = useCallback(
    async (resume: boolean) => {
      const run = ++generation.current;
      finishingRef.current = false;
      const previous = streamRef.current;
      streamRef.current = null;
      if (previous?.cancel) previous.cancel();
      else void previous?.stop();

      if (!resume) {
        update(createSession(words.length));
        completedRef.current = false;
      }
      setInterim([]);
      setHeard("");
      setStatus("starting");

      const onLocalHost = localHost();
      const localAvailable = onLocalHost
        ? await hasLocalSpeech().catch(() => false)
        : false;
      if (run !== generation.current) return;
      setLocal(localAvailable);

      const handlers: StreamHandlers = {
        onFinal(text, metadata) {
          if (run !== generation.current) return;
          const clean = text.trim();
          if (!clean) return;
          setHeard(clean);
          const before = sessionRef.current;
          const applied = applyFinal(before, forms, clean, {
            confidence: metadata?.confidence,
          });
          update(applied.session);
          setInterim([]);

          const immediate = callbacks.current.mode !== "blind";
          const flushing = finishingRef.current;
          if (immediate && !flushing) {
            if (applied.newMistakes > 0) {
              if (callbacks.current.alerts)
                navigator.vibrate?.(MISTAKE_BUZZ_MS);
              callbacks.current.onAlert?.(
                applied.newMistakes,
                firstMistakeIndex(applied.session, before.cursor),
              );
            }
            if (applied.newUncertain > 0) {
              callbacks.current.onUncertain?.(applied.newUncertain);
            }
          }

          if (!finishingRef.current && isFinished(applied.session)) {
            void finish("finish");
            return;
          }
          if (
            immediate &&
            !finishingRef.current &&
            callbacks.current.pauseOnError &&
            applied.newMistakes > 0
          ) {
            void finish("pause");
          }
        },
        onInterim(text) {
          if (run !== generation.current) return;
          if (callbacks.current.mode === "blind") return;
          setHeard(text);
          setInterim(
            text ? previewInterim(sessionRef.current, forms, text) : [],
          );
        },
        onError(code) {
          fail(run, code, onLocalHost);
        },
      };

      let stream: ArabicStream | null = null;
      if (onLocalHost) {
        if (!localAvailable) {
          setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
          callbacks.current.onError(LOCAL_UNAVAILABLE_MESSAGE);
          return;
        }
        try {
          stream = await localSpeech(handlers);
        } catch {
          if (run !== generation.current) return;
          setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
          callbacks.current.onError(speechErrorMessage("worker-failed"));
          return;
        }
      } else {
        if (!callbacks.current.allowBrowserSpeech) {
          setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
          callbacks.current.onError(BROWSER_OFF_MESSAGE);
          return;
        }
        if (!isRecognitionSupported()) {
          setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
          callbacks.current.onError(BROWSER_UNSUPPORTED_MESSAGE);
          return;
        }
        stream = streamArabic(handlers);
      }

      if (run !== generation.current) {
        stream?.cancel?.();
        return;
      }
      if (!stream) {
        setStatus(hasSpeech(sessionRef.current) ? "paused" : "idle");
        callbacks.current.onError(BROWSER_UNSUPPORTED_MESSAGE);
        return;
      }
      streamRef.current = stream;
      setStatus("listening");
    },
    [fail, finish, forms, update, words.length],
  );

  const start = useCallback(() => {
    completedRef.current = false;
    void begin(false);
  }, [begin]);

  const resume = useCallback(() => {
    void begin(true);
  }, [begin]);

  const stop = useCallback(() => {
    void finish("finish");
  }, [finish]);

  const pause = useCallback(() => {
    void finish("pause");
  }, [finish]);

  const cancel = useCallback(() => {
    generation.current++;
    finishingRef.current = false;
    completedRef.current = false;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream?.cancel) stream.cancel();
    else void stream?.stop();
    setInterim([]);
    setHeard("");
    setStatus("idle");
  }, []);

  const retryFrom = useCallback(
    (index: number) => {
      const current = sessionRef.current;
      const at = Math.max(0, Math.min(Math.floor(index), words.length));
      const results = current.results.slice(0, at);
      while (results.length < words.length) results.push(undefined);
      const next: HifzSession = {
        results,
        cursor: at,
        carry: [],
        // Insertions at or after the gap belong to the words being retried.
        insertions: current.insertions.filter(
          (insertion) => insertion.before < at,
        ),
      };
      update(next);
      completedRef.current = false;
      setInterim([]);
      setHeard("");
      void begin(true);
    },
    [begin, update, words.length],
  );

  // Release the microphone when the passage changes or the panel closes. No state is written
  // during unmount; the generation bump makes any in-flight response stale.
  useEffect(
    () => () => {
      generation.current++;
      finishingRef.current = true;
      completedRef.current = true;
      const stream = streamRef.current;
      streamRef.current = null;
      if (stream?.cancel) stream.cancel();
      else void stream?.stop();
    },
    [words],
  );

  return {
    /** Whether local speech was available on the last start. Null until checked. */
    local,
    session,
    interim,
    heard,
    status,
    start,
    stop,
    pause,
    resume,
    cancel,
    retryFrom,
  };
}
