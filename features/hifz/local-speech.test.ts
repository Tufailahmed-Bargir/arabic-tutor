import { test, expect } from "bun:test";
import { phraseBuffer } from "./local-speech";

const quiet = new Int16Array(1600);
const voice = new Int16Array(1600).fill(900);
test("silence and a short click do not send recordings", () => {
  const buffer = phraseBuffer();
  for (let i = 0; i < 300; i++) expect(buffer.add(quiet)).toBeNull();
  buffer.add(voice);
  expect(buffer.flush()).toBeNull();
});
test("a pause submits a phrase exactly once and Finish flushes the rest", () => {
  const b = phraseBuffer();
  for (let i = 0; i < 10; i++) b.add(voice);
  for (let i = 0; i < 6; i++) expect(b.add(quiet)).toBeNull();
  expect(b.add(quiet)).toHaveLength(17 * 1600);
  expect(b.flush()).toBeNull();
  for (let i = 0; i < 5; i++) b.add(voice);
  expect(b.flush()).toHaveLength(5 * 1600);
});
test("uninterrupted recitation splits at the maximum length", () => {
  const b = phraseBuffer();
  for (let i = 0; i < 219; i++) expect(b.add(voice)).toBeNull();
  expect(b.add(voice)).toHaveLength(220 * 1600);
});
