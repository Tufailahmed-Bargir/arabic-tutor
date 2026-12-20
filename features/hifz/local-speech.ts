import { z } from "zod";

import {
  int16ToBase64,
  startMicCapture,
  type MicCapture,
} from "@/features/talk/gemini";
import type { ArabicStream, StreamHandlers } from "@/lib/recognition";
import { speechErrorMessage, type SpeechErrorCode } from "./speech-errors";
import {
  SAMPLE_RATE,
  StreamCore,
  type StreamRequest,
  type StreamResponse,
  type StreamSink,
} from "./stream-windows";

export { speechErrorMessage, type SpeechErrorCode };
export { SAMPLE_RATE };

const endpoint = "/api/hifz";
const CHECK_TIMEOUT_MS = 4000;
const PARTIAL_TIMEOUT_MS = 20_000;
const FINAL_TIMEOUT_MS = 40_000;
const WARM_TIMEOUT_MS = 35_000;

const availabilitySchema = z.object({ available: z.boolean() });

const wordSchema = z.object({
  word: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  confidence: z.number(),
});

const responseSchema = z.object({
  seq: z.number().int(),
  type: z.enum(["warm", "partial", "final"]),
  text: z.string(),
  confidence: z.number(),
  words: z.array(wordSchema),
});

const errorSchema = z.object({ error: z.string() });

export function localHost(): boolean {
  if (typeof location === "undefined") return false;
  return ["localhost", "127.0.0.1"].includes(location.hostname);
}

async function checkAvailability(): Promise<
  "available" | "model-unavailable" | "network"
> {
  if (!localHost()) return "network";
  try {
    const response = await fetch(endpoint, {
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) return "network";
    const parsed = availabilitySchema.safeParse(await response.json());
    if (!parsed.success) return "network";
    return parsed.data.available ? "available" : "model-unavailable";
  } catch {
    return "network";
  }
}

export async function hasLocalSpeech(): Promise<boolean> {
  return (await checkAvailability()) === "available";
}

/** Starts the local worker early so the first spoken words don't wait for a cold model load. */
export async function warmLocalSpeech(): Promise<boolean> {
  if (!localHost()) return false;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ type: "warm", seq: 0 }),
      signal: AbortSignal.timeout(WARM_TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const parsed = responseSchema.safeParse(await response.json());
    return parsed.success && parsed.data.type === "warm";
  } catch {
    return false;
  }
}

function micErrorCode(error: unknown): SpeechErrorCode {
  let name = "";
  if (typeof error === "object" && error !== null && "name" in error) {
    const value = (error as { name?: unknown }).name;
    if (typeof value === "string") name = value;
  }
  if (
    name === "NotAllowedError" ||
    name === "SecurityError" ||
    name === "PermissionDeniedError"
  )
    return "not-allowed";
  return "audio-capture";
}

async function classifyHttpError(response: Response): Promise<SpeechErrorCode> {
  if (response.status === 429) return "overloaded";
  try {
    const parsed = errorSchema.safeParse(await response.json());
    if (parsed.success) {
      if (parsed.data.error === "model-unavailable") return "model-unavailable";
      if (parsed.data.error === "overloaded") return "overloaded";
    }
  } catch {
    // Fall through to a generic worker failure.
  }
  return "worker-failed";
}

const inertStream: ArabicStream = {
  cancel() {},
  async stop() {},
};

export async function localSpeech(
  handlers: StreamHandlers,
): Promise<ArabicStream> {
  if (!localHost()) {
    handlers.onError("network");
    return inertStream;
  }

  const availability = await checkAvailability();
  if (availability === "model-unavailable") {
    handlers.onError("model-unavailable");
    return inertStream;
  }
  if (availability === "network") {
    handlers.onError("network");
    return inertStream;
  }

  let mic: MicCapture | null = null;
  let cancelled = false;
  let errorEmitted = false;
  let stopStarted = false;
  let resolveDrained = () => {};
  const drained = new Promise<void>((resolve) => {
    resolveDrained = resolve;
  });
  const sessionAbort = new AbortController();

  function closeMic() {
    const current = mic;
    mic = null;
    if (!current) return;
    try {
      current.close();
    } catch {
      // The capture may already be closed.
    }
  }

  let core: StreamCore | null = null;

  function reportError(code: SpeechErrorCode) {
    if (errorEmitted || cancelled) return;
    errorEmitted = true;
    closeMic();
    sessionAbort.abort();
    handlers.onError(code);
  }

  async function sendRequest(request: StreamRequest): Promise<void> {
    if (cancelled || errorEmitted) return;
    const requestAbort = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(
      () => {
        timedOut = true;
        requestAbort.abort();
      },
      request.type === "partial" ? PARTIAL_TIMEOUT_MS : FINAL_TIMEOUT_MS,
    );
    const onSessionAbort = () => requestAbort.abort();
    sessionAbort.signal.addEventListener("abort", onSessionAbort, {
      once: true,
    });
    if (sessionAbort.signal.aborted) requestAbort.abort();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          type: request.type,
          seq: request.seq,
          pcm: int16ToBase64(request.pcm),
          sampleRate: SAMPLE_RATE,
        }),
        signal: requestAbort.signal,
      });
      if (cancelled || errorEmitted) return;
      if (!response.ok) {
        core?.fail(await classifyHttpError(response));
        return;
      }
      const parsed = responseSchema.safeParse(await response.json());
      if (cancelled || errorEmitted) return;
      if (!parsed.success) {
        core?.fail("worker-failed");
        return;
      }
      const frame = parsed.data;
      if (frame.seq !== request.seq || frame.type !== request.type) return;
      const streamResponse: StreamResponse = {
        seq: frame.seq,
        type: frame.type,
        text: frame.text,
        confidence: frame.confidence,
        words: frame.words,
      };
      core?.receive(streamResponse);
    } catch {
      if (cancelled || errorEmitted) return;
      core?.fail(timedOut ? "worker-failed" : "network");
    } finally {
      clearTimeout(timeout);
      sessionAbort.signal.removeEventListener("abort", onSessionAbort);
    }
  }

  const sink: StreamSink = {
    send(request) {
      void sendRequest(request);
    },
    onInterim(text) {
      if (cancelled || errorEmitted) return;
      handlers.onInterim(text);
    },
    onFinal(text, meta) {
      if (cancelled || errorEmitted) return;
      handlers.onFinal(text, meta);
    },
    onError(code) {
      reportError(code);
    },
    onDrained() {
      resolveDrained();
    },
  };

  core = new StreamCore(sink);

  try {
    mic = await startMicCapture((chunk) => {
      if (cancelled || errorEmitted) return;
      core?.addChunk(chunk);
    });
  } catch (error) {
    const code = micErrorCode(error);
    if (!cancelled && !errorEmitted) {
      errorEmitted = true;
      handlers.onError(code);
    }
    resolveDrained();
    return inertStream;
  }

  if (cancelled || errorEmitted) {
    closeMic();
    resolveDrained();
    return inertStream;
  }

  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      core?.cancel();
      sessionAbort.abort();
      closeMic();
      resolveDrained();
    },
    async stop() {
      if (cancelled) return;
      if (!stopStarted) {
        stopStarted = true;
        closeMic();
        core?.stop();
      }
      await drained;
    },
  };
}
