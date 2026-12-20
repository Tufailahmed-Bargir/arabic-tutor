import { test, expect } from "bun:test";

import type { SpeechErrorCode } from "./speech-errors";
import {
  MIN_VOICE_BLOCKS,
  OVERLAP_BLOCKS,
  PAUSE_BLOCKS,
  StreamCore,
  trimOverlap,
  type FinalMetadata,
  type StreamRequest,
} from "./stream-windows";

const BLOCK = 1600;
const quiet = new Int16Array(BLOCK);
const voice = new Int16Array(BLOCK).fill(900);

function harness() {
  const sent: StreamRequest[] = [];
  const interim: string[] = [];
  const finals: { text: string; metadata: FinalMetadata }[] = [];
  const errors: SpeechErrorCode[] = [];
  let drained = 0;
  const core = new StreamCore({
    send: (request) => sent.push(request),
    onInterim: (text) => interim.push(text),
    onFinal: (text, metadata) => finals.push({ text, metadata }),
    onError: (code) => errors.push(code),
    onDrained: () => {
      drained++;
    },
  });
  return {
    core,
    sent,
    interim,
    finals,
    errors,
    get drained() {
      return drained;
    },
  };
}

function respond(
  core: StreamCore,
  request: StreamRequest,
  text: string,
  confidence = 0.9,
) {
  core.receive({
    seq: request.seq,
    type: request.type,
    text,
    confidence,
    words: [],
  });
}

test("opening audio stays buffered while a partial waits on model warmup", () => {
  const h = harness();
  const opening = new Int16Array(BLOCK).fill(1234);
  h.core.addChunk(opening);
  for (let i = 1; i < 12; i++) h.core.addChunk(voice);

  expect(h.sent).toHaveLength(1);
  const partial = h.sent[0];
  expect(partial.type).toBe("partial");
  expect(partial.startSample).toBe(0);
  expect(partial.endSample).toBe(8 * BLOCK);
  expect(partial.pcm[0]).toBe(1234);

  // No response arrives from the cold worker yet; the rest stays buffered.
  h.core.stop();
  const finals = h.sent.filter((r) => r.type === "final");
  expect(finals).toHaveLength(1);
  expect(finals[0].startSample).toBe(0);
  expect(finals[0].endSample).toBe(12 * BLOCK);
  expect(finals[0].pcm).toHaveLength(12 * BLOCK);
  expect(finals[0].pcm[0]).toBe(1234);

  respond(h.core, finals[0], "بسم الله الرحمن الرحيم");
  respond(h.core, partial, "بسم الله");
  expect(h.finals.map((f) => f.text)).toEqual(["بسم الله الرحمن الرحيم"]);
  // The partial response was stale once the final was queued.
  expect(h.interim).toEqual([""]);
  expect(h.drained).toBe(1);
});

test("continuous speech emits partials every ~0.8s and coalesces a slow worker", () => {
  const h = harness();
  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  expect(h.sent).toHaveLength(1);
  expect(h.sent[0].type).toBe("partial");
  expect(h.sent[0].startSample).toBe(0);
  expect(h.sent[0].endSample).toBe(8 * BLOCK);

  // A second interval passes while the first partial is still in flight.
  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  expect(h.sent).toHaveLength(1);

  respond(h.core, h.sent[0], "بسم الله");
  expect(h.interim).toEqual(["بسم الله"]);
  expect(h.sent).toHaveLength(2);
  expect(h.sent[1].type).toBe("partial");
  expect(h.sent[1].endSample).toBe(16 * BLOCK);

  respond(h.core, h.sent[1], "بسم الله الرحمن الرحيم");
  expect(h.interim).toEqual(["بسم الله", "بسم الله الرحمن الرحيم"]);
  expect(h.finals).toHaveLength(0);
});

test("a pause flushes pending audio once and short clicks are dropped", () => {
  const h = harness();
  for (let i = 0; i < 10; i++) h.core.addChunk(voice);
  // The 8th voiced block starts a partial; it is stale once the pause finalizes.
  expect(h.sent).toHaveLength(1);
  for (let i = 0; i < PAUSE_BLOCKS - 1; i++) {
    h.core.addChunk(quiet);
    expect(h.sent.filter((r) => r.type === "final")).toHaveLength(0);
  }
  h.core.addChunk(quiet);
  const finals = h.sent.filter((r) => r.type === "final");
  expect(finals).toHaveLength(1);
  expect(finals[0].pcm).toHaveLength((10 + PAUSE_BLOCKS) * BLOCK);
  expect(finals[0].startSample).toBe(0);

  // More silence or a short click must not create another final.
  for (let i = 0; i < 20; i++) h.core.addChunk(quiet);
  h.core.addChunk(voice);
  for (let i = 0; i < PAUSE_BLOCKS; i++) h.core.addChunk(quiet);
  expect(h.sent.filter((r) => r.type === "final")).toHaveLength(1);

  respond(h.core, finals[0], "قل هو الله أحد");
  expect(h.sent).toHaveLength(2); // only the partial and the single final
  expect(h.finals.map((f) => f.text)).toEqual(["قل هو الله أحد"]);
  h.core.stop();
  expect(h.errors).toEqual([]);
  expect(h.drained).toBe(1);
});

