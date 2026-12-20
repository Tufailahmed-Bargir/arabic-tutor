import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_MIN_WORDS,
  DEFAULT_SEARCH_LIMIT,
  clearQuranSearchCache,
  loadQuranSearchIndex,
  searchIndex,
  searchQuran,
  type QuranSearchIndex,
  type VoiceSearchResult,
} from "./search";

const rawIndex = readFileSync(
  path.join(import.meta.dir, "../../public/quran-search.json"),
  "utf8",
);
const index = JSON.parse(rawIndex) as QuranSearchIndex;

function findResult(
  results: readonly VoiceSearchResult[],
  surah: number,
  ayah: number,
  startWord?: number,
): VoiceSearchResult | undefined {
  return results.find(
    (result) =>
      result.surah === surah &&
      result.ayah === ayah &&
      (startWord === undefined || result.startWord === startWord),
  );
}

describe("generated quran search index", () => {
  test("covers all surahs and ayat in a compact committed file", () => {
    expect(index.v).toBe(1);
    expect(index.s).toHaveLength(114);
    expect(index.s.map((surah) => surah.i)).toEqual(
      Array.from({ length: 114 }, (_, i) => i + 1),
    );
    const ayahs = index.s.flatMap((surah) => surah.a);
    expect(ayahs).toHaveLength(6236);
    expect(index.s[0]?.a).toHaveLength(7);
    expect(index.w.length).toBeGreaterThan(20_000);
    for (const ayah of ayahs) {
      expect(ayah.n).toBeGreaterThan(0);
      expect(ayah.w.length).toBeGreaterThan(0);
      for (const wordIndex of ayah.w) {
        expect(wordIndex).toBeGreaterThanOrEqual(0);
        expect(wordIndex).toBeLessThan(index.w.length);
      }
    }
    expect(Buffer.byteLength(rawIndex, "utf8")).toBeLessThan(1_200_000);
  });
});

