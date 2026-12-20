import { startMicCapture } from "@/features/talk/gemini";
import type { ArabicStream, StreamHandlers } from "@/lib/recognition";
import { z } from "zod";

const endpoint = "/api/hifz";
export function localHost() {
  return ["localhost", "127.0.0.1"].includes(location.hostname);
}
export async function hasLocalSpeech() {
  if (!localHost()) return false;
  const response = await fetch(endpoint, {
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error("Local speech unavailable");
  return (await response.json()).available === true;
}

const transcript = z.object({ text: z.string() });

// The shared microphone worklet delivers 100 ms blocks of 16 kHz mono PCM.
export function phraseBuffer() {
  let blocks: Int16Array[] = [];
  let silence = 0,
    voice = 0;
  function flush() {
    const samples = voice >= 3 ? new Int16Array(blocks.length * 1600) : null;
    if (samples) blocks.forEach((chunk, i) => samples.set(chunk, i * 1600));
    blocks = [];
    silence = voice = 0;
    return samples;
  }
  return {
    flush,
    add(block: Int16Array) {
      let energy = 0;
      for (const sample of block) energy += sample * sample;
      if (Math.sqrt(energy / block.length) > 170) {
        voice++;
        silence = 0;
      } else silence++;
      blocks.push(block);
      if (!voice && blocks.length > 3) blocks.shift();
      if (blocks.length >= 220 || (voice && silence >= 7)) return flush();
      return null;
    },
  };
}

export async function localSpeech(
  handlers: StreamHandlers,
): Promise<ArabicStream> {
  const buffer = phraseBuffer();
  const controller = new AbortController();
  let queue = Promise.resolve();
  let stopped = false,
    failed = false;
  let pending = 0;
  function fail() {
    if (failed || controller.signal.aborted) return;
    failed = true;
    if (!stopped) mic.close();
    handlers.onError("local-failed");
  }
  function send(samples: Int16Array<ArrayBuffer> | null) {
    if (!samples || failed) return;
    if (++pending > 12) {
      fail();
      return;
    }
    queue = queue
      .then(async () => {
        if (failed || controller.signal.aborted) return;
        const response = await fetch(endpoint, {
          method: "POST",
          body: new Blob([samples.buffer], { type: "audio/pcm" }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Speech unavailable");
        const { text } = transcript.parse(await response.json());
        if (text && !controller.signal.aborted) handlers.onFinal(text);
      })
      .catch(fail)
      .finally(() => {
        pending--;
      });
  }
  const mic = await startMicCapture((chunk) => send(buffer.add(chunk)));
  return {
    cancel() {
      controller.abort();
      if (!stopped && !failed) mic.close();
      stopped = true;
    },
    async stop() {
      if (!stopped && !failed) {
        stopped = true;
        mic.close();
        send(buffer.flush());
      }
      await queue;
    },
  };
}
