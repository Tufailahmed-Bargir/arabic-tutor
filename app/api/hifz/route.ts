import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const directory = join(homedir(), ".cache", "hifz-arabic");
const maxBytes = 16000 * 2 * 25;
const size = z.coerce.number().int().positive().max(maxBytes).multipleOf(2);
let busy = false;

function available(request: Request) {
  const host = request.headers.get("host");
  return (
    !!host &&
    /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) &&
    existsSync(join(directory, "model.bin"))
  );
}
export function GET(request: Request) {
  return Response.json(
    { available: available(request) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Fixed adapter to the locally installed faster-whisper runtime. Only raw PCM goes to stdin.
const transcribe = `
import sys, numpy as np
from faster_whisper import WhisperModel
audio=np.frombuffer(sys.stdin.buffer.read(), dtype='<i2').astype(np.float32)/32768
model=WhisperModel(sys.argv[1],device='cpu',compute_type='int8',cpu_threads=4,local_files_only=True)
segments,_=model.transcribe(audio,language='ar',beam_size=3,condition_on_previous_text=False,vad_filter=True,vad_parameters=dict(min_silence_duration_ms=600))
print(' '.join(s.text.strip() for s in segments if s.no_speech_prob < 0.65))
`;

function recognize(audio: Buffer, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(
      "python",
      ["-I", "-X", "utf8", "-c", transcribe, directory],
      {
        windowsHide: true,
        timeout: 60000,
        signal,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    let result = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => {
      result += s;
    });
    child.once("error", reject);
    child.stdin.on("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(result.trim())
        : reject(new Error("Transcription failed")),
    );
    child.stdin.end(audio);
  });
}
export async function POST(request: Request) {
  if (
    !available(request) ||
    request.headers.get("origin") !== "http://" + request.headers.get("host") ||
    request.headers.get("content-type") !== "audio/pcm"
  )
    return new Response(null, { status: 403 });
  const length = size.safeParse(request.headers.get("content-length"));
  if (!length.success) return new Response(null, { status: 400 });
  if (busy) return new Response(null, { status: 429 });
  busy = true;
  try {
    const audio = Buffer.from(await request.arrayBuffer());
    if (audio.length !== length.data)
      return new Response(null, { status: 400 });
    const text = await recognize(audio, request.signal);
    return Response.json(
      { text },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return new Response(null, { status: 503 });
  } finally {
    busy = false;
  }
}