describe("searchIndex", () => {
  test("returns every tied location for a repeated passage and marks it ambiguous", () => {
    const results = searchIndex(index, "فبأي آلاء ربكما تكذبان");
    expect(results).toHaveLength(31);
    expect(new Set(results.map((result) => result.surah))).toEqual(
      new Set([55]),
    );
    expect(new Set(results.map((result) => result.ayah)).size).toBe(31);
    expect(
      results.every(
        (result) =>
          result.score === 410 &&
          result.ambiguous &&
          result.startWord === 1 &&
          result.endWord === 4 &&
          result.normalized === "فباي الا ربكما تكذبان",
      ),
    ).toBe(true);
    expect(results[0]).toMatchObject({ surah: 55, ayah: 13 });
    expect(results.at(-1)).toMatchObject({ surah: 55, ayah: 77 });

    const unvocalized = searchIndex(index, "فبأي الاء ربكما تكذبان");
    expect(
      unvocalized.map((result) => `${result.surah}:${result.ayah}`),
    ).toEqual(results.map((result) => `${result.surah}:${result.ayah}`));
  });

  test("matches distinctive phrases at exact word offsets regardless of diacritics", () => {
    const ikhlas = searchIndex(index, "قل هو الله احد");
    expect(ikhlas).toHaveLength(1);
    expect(ikhlas[0]).toMatchObject({
      surah: 112,
      ayah: 1,
      startWord: 1,
      endWord: 4,
      score: 410,
      ambiguous: false,
      normalized: "قل هو الله احد",
    });
    expect(ikhlas[0]?.text).toBe(ikhlas[0]?.matchText);
    expect(ikhlas[0]?.text).toContain("أَحَدٌ");

    const vocalized = searchIndex(index, "قُلْ هُوَ ٱللَّهُ أَحَدٌ");
    expect(vocalized).toEqual(ikhlas);

    const midAyah = searchIndex(index, "هو الله احد");
    expect(midAyah).toHaveLength(1);
    expect(midAyah[0]).toMatchObject({
      surah: 112,
      ayah: 1,
      startWord: 2,
      endWord: 4,
      score: 300,
      ambiguous: false,
    });

    const secondAyah = searchIndex(index, "الله الصمد");
    expect(secondAyah).toHaveLength(1);
    expect(secondAyah[0]).toMatchObject({
      surah: 112,
      ayah: 2,
      startWord: 1,
      endWord: 2,
      score: 210,
      ambiguous: false,
    });

    const thirdAyah = searchIndex(index, "لم يلد ولم يولد");
    expect(thirdAyah).toHaveLength(1);
    expect(thirdAyah[0]).toMatchObject({
      surah: 112,
      ayah: 3,
      startWord: 1,
      endWord: 4,
      score: 410,
      ambiguous: false,
    });

    const fatiha = searchIndex(index, "مالك يوم الدين");
    expect(fatiha).toHaveLength(1);
    expect(fatiha[0]).toMatchObject({
      surah: 1,
      ayah: 4,
      startWord: 1,
      endWord: 3,
      score: 310,
      ambiguous: false,
    });

    const sirat = searchIndex(index, "صراط الذين انعمت عليهم");
    expect(sirat).toHaveLength(1);
    expect(sirat[0]).toMatchObject({
      surah: 1,
      ayah: 7,
      startWord: 1,
      endWord: 4,
      score: 400,
      ambiguous: false,
    });
  });

  test("scores whole-ayah matches above partial matches and keeps distinct scores unambiguous", () => {
    const basmala = searchIndex(index, "بسم الله الرحمن الرحيم");
    expect(basmala).toHaveLength(2);
    expect(basmala[0]).toMatchObject({
      surah: 1,
      ayah: 1,
      startWord: 1,
      endWord: 4,
      score: 410,
      ambiguous: false,
    });
    expect(basmala[1]).toMatchObject({
      surah: 27,
      ayah: 30,
      startWord: 5,
      endWord: 8,
      score: 400,
      ambiguous: false,
    });
    expect(basmala[1]?.text).toContain(basmala[1]!.matchText);

    const rahman = searchIndex(index, "الرحمن الرحيم");
    expect(rahman).toHaveLength(6);
    expect(rahman[0]).toMatchObject({
      surah: 1,
      ayah: 3,
      startWord: 1,
      endWord: 2,
      score: 210,
      ambiguous: false,
    });
    expect(findResult(rahman, 1, 1, 3)).toMatchObject({
      score: 200,
      ambiguous: true,
    });
    expect(findResult(rahman, 27, 30, 7)).toMatchObject({
      score: 200,
      ambiguous: true,
    });
  });

  test("returns every tied location for a common two-word phrase", () => {
    const results = searchIndex(index, "رب العالمين", { limit: 100 });
    expect(results).toHaveLength(34);
    expect(results.every((result) => result.score === 200)).toBe(true);
    expect(results.every((result) => result.ambiguous)).toBe(true);
    expect(results[0]).toMatchObject({
      surah: 1,
      ayah: 2,
      startWord: 3,
      endWord: 4,
    });
    expect(results.at(-1)).toMatchObject({
      surah: 81,
      ayah: 29,
      startWord: 7,
      endWord: 8,
    });
  });

  test("rejects short, noisy, missing and non-Quranic input", () => {
    for (const transcript of [
      "",
      "   ",
      "قل",
      "hello world",
      "كلام ليس من القران",
      "...",
      "12345",
    ]) {
      expect(searchIndex(index, transcript)).toEqual([]);
    }
    expect(DEFAULT_MIN_WORDS).toBe(2);
    expect(DEFAULT_SEARCH_LIMIT).toBe(50);
    expect(searchIndex(index, "القيوم")).toEqual([]);
    expect(searchIndex(index, "القيوم", { minWords: Number.NaN })).toEqual([]);
  });

  test("single-word queries work when minWords is lowered", () => {
    const qayyum = searchIndex(index, "القيوم", { minWords: 1 });
    expect(qayyum).toHaveLength(3);
    expect(qayyum.map((result) => `${result.surah}:${result.ayah}`)).toEqual([
      "2:255",
      "3:2",
      "20:111",
    ]);
    expect(
      qayyum.every(
        (result) =>
          result.score === 100 &&
          result.ambiguous &&
          result.startWord === result.endWord,
      ),
    ).toBe(true);

    const alameen = searchIndex(index, "العالمين", {
      minWords: 1,
      limit: 100,
    });
    expect(alameen).toHaveLength(61);
    expect(alameen[0]).toMatchObject({
      surah: 1,
      ayah: 2,
      startWord: 4,
      endWord: 4,
    });
    expect(alameen.every((result) => result.ambiguous)).toBe(true);
  });

  test("applies the limit after marking tied results ambiguous", () => {
    expect(DEFAULT_SEARCH_LIMIT).toBe(50);
    const limited = searchIndex(index, "فبأي آلاء ربكما تكذبان", { limit: 5 });
    expect(limited).toHaveLength(5);
    expect(limited.every((result) => result.ambiguous)).toBe(true);

    expect(searchIndex(index, "فبأي آلاء ربكما تكذبان", { limit: 0 })).toEqual(
      [],
    );
    expect(searchIndex(index, "فبأي آلاء ربكما تكذبان", { limit: -3 })).toEqual(
      [],
    );
    expect(
      searchIndex(index, "فبأي آلاء ربكما تكذبان", { limit: Number.NaN }),
    ).toEqual([]);
    expect(
      searchIndex(index, "فبأي آلاء ربكما تكذبان", {
        limit: Number.POSITIVE_INFINITY,
      }),
    ).toEqual([]);
  });
});

