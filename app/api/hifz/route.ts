import { z } from "zod";

import {
  HifzWorkerError,
  modelAvailable,
  transcribeLocal,
} from "@/lib/hifz-worker";

const SAMPLE_RATE = 16_000;
const MAX_SECONDS = 15;
const MAX_PCM_BYTES = SAMPLE_RATE * 2 * MAX_SECONDS; // 480 000 bytes (15 s)
const MAX_BASE64_CHARS = Math.ceil(MAX_PCM_BYTES / 3) * 4; // 640 000 chars
const MAX_BODY_BYTES = MAX_BASE64_CHARS + 4096;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const requestSchema = z
  .object({
    type: z.enum(["warm", "partial", "final"]),
    seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    pcm: z.string().optional(),
    sampleRate: z.literal(SAMPLE_RATE).optional(),
  })
  .strict();

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

function localHost(host: string | null): host is string {
  return host !== null && LOCAL_HOST.test(host);
}

export function GET(request: Request) {
  const host = request.headers.get("host");
  const available = localHost(host) && modelAvailable();
  return json({ available });
}

type BodyResult = { ok: true; text: string } | { ok: false; tooLarge: boolean };

async function readBody(request: Request, limit: number): Promise<BodyResult> {
  if (!request.body) return { ok: true, text: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, tooLarge: false };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(merged),
    };
  } catch {
    return { ok: false, tooLarge: false };
  }
}

export async function POST(request: Request) {
  const host = request.headers.get("host");
  if (!localHost(host)) return json({ error: "forbidden" }, 403);
  if (request.headers.get("origin") !== `http://${host}`)
    return json({ error: "forbidden" }, 403);

  const contentType = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/json")
    return json({ error: "invalid-request" }, 400);

  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isInteger(length) || length < 0)
      return json({ error: "invalid-request" }, 400);
    if (length > MAX_BODY_BYTES)
      return json({ error: "payload-too-large" }, 413);
  }

  const body = await readBody(request, MAX_BODY_BYTES);
  if (!body.ok)
    return json(
      { error: body.tooLarge ? "payload-too-large" : "invalid-request" },
      body.tooLarge ? 413 : 400,
    );

  let raw: unknown;
  try {
    raw = JSON.parse(body.text);
  } catch {
    return json({ error: "invalid-request" }, 400);
  }

  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return json({ error: "invalid-request" }, 400);
  const { type, seq, pcm } = parsed.data;

  let audio: Buffer | undefined;
  if (type !== "warm") {
    if (typeof pcm !== "string" || pcm.length === 0)
      return json({ error: "invalid-request" }, 400);
    if (pcm.length > MAX_BASE64_CHARS)
      return json({ error: "payload-too-large" }, 413);
    if (pcm.length % 4 !== 0 || !BASE64.test(pcm))
      return json({ error: "invalid-request" }, 400);
    audio = Buffer.from(pcm, "base64");
    if (audio.byteLength > MAX_PCM_BYTES)
      return json({ error: "payload-too-large" }, 413);
    if (audio.byteLength === 0 || audio.byteLength % 2 !== 0)
      return json({ error: "invalid-request" }, 400);
  }

  try {
    const result = await transcribeLocal({ type, pcm: audio });
    return json({
      seq,
      type: result.type,
      text: result.text,
      confidence: result.confidence,
      words: result.words,
    });
  } catch (error) {
    if (error instanceof HifzWorkerError) {
      if (error.code === "overloaded")
        return json({ error: "overloaded" }, 429);
      if (error.code === "model-unavailable")
        return json({ error: "model-unavailable" }, 503);
      return json({ error: "worker-failed" }, 503);
    }
    return json({ error: "worker-failed" }, 503);
  }
}
