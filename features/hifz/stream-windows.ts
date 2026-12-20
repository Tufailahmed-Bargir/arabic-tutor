import type { SpeechErrorCode } from "./speech-errors";

export const SAMPLE_RATE = 16_000;
/** The capture worklet posts 100 ms blocks (1600 samples at 16 kHz). */
export const BLOCK_SAMPLES = 1600;
export const VOICE_RMS = 170;
export const PRE_ROLL_BLOCKS = 3;
export const MIN_VOICE_BLOCKS = 3;
export const PAUSE_BLOCKS = 7;
export const MAX_WINDOW_BLOCKS = 56;
export const OVERLAP_BLOCKS = 4;
export const PARTIAL_INTERVAL_SAMPLES = 12_800; // 800 ms
/** Finals allowed to wait behind the one currently in flight. */
export const MAX_PENDING_FINALS = 2;

const MS_PER_SAMPLE = 1000 / SAMPLE_RATE;
const MAX_OVERLAP_MATCH = 6;
const OVERLAP_MATCH_TOLERANCE_MS = 150;

export interface SpeechWord {
  word: string;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface PartialRequest {
  seq: number;
  type: "partial";
  pcm: Int16Array;
  startSample: number;
  endSample: number;
  overlapSamples: number;
}

export interface FinalRequest {
  seq: number;
  type: "final";
  pcm: Int16Array;
  startSample: number;
  endSample: number;
  overlapSamples: number;
}

export type StreamRequest = PartialRequest | FinalRequest;

export interface StreamResponse {
  seq: number;
  type: "partial" | "final";
  text: string;
  confidence: number;
  words: readonly SpeechWord[];
}

export interface FinalMetadata {
  confidence: number;
  startMs: number;
  endMs: number;
}

export interface StreamSink {
  send(request: StreamRequest): void;
  onInterim(text: string): void;
  onFinal(text: string, metadata: FinalMetadata): void;
  onError(code: SpeechErrorCode): void;
  /** Called once the stream has drained after stop, cancel or failure. */
  onDrained(): void;
}

export interface TrimInput {
  previousText: string;
  overlapMs: number;
  text: string;
  words?: readonly SpeechWord[];
}

export interface TrimResult {
  text: string;
  droppedTokens: number;
}

const STRIP_MARKS =
  /[\u0640\u064B-\u065F\u0670\u200c-\u200f\ufeff.,!?;:،؛؟"'`()[\]{}«»…\-–—]/g;

export function normalizeSpeechToken(token: string): string {
  return token
    .normalize("NFC")
    .replace(STRIP_MARKS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase();
}

export function splitSpeechTokens(text: string): string[] {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

/**
 * Removes words already delivered by the previous final window. `words` (when
 * aligned with the transcript tokens) supplies window-relative timestamps so
 * the leading overlap region can be trimmed even when the boundary word's text
 * differs slightly from the previous hypothesis.
 */
export function trimOverlap({
  previousText,
  overlapMs,
  text,
  words = [],
}: TrimInput): TrimResult {
  const tokens = splitSpeechTokens(text);
  if (tokens.length === 0) return { text: "", droppedTokens: 0 };
  const prevTokens = splitSpeechTokens(previousText)
    .map(normalizeSpeechToken)
    .filter(Boolean);
  if (overlapMs <= 0 || prevTokens.length === 0) {
    return { text: tokens.join(" "), droppedTokens: 0 };
  }

  const aligned = words.length === tokens.length;
  let forced = 0;
  if (aligned) {
    while (forced < words.length && words[forced].endMs <= overlapMs) forced++;
  }

  const remaining = tokens.slice(forced);
  const remainingNorm = remaining.map(normalizeSpeechToken);
  const activeWords = aligned ? words.slice(forced) : [];
  let match = 0;
  const maxMatch = Math.min(
    prevTokens.length,
    remaining.length,
    MAX_OVERLAP_MATCH,
  );
  for (let k = maxMatch; k >= 1; k--) {
    let equal = true;
    for (let i = 0; i < k; i++) {
      if (prevTokens[prevTokens.length - k + i] !== remainingNorm[i]) {
        equal = false;
        break;
      }
    }
    if (!equal) continue;
    if (aligned) {
      const last = activeWords[k - 1];
      if (last && last.startMs > overlapMs + OVERLAP_MATCH_TOLERANCE_MS)
        continue;
    }
    match = k;
    break;
  }

  const dropped = forced + match;
  return { text: tokens.slice(dropped).join(" "), droppedTokens: dropped };
}

function rms(block: Int16Array): number {
  if (block.length === 0) return 0;
  let energy = 0;
  for (let i = 0; i < block.length; i++) {
    const sample = block[i];
    energy += sample * sample;
  }
  return Math.sqrt(energy / block.length);
}

function concatBlocks(blocks: readonly Int16Array[]): Int16Array {
  let total = 0;
  for (const block of blocks) total += block.length;
  const out = new Int16Array(total);
  let offset = 0;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.length;
  }
  return out;
}

function blockSamples(blocks: readonly Int16Array[]): number {
  let total = 0;
  for (const block of blocks) total += block.length;
  return total;
}

interface SegmentState {
  blocks: Int16Array[];
  /** Absolute sample index of `blocks[0]`. */
  startSample: number;
  /** Leading blocks copied from the previous window as overlap context. */
  contextBlocks: number;
  overlapSamples: number;
  voiceBlocks: number;
  silenceBlocks: number;
  /** Absolute sample anchor for the next partial in this segment. */
  lastPartialSample: number | null;
}

interface FinalItem {
  request: FinalRequest;
  overlapSamples: number;
  startSample: number;
  endSample: number;
}

function freshSegment(startSample: number): SegmentState {
  return {
    blocks: [],
    startSample,
    contextBlocks: 0,
    overlapSamples: 0,
    voiceBlocks: 0,
    silenceBlocks: 0,
    lastPartialSample: null,
  };
}

/**
 * Pure audio windowing and request-queue core for local recitation streaming.
 * It never touches the DOM, network or timers: drive it with capture chunks,
 * relay outbound requests through `sink.send`, and feed responses back through
 * `receive`.
 */
export class StreamCore {
  private readonly sink: StreamSink;
  private nextSeq = 1;
  private totalSamples = 0;
  private segment: SegmentState;
  private partialSeq: number | null = null;
  private partialOverlapSamples = 0;
  private finalInFlight: FinalItem | null = null;
  private finalQueue: FinalItem[] = [];
  private previousFinalText = "";
  private emittedText = false;
  private stopRequested = false;
  private drained = false;
  private closed = false;
  private failed = false;
  private cancelled = false;

  constructor(sink: StreamSink) {
    this.sink = sink;
    this.segment = freshSegment(0);
  }

  addChunk(chunk: Int16Array): void {
    if (this.closed || this.stopRequested || chunk.length === 0) return;
    const blockStart = this.totalSamples;
    this.totalSamples = blockStart + chunk.length;
    const voiced = rms(chunk) > VOICE_RMS;
    const seg = this.segment;

    if (seg.voiceBlocks === 0) {
      seg.blocks.push(chunk);
      if (voiced) {
        seg.voiceBlocks = 1;
        seg.silenceBlocks = 0;
        seg.lastPartialSample = blockStart;
      } else {
        seg.silenceBlocks++;
        if (seg.contextBlocks > 0 && seg.silenceBlocks >= PAUSE_BLOCKS) {
          // A long pause after a max-length split discards stale overlap context.
          const removed = seg.blocks.splice(0, seg.contextBlocks);
          seg.startSample += blockSamples(removed);
          seg.contextBlocks = 0;
          seg.overlapSamples = 0;
          seg.silenceBlocks = 0;
        }
        while (seg.blocks.length - seg.contextBlocks > PRE_ROLL_BLOCKS) {
          const [oldest] = seg.blocks.splice(seg.contextBlocks, 1);
          if (oldest) seg.startSample += oldest.length;
        }
      }
    } else {
      seg.blocks.push(chunk);
      if (voiced) {
        seg.voiceBlocks++;
        seg.silenceBlocks = 0;
      } else {
        seg.silenceBlocks++;
      }
    }

    if (seg.voiceBlocks >= MIN_VOICE_BLOCKS) {
      if (seg.silenceBlocks >= PAUSE_BLOCKS) {
        this.finalize("pause");
        return;
      }
      if (seg.blocks.length >= MAX_WINDOW_BLOCKS) {
        this.finalize("max");
        return;
      }
      this.maybePartial();
      return;
    }

    if (seg.voiceBlocks > 0 && seg.silenceBlocks >= PAUSE_BLOCKS) {
      // Clicks or fragments shorter than 300 ms are not sent for recognition.
      this.segment = freshSegment(this.totalSamples);
    }
  }

  receive(response: StreamResponse): void {
    if (this.closed) return;
    if (response.type === "partial") {
      if (this.partialSeq === null || response.seq !== this.partialSeq) return;
      this.partialSeq = null;
      const trimmed = trimOverlap({
        previousText: this.previousFinalText,
        overlapMs: this.partialOverlapSamples * MS_PER_SAMPLE,
        text: response.text,
        words: response.words,
      });
      this.sink.onInterim(trimmed.text);
      this.maybePartial();
      return;
    }
    const current = this.finalInFlight;
    if (!current || response.seq !== current.request.seq) return;
    this.finalInFlight = null;
    this.commitFinal(current, response);
    this.dispatchNextFinal();
    this.maybePartial();
    this.checkDrained();
  }

  stop(): void {
    if (this.cancelled) {
      this.resolveDrained();
      return;
    }
    if (this.stopRequested) return;
    if (this.closed) {
      this.resolveDrained();
      return;
    }
    this.stopRequested = true;
    this.partialSeq = null;
    if (this.segment.voiceBlocks >= MIN_VOICE_BLOCKS) {
      this.finalize("stop");
    } else {
      this.segment = freshSegment(this.totalSamples);
    }
    this.checkDrained();
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.closed = true;
    this.partialSeq = null;
    this.finalInFlight = null;
    this.finalQueue = [];
    this.segment = freshSegment(this.totalSamples);
    this.resolveDrained();
  }

  /** Transport-level failure (network, 503, 429, timeout…). Reported once. */
  fail(code: SpeechErrorCode): void {
    if (this.closed || this.cancelled) return;
    this.failed = true;
    this.closed = true;
    this.partialSeq = null;
    this.finalInFlight = null;
    this.finalQueue = [];
    this.segment = freshSegment(this.totalSamples);
    this.sink.onError(code);
    this.resolveDrained();
  }

  private maybePartial(): void {
    if (this.closed || this.stopRequested) return;
    if (this.partialSeq !== null) return;
    if (this.finalInFlight || this.finalQueue.length > 0) return;
    const seg = this.segment;
    if (seg.voiceBlocks < MIN_VOICE_BLOCKS) return;
    if (seg.silenceBlocks >= PAUSE_BLOCKS) return;
    if (seg.lastPartialSample === null) return;
    const endSample = seg.startSample + blockSamples(seg.blocks);
    if (endSample - seg.lastPartialSample < PARTIAL_INTERVAL_SAMPLES) return;
    const pcm = concatBlocks(seg.blocks);
    const seq = this.nextSeq++;
    seg.lastPartialSample = endSample;
    this.partialSeq = seq;
    this.partialOverlapSamples = seg.overlapSamples;
    this.sink.send({
      seq,
      type: "partial",
      pcm,
      startSample: seg.startSample,
      endSample,
      overlapSamples: seg.overlapSamples,
    });
  }

  private finalize(reason: "pause" | "max" | "stop"): void {
    const seg = this.segment;
    if (seg.voiceBlocks < MIN_VOICE_BLOCKS) {
      this.segment = freshSegment(this.totalSamples);
      return;
    }
    const pcm = concatBlocks(seg.blocks);
    const startSample = seg.startSample;
    const endSample = startSample + pcm.length;
    const overlapSamples = seg.overlapSamples;
    const seq = this.nextSeq++;
    const request: FinalRequest = {
      seq,
      type: "final",
      pcm,
      startSample,
      endSample,
      overlapSamples,
    };
    const item: FinalItem = { request, overlapSamples, startSample, endSample };

    if (reason === "max") {
      const tailBlocks = seg.blocks.slice(-OVERLAP_BLOCKS);
      const overlap = blockSamples(tailBlocks);
      const next = freshSegment(endSample - overlap);
      next.blocks = tailBlocks;
      next.contextBlocks = tailBlocks.length;
      next.overlapSamples = overlap;
      this.segment = next;
    } else {
      this.segment = freshSegment(this.totalSamples);
    }

    // Any partial still in flight is now stale; its response will be ignored.
    this.partialSeq = null;
    this.enqueueFinal(item);
  }

  private enqueueFinal(item: FinalItem): void {
    if (this.closed) return;
    if (this.finalInFlight) {
      if (this.finalQueue.length >= MAX_PENDING_FINALS) {
        this.fail("overloaded");
        return;
      }
      this.finalQueue.push(item);
      return;
    }
    this.finalInFlight = item;
    this.sink.send(item.request);
  }

  private dispatchNextFinal(): void {
    if (this.finalInFlight || this.finalQueue.length === 0) return;
    const next = this.finalQueue.shift();
    if (!next) return;
    this.finalInFlight = next;
    this.sink.send(next.request);
  }

  private commitFinal(item: FinalItem, response: StreamResponse): void {
    const trimmed = trimOverlap({
      previousText: this.previousFinalText,
      overlapMs: item.overlapSamples * MS_PER_SAMPLE,
      text: response.text,
      words: response.words,
    });
    if (trimmed.text) {
      this.emittedText = true;
      const combined = [
        ...splitSpeechTokens(this.previousFinalText),
        ...splitSpeechTokens(trimmed.text),
      ];
      this.previousFinalText = combined.slice(-8).join(" ");
      const confidence = Number.isFinite(response.confidence)
        ? Math.min(1, Math.max(0, response.confidence))
        : 0;
      const windowStartMs = item.startSample * MS_PER_SAMPLE;
      let startMs = windowStartMs;
      const tokenCount = splitSpeechTokens(response.text).length;
      if (
        response.words.length === tokenCount &&
        trimmed.droppedTokens < response.words.length
      ) {
        const first = response.words[trimmed.droppedTokens];
        if (first) startMs = windowStartMs + first.startMs;
      }
      this.sink.onFinal(trimmed.text, {
        confidence,
        startMs: Math.round(startMs),
        endMs: Math.round(item.endSample * MS_PER_SAMPLE),
      });
    }
    this.sink.onInterim("");
  }

  private checkDrained(): void {
    if (!this.stopRequested || this.drained) return;
    if (this.finalInFlight || this.finalQueue.length > 0) return;
    this.drained = true;
    // Nothing may mutate the session or report errors after it has drained.
    this.closed = true;
    if (!this.emittedText && !this.failed && !this.cancelled) {
      this.failed = true;
      this.sink.onError("silence");
    }
    this.sink.onDrained();
  }

  private resolveDrained(): void {
    if (this.drained) return;
    this.drained = true;
    this.sink.onDrained();
  }
}