test("max window length splits continuous speech and stop flushes the last phrase", () => {
  const h = harness();
  let handled = 0;
  for (let i = 0; i < 56; i++) {
    h.core.addChunk(voice);
    // Keep partials flowing so only the max-window boundary creates finals.
    while (handled < h.sent.length) {
      const request = h.sent[handled++];
      if (request.type === "partial") respond(h.core, request, "تلاوة");
    }
  }
  let finals = h.sent.filter((r) => r.type === "final");
  expect(finals).toHaveLength(1);
  expect(finals[0].pcm).toHaveLength(56 * BLOCK);
  respond(h.core, finals[0], "قل هو الله أحد");

  // The next window starts with the trailing 400 ms overlap.
  for (let i = 0; i < 4; i++) h.core.addChunk(voice);
  h.core.stop();
  finals = h.sent.filter((r) => r.type === "final");
  expect(finals).toHaveLength(2);
  expect(finals[1].overlapSamples).toBe(OVERLAP_BLOCKS * BLOCK);
  expect(finals[1].pcm).toHaveLength(8 * BLOCK);
  respond(h.core, finals[1], "الله الصمد");
  expect(h.finals.map((f) => f.text)).toEqual(["قل هو الله أحد", "الله الصمد"]);
  expect(h.drained).toBe(1);
});

test("finish flushes remaining audio once and waits for the final to deliver", () => {
  const h = harness();
  for (let i = 0; i < 5; i++) h.core.addChunk(voice);
  expect(h.sent).toHaveLength(0);
  h.core.stop();
  h.core.stop();
  const finals = h.sent.filter((r) => r.type === "final");
  expect(finals).toHaveLength(1);
  expect(finals[0].pcm).toHaveLength(5 * BLOCK);
  expect(h.drained).toBe(0);

  respond(h.core, finals[0], "قل هو الله أحد", 0.82);
  expect(h.finals).toHaveLength(1);
  expect(h.finals[0].text).toBe("قل هو الله أحد");
  expect(h.finals[0].metadata.confidence).toBe(0.82);
  expect(h.finals[0].metadata.startMs).toBe(0);
  expect(h.finals[0].metadata.endMs).toBe(500);
  expect(h.drained).toBe(1);
  expect(h.interim.at(-1)).toBe("");
  h.core.stop();
  expect(h.sent).toHaveLength(1);
});

test("stale, duplicate and out-of-order responses are ignored", () => {
  const h = harness();
  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  const partial = h.sent[0];
  expect(partial.type).toBe("partial");

  // Wrong sequence id is ignored.
  h.core.receive({
    seq: 99,
    type: "partial",
    text: "stale",
    confidence: 0.5,
    words: [],
  });
  expect(h.interim).toEqual([]);

  respond(h.core, partial, "بسم الله");
  expect(h.interim).toEqual(["بسم الله"]);
  // Duplicate of an already delivered partial is ignored.
  respond(h.core, partial, "بسم الله");
  expect(h.interim).toEqual(["بسم الله"]);

  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  const secondPartial = h.sent[1];
  expect(secondPartial.type).toBe("partial");

  for (let i = 0; i < PAUSE_BLOCKS; i++) h.core.addChunk(quiet);
  const final = h.sent.find((r) => r.type === "final");
  expect(final).toBeDefined();
  if (!final) return;

  // The in-flight partial became stale when the final was created.
  respond(h.core, secondPartial, "late partial");
  expect(h.interim).toEqual(["بسم الله"]);

  // Out-of-order final (wrong seq) and then the real one.
  h.core.receive({
    seq: final.seq + 10,
    type: "final",
    text: "out of order",
    confidence: 0.9,
    words: [],
  });
  expect(h.finals).toHaveLength(0);
  respond(h.core, final, "قل هو الله أحد");
  expect(h.finals.map((f) => f.text)).toEqual(["قل هو الله أحد"]);
  // Duplicate final is ignored.
  respond(h.core, final, "قل هو الله أحد");
  expect(h.finals).toHaveLength(1);
  expect(h.interim).toEqual(["بسم الله", ""]);
});