const originalFetch = globalThis.fetch;

function mockFetch(
  handler: (input: string | URL | Request) => Promise<Response>,
): void {
  globalThis.fetch = ((input: string | URL | Request) =>
    handler(input)) as unknown as typeof fetch;
}

describe("searchQuran offline loading", () => {
  beforeEach(() => clearQuranSearchCache());
  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearQuranSearchCache();
  });

  test("short or empty input returns [] without fetching the index", async () => {
    let calls = 0;
    mockFetch(async () => {
      calls++;
      return new Response(JSON.stringify(index), { status: 200 });
    });

    expect(await searchQuran("")).toEqual([]);
    expect(await searchQuran("   ")).toEqual([]);
    expect(await searchQuran("قل")).toEqual([]);
    expect(await searchQuran("hello world")).toEqual([]);
    expect(await searchQuran("قل هو الله احد", { limit: 0 })).toEqual([]);
    expect(calls).toBe(0);
  });

  test("lazily fetches the committed index once and caches it", async () => {
    let calls = 0;
    mockFetch(async (input) => {
      calls++;
      expect(String(input)).toBe("/quran-search.json");
      return new Response(JSON.stringify(index), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const first = await searchQuran("قل هو الله احد");
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      surah: 112,
      ayah: 1,
      startWord: 1,
      endWord: 4,
    });
    expect(calls).toBe(1);

    const second = await searchQuran("بسم الله الرحمن الرحيم");
    expect(second).toHaveLength(2);
    expect(calls).toBe(1);

    const loaded = await loadQuranSearchIndex();
    expect(loaded.v).toBe(1);
    expect(loaded.s).toHaveLength(114);
    expect(calls).toBe(1);
  });

  test("allows single-word search with minWords: 1 after skipping default short input", async () => {
    let calls = 0;
    mockFetch(async () => {
      calls++;
      return new Response(JSON.stringify(index), { status: 200 });
    });

    expect(await searchQuran("القيوم")).toEqual([]);
    expect(calls).toBe(0);

    const results = await searchQuran("القيوم", { minWords: 1 });
    expect(results).toHaveLength(3);
    expect(calls).toBe(1);
  });

  test("resets the cached promise after a failed fetch so retries work", async () => {
    let calls = 0;
    mockFetch(async () => {
      calls++;
      if (calls === 1) {
        return new Response("unavailable", { status: 500 });
      }
      return new Response(JSON.stringify(index), { status: 200 });
    });

    await expect(searchQuran("قل هو الله احد")).rejects.toThrow(
      "Could not load Quran search index (500).",
    );
    expect(calls).toBe(1);

    const results = await searchQuran("قل هو الله احد");
    expect(results).toHaveLength(1);
    expect(calls).toBe(2);
  });
});
