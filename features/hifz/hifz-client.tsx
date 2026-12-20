"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";

import { useProgress } from "@/features/progress/use-progress";
import { isRecognitionSupported } from "@/lib/recognition";
import { DEFAULT_HIFZ_SETTINGS } from "@/lib/storage";
import { localHost, warmLocalSpeech } from "./local-speech";
import { fetchSurahFile, surahWords } from "./quran";
import { RecitePanel } from "./recite-panel";
import { ReviewQueue } from "./review-queue";
import { SetupForm, type Passage } from "./setup-form";
import type { QuranSurahFile, QuranWord } from "./types";
import { VoiceSearch } from "./voice-search";

const DEFAULT_PASSAGE: Passage = { surah: 1, from: 1, to: 7 };

type Stage =
  | { kind: "setup" }
  | {
      kind: "recite";
      passage: Passage;
      words: QuranWord[];
      focusWordId: string | null;
      run: number;
    };

const noop = () => () => {};

function focusInPassage(
  focusWordId: string | null,
  passage: Passage,
): string | null {
  if (!focusWordId) return null;
  const [surahText, ayahText] = focusWordId.split(":");
  const surah = Number(surahText);
  const ayah = Number(ayahText);
  if (surah !== passage.surah || !Number.isFinite(ayah)) return null;
  return ayah >= passage.from && ayah <= passage.to ? focusWordId : null;
}

export function HifzClient() {
  useEffect(() => {
    void warmLocalSpeech();
  }, []);

  // Speech support is only known in the browser; assume it during server render.
  const supported = useSyncExternalStore(
    noop,
    () => isRecognitionSupported() || localHost(),
    () => true,
  );
  const progress = useProgress();
  const settings = progress?.hifzSettings ?? DEFAULT_HIFZ_SETTINGS;

  const [stage, setStage] = useState<Stage>({ kind: "setup" });
  const [passage, setPassage] = useState<Passage>(DEFAULT_PASSAGE);
  const [cache, setCache] = useState<Map<number, QuranSurahFile>>(new Map());
  const openSeq = useRef(0);

  async function open(next: Passage, focusWordId: string | null = null) {
    const seq = ++openSeq.current;
    try {
      const file = cache.get(next.surah) ?? (await fetchSurahFile(next.surah));
      if (seq !== openSeq.current) return;
      setCache((c) => new Map(c).set(next.surah, file));
      setPassage(next);
      setStage((s) => ({
        kind: "recite",
        passage: next,
        words: surahWords(file, next.from, next.to),
        focusWordId: focusInPassage(focusWordId, next),
        run: (s.kind === "recite" ? s.run : 0) + 1,
      }));
    } catch {
      if (seq !== openSeq.current) return;
      toast.error(
        "Couldn’t load the surah. Check your connection and try again.",
      );
    }
  }

  if (stage.kind === "recite") {
    return (
      <RecitePanel
        key={stage.run}
        passage={stage.passage}
        words={stage.words}
        settings={settings}
        focusWordId={stage.focusWordId}
        onRetry={(next) =>
          void open(next, focusInPassage(stage.focusWordId, next))
        }
        onChangePassage={() => setStage({ kind: "setup" })}
      />
    );
  }

  return (
    <div className="space-y-4">
      {!supported && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
        >
          <AlertCircle
            className="mt-0.5 size-4 shrink-0 text-amber-500"
            aria-hidden
          />
          This browser can’t recognise speech, so it can’t check your
          recitation. Open this page in Chrome, Edge or Safari, or use the
          desktop app for offline recognition.
        </div>
      )}
      <SetupForm defaultValues={passage} onStart={open} disabled={!supported} />
      <ReviewQueue
        onOpen={(next, focusWordId) => void open(next, focusWordId)}
      />
      <VoiceSearch onOpen={(next) => void open(next)} />
    </div>
  );
}