test("overlap windows dedupe boundary words by text and timestamps", () => {
  const trimByTimestamp = trimOverlap({
    previousText: "بسم الله الرحمن الرحيم",
    overlapMs: 400,
    text: "الرحمن الرحيم الحمد لله رب",
    words: [
      { word: "الرحمن", startMs: 0, endMs: 300, confidence: 0.9 },
      { word: "الرحيم", startMs: 250, endMs: 600, confidence: 0.9 },
      { word: "الحمد", startMs: 650, endMs: 1000, confidence: 0.9 },
      { word: "لله", startMs: 1050, endMs: 1400, confidence: 0.9 },
      { word: "رب", startMs: 1450, endMs: 1800, confidence: 0.9 },
    ],
  });
  expect(trimByTimestamp.text).toBe("الحمد لله رب");
  expect(trimByTimestamp.droppedTokens).toBe(2);

  const trimByText = trimOverlap({
    previousText: "بسم الله الرحمن الرحيم",
    overlapMs: 400,
    text: "الرحيم الحمد لله",
  });
  expect(trimByText.text).toBe("الحمد لله");

  // Without a previous transcript nothing is dropped.
  expect(
    trimOverlap({
      previousText: "",
      overlapMs: 400,
      text: "الرحمن الرحيم",
      words: [{ word: "الرحمن", startMs: 0, endMs: 200, confidence: 0.9 }],
    }).text,
  ).toBe("الرحمن الرحيم");

  const h = harness();
  for (let i = 0; i < 56; i++) h.core.addChunk(voice);
  const first = h.sent.find((r) => r.type === "final");
  expect(first).toBeDefined();
  if (!first) return;
  h.core.receive({
    seq: first.seq,
    type: "final",
    text: "بسم الله الرحمن الرحيم",
    confidence: 0.9,
    words: [],
  });

  for (let i = 0; i < 56 - OVERLAP_BLOCKS; i++) h.core.addChunk(voice);
  const second = h.sent.filter((r) => r.type === "final")[1];
  expect(second).toBeDefined();
  if (!second) return;
  expect(second.overlapSamples).toBe(OVERLAP_BLOCKS * BLOCK);
  h.core.receive({
    seq: second.seq,
    type: "final",
    text: "الرحيم الحمد لله رب",
    confidence: 0.85,
    words: [
      { word: "الرحيم", startMs: 100, endMs: 350, confidence: 0.9 },
      { word: "الحمد", startMs: 500, endMs: 850, confidence: 0.9 },
      { word: "لله", startMs: 900, endMs: 1200, confidence: 0.9 },
      { word: "رب", startMs: 1250, endMs: 1600, confidence: 0.9 },
    ],
  });
  expect(h.finals.map((f) => f.text)).toEqual([
    "بسم الله الرحمن الرحيم",
    "الحمد لله رب",
  ]);
});

test("a stale partial failing after stop drains cannot report a second error", () => {
  const h = harness();
  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  const partial = h.sent[0];
  expect(partial.type).toBe("partial");

  h.core.stop();
  const final = h.sent.find((r) => r.type === "final");
  expect(final).toBeDefined();
  if (!final) return;
  respond(h.core, final, "قل هو الله أحد", 0.8);
  expect(h.finals).toHaveLength(1);
  expect(h.drained).toBe(1);

  h.core.fail("network");
  respond(h.core, partial, "late partial");
  expect(h.interim).not.toContain("late partial");
  expect(h.errors).toEqual([]);
  expect(h.drained).toBe(1);
});

test("silence and short clicks send nothing and finish reports silence", () => {
  const h = harness();
  for (let i = 0; i < 300; i++) h.core.addChunk(quiet);
  expect(h.sent).toHaveLength(0);

  // A single voiced block followed by enough silence is discarded.
  h.core.addChunk(voice);
  for (let i = 0; i < PAUSE_BLOCKS; i++) h.core.addChunk(quiet);
  expect(h.sent).toHaveLength(0);

  h.core.stop();
  expect(h.sent).toHaveLength(0);
  expect(h.errors).toEqual(["silence"]);
  expect(h.drained).toBe(1);

  // Audio arriving after stop is ignored.
  const before = h.sent.length;
  for (let i = 0; i < 10; i++) h.core.addChunk(voice);
  expect(h.sent).toHaveLength(before);
  expect(MIN_VOICE_BLOCKS).toBe(3);
});

test("bounded final backlog reports overloaded instead of growing", () => {
  const h = harness();
  const pushWindow = (blocks: number) => {
    for (let i = 0; i < blocks; i++) h.core.addChunk(voice);
  };

  pushWindow(56);
  expect(h.sent.filter((r) => r.type === "final")).toHaveLength(1);
  expect(h.sent.filter((r) => r.type === "partial")).toHaveLength(1);
  const sentCount = h.sent.length;

  pushWindow(52); // final #2 is queued behind the in-flight final
  pushWindow(52); // final #3 fills the bounded queue
  expect(h.sent).toHaveLength(sentCount);
  expect(h.errors).toEqual([]);

  pushWindow(52); // would need a fourth outstanding window
  expect(h.errors).toEqual(["overloaded"]);
  expect(h.sent).toHaveLength(sentCount);

  // A response arriving after overload is ignored.
  const first = h.sent.find((r) => r.type === "final");
  if (first) respond(h.core, first, "late");
  expect(h.finals).toHaveLength(0);
});

test("cancel ignores pending work and stop after cancel resolves", () => {
  const h = harness();
  for (let i = 0; i < 8; i++) h.core.addChunk(voice);
  const partial = h.sent[0];
  h.core.cancel();
  expect(h.drained).toBe(1);
  respond(h.core, partial, "بسم الله");
  expect(h.interim).toEqual([]);
  h.core.stop();
  expect(h.sent).toHaveLength(1);
  expect(h.errors).toEqual([]);
  expect(h.drained).toBe(1);
});
