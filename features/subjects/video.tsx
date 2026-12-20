"use client";
import { useEffect, useRef, useState } from "react";
import { getProgress, progressActions } from "@/features/progress/use-progress";
import { continuousStep, seconds } from "./time";
import type { Course } from "./catalog";

interface PlayerApi {
  getCurrentTime(): number;
  getPlaybackRate(): number;
  getPlayerState(): number;
  destroy(): void;
}
type Api = {
  Player: new (
    el: HTMLIFrameElement,
    options: {
      events: {
        onReady: () => void;
        onStateChange: (event: { data: number }) => void;
        onError: () => void;
      };
    },
  ) => PlayerApi;
};
declare global {
  interface Window {
    YT?: Api;
    onYouTubeIframeAPIReady?: () => void;
  }
}
let pending: Promise<Api> | undefined;
function youtube() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!pending)
    pending = new Promise<Api>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      window.onYouTubeIframeAPIReady = () => {
        if (window.YT?.Player) resolve(window.YT);
      };
      script.onerror = () => {
        pending = undefined;
        reject(new Error("Player unavailable"));
      };
      document.head.append(script);
    });
  return pending;
}

export function Video({
  lesson,
  slug,
}: {
  lesson: Course["lessons"][number];
  slug: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [issue, setIssue] = useState(false);
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const { id, title, duration } = lesson;
    const length = seconds(duration);
    const record = getProgress().videoCourses?.[slug];
    const start = record?.done.includes(id)
      ? 0
      : Math.floor(record?.playback?.[id]?.position ?? 0);
    const frame = document.createElement("iframe");
    frame.title = title;
    frame.className = "size-full";
    frame.allow = "encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.src =
      "https://www.youtube-nocookie.com/embed/" +
      id +
      "?" +
      new URLSearchParams({
        enablejsapi: "1",
        origin: location.origin,
        start: String(start),
        playsinline: "1",
      }).toString();
    root.append(frame);
    let alive = true,
      ready = false,
      playing = false;
    let player: PlayerApi | undefined;
    let position = start,
      at = performance.now();
    function sample() {
      if (!alive || !ready || !player || !playing) return;
      const now = performance.now();
      const current = Math.min(length, player.getCurrentTime());
      if (!Number.isFinite(current) || current < 0) return;
      if (
        continuousStep(
          position,
          current,
          (now - at) / 1000,
          player.getPlaybackRate() || 1,
        )
      )
        progressActions.watchVideo(slug, id, length, position, current);
      position = current;
      at = now;
    }
    const timer = window.setInterval(sample, 1000);
    const timeout = window.setTimeout(() => {
      if (!ready) setIssue(true);
    }, 15000);
    window.addEventListener("pagehide", sample);
    youtube()
      .then((api) => {
        if (!alive) return;
        player = new api.Player(frame, {
          events: {
            onReady() {
              if (alive) {
                ready = true;
                setIssue(false);
              }
            },
            onError() {
              if (alive) setIssue(true);
            },
            onStateChange({ data }) {
              if (!alive || !player) return;
              sample();
              playing = data === 1;
              if (playing) {
                const current = player.getCurrentTime();
                if (Math.abs(current - position) > 1) position = current;
                at = performance.now();
              }
            },
          },
        });
      })
      .catch(() => {
        if (alive) setIssue(true);
      });
    return () => {
      sample();
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", sample);
      player?.destroy();
      root.replaceChildren();
    };
  }, [lesson, slug]);
  return (
    <>
      <div ref={host} className="aspect-video w-full bg-black" />
      {issue && (
        <p role="status" className="p-3 text-sm">
          Playback tracking is unavailable. Use the YouTube link and mark the
          lecture complete manually.
        </p>
      )}
    </>
  );
}
