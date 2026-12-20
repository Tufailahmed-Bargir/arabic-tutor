"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { hasLocalSpeech, localSpeech } from "./local-speech";
import {
  streamArabic,
  type StreamHandlers,
  type ArabicStream,
} from "@/lib/recognition";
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
  "idle" | "starting" | "listening" | "paused" | "stopping" | "done";

const MISTAKE_BUZZ_MS = 35;

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed":
    "Microphone access was blocked. Allow it in your browser's site settings and try again.",
  "service-not-allowed":
    "Your browser's speech service is turned off. Enable it, or try Chrome or Edge.",
  "audio-capture": "No microphone could be started on this device.",
  network:
    "Your browser’s speech service couldn’t connect. Open My Learning on your PC for offline recognition.",
  "local-failed":
    "Local recognition stopped. Check that the desktop app is running, then resume from the last highlighted word.",
  "language-not-supported":
    "Your browser's speech service doesn't support Arabic. Try Chrome or Edge.",
};
const FALLBACK_ERROR = "Listening stopped unexpectedly. Try again.";

async function ensureMicrophone(): Promise<string | null> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return "Recording needs a secure connection (HTTPS or localhost).";
  }
  try {
    const media = await navigator.mediaDevices.getUserMedia({ audio: true });
    media.getTracks().forEach((t) => t.stop());
    return null;
  } catch (e) {
    const denied = e instanceof DOMException && e.name === "NotAllowedError";
    return denied
      ? (ERROR_MESSAGES["not-allowed"] ?? FALLBACK_ERROR)
      : (ERROR_MESSAGES["audio-capture"] ?? FALLBACK_ERROR);
  }
}

interface RecitationOptions {
  words: readonly QuranWord[];
  /** Called once with the settled session when recitation ends. */
  onComplete: (session: HifzSession) => void;
  onError: (message: string) => void;
}

export function useRecitation({
  words,
  onComplete,
  onError,
}: RecitationOptions) {
  const forms = useMemo(() => expectedForms(words), [words]);
  const [session, setSession] = useState(() => createSession(words.length));
  const [interim, setInterim] = useState<number[]>([]);
  const [heard, setHeard] = useState("");
  const [status, setStatus] = useState<RecitationStatus>("idle");

  const [local, setLocal] = useState(false);
  const sessionRef = useRef(session);
  const streamRef = useRef<ArabicStream | null>(null);
  const finishingRef = useRef(false);
  const generation = useRef(0);
  const callbacks = useRef({ onComplete, onError });
  useEffect(() => {
    callbacks.current = { onComplete, onError };
  });

  const update = useCallback((next: HifzSession) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const finish = useCallback(
    async (pause = false) => {
      if (finishingRef.current) return;
      finishingRef.current = true;
      const run = generation.current;
      setStatus("stopping");
      const stream = streamRef.current;
      await stream?.stop();
      if (run !== generation.current) return;
      streamRef.current = null;
      generation.current++;
      if (
        !pause &&
        !sessionRef.current.cursor &&
        !sessionRef.current.carry.length
      ) {
        finishingRef.current = false;
        setStatus("idle");
        callbacks.current.onError(
          "No Arabic speech detected. Check your microphone and try again.",
        );
        return;
      }
      setInterim([]);
      if (pause && !isFinished(sessionRef.current)) {
        finishingRef.current = false;
        setStatus("paused");
        return;
      }
      const settled = finishSession(sessionRef.current, forms);
      update(settled);
      setStatus("done");
      callbacks.current.onComplete(settled);
    },
    [forms, update],
  );

  const start = useCallback(
    async (resume = false) => {
      const run = ++generation.current;
      setStatus("starting");
      const offline = await hasLocalSpeech().catch(() => null);
      if (run !== generation.current) return;
      setLocal(offline === true);
      const micError =
        offline === null
          ? "Couldn’t reach the local speech checker. Reopen My Learning and try again."
          : offline
            ? null
            : await ensureMicrophone();
      if (run !== generation.current) return;
      if (micError) {
        setStatus(resume ? "paused" : "idle");
        callbacks.current.onError(micError);
        return;
      }

      finishingRef.current = false;
      if (!resume) update(createSession(words.length));
      setInterim([]);
      setHeard("");

      let failed = false;
      const handlers: StreamHandlers = {
        onFinal(text) {
          if (run !== generation.current) return;
          setHeard(text);
          const { session: next, newMistakes } = applyFinal(
            sessionRef.current,
            forms,
            text,
          );
          update(next);
          setInterim([]);
          if (newMistakes > 0) navigator.vibrate?.(MISTAKE_BUZZ_MS);
          if (isFinished(next)) void finish();
        },
        onInterim(text) {
          if (run !== generation.current) return;
          if (text) setHeard(text);
          setInterim(
            text ? previewInterim(sessionRef.current, forms, text) : [],
          );
        },
        onError(error) {
          if (run !== generation.current) return;
          if (offline) {
            generation.current++;
            streamRef.current = null;
            finishingRef.current = false;
            setInterim([]);
            setStatus(sessionRef.current.cursor || resume ? "paused" : "idle");
            callbacks.current.onError(ERROR_MESSAGES[error] ?? FALLBACK_ERROR);
            return;
          }
          if (finishingRef.current) return;
          failed = true;
          streamRef.current = null;
          callbacks.current.onError(ERROR_MESSAGES[error] ?? FALLBACK_ERROR);
          // Keep what was already recited: show its summary rather than discarding it.
          if (sessionRef.current.cursor > 0) {
            void finish();
          } else {
            setStatus("idle");
            setInterim([]);
          }
        },
      };
      const stream = offline
        ? await localSpeech(handlers).catch((e: unknown) => {
            handlers.onError(
              e instanceof DOMException && e.name === "NotAllowedError"
                ? "not-allowed"
                : "audio-capture",
            );
            return null;
          })
        : streamArabic(handlers);
      if (failed || run !== generation.current) {
        stream?.cancel?.();
        return;
      }
      if (!stream) {
        setStatus("idle");
        callbacks.current.onError(
          "Your browser can't recognise speech. Use Chrome, Edge or Safari.",
        );
        return;
      }
      streamRef.current = stream;
      setStatus("listening");
    },
    [finish, forms, update, words.length],
  );

  // Release the microphone when the passage changes or the page closes.
  useEffect(
    () => () => {
      generation.current++;
      finishingRef.current = true;
      if (streamRef.current?.cancel) streamRef.current.cancel();
      else void streamRef.current?.stop();
      streamRef.current = null;
    },
    [words],
  );

  return {
    local,
    session,
    interim,
    heard,
    status,
    start,
    stop: () => finish(),
    pause: () => finish(true),
    resume: () => start(true),
  };
}
