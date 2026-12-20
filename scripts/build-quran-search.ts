/**
 * Builds the compact offline Quran search index from public/quran/*.json:
 *   public/quran-search.json
 *
 * Run with `bun scripts/build-quran-search.ts`. The output is committed, so voice search works
 * offline without calling any API. Display text is exact Uthmani; matching uses the same Hifz
 * normalizer on the imlaei spelling (so unvocalized modern input matches, e.g. العالمين), with a
 * small override table for words whose Uthmani skeleton differs. This keeps the file around 1 MB.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { wordSimilarity } from "../features/hifz/align";
import { normalizeQuranic, tokenize } from "../features/hifz/normalize";
import type { QuranSearchIndex } from "../features/hifz/search";
import type { QuranSurahFile, SurahMeta } from "../features/hifz/types";
import surahList from "../features/hifz/surahs.json";

const ROOT = path.resolve(import.meta.dir, "..");
const QURAN_DIR = path.join(ROOT, "public", "quran");
const OUT_FILE = path.join(ROOT, "public", "quran-search.json");

/**
 * Partitions joined imlaei tokens across Uthmani display words. Needed only for the two ayat whose
 * imlaei word array is shifted/regrouped in the source snapshot.
 */
function alignImlaeiTokens(
  rawWords: readonly string[],
  tokens: readonly string[],
): string[] | null {
  const n = rawWords.length;
  const m = tokens.length;
  const NEG = Number.NEGATIVE_INFINITY;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(NEG),
  );
  const back: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(-1),
  );
  dp[0]![0] = 0;
  const maxTake = Math.min(6, m);
  for (let i = 0; i < n; i++) {
    const target = (rawWords[i] ?? "").replace(/ /g, "");
    for (let j = 0; j < m; j++) {
      const base = dp[i]![j] ?? NEG;
      if (!Number.isFinite(base)) continue;
      let joined = "";
      for (let k = 1; k <= maxTake && j + k <= m; k++) {
        joined += tokens[j + k - 1] ?? "";
        const score = base + wordSimilarity(joined, target) - (k - 1) * 0.02;
        const next = dp[i + 1]![j + k] ?? NEG;
        if (score > next) {
          dp[i + 1]![j + k] = score;
          back[i + 1]![j + k] = k;
        }
      }
    }
  }
  if (!Number.isFinite(dp[n]![m] ?? NEG)) return null;
  const result = new Array<string>(n);
  let i = n;
  let j = m;
  while (i > 0) {
    const take = back[i]![j] ?? -1;
    if (take < 1) return null;
    result[i - 1] = tokens.slice(j - take, j).join(" ");
    j -= take;
    i -= 1;
  }
  return j === 0 ? result : null;
}

/** Desired normalized skeleton per display word for one ayah. */
function ayahNormalizedWords(
  file: QuranSurahFile,
  ayahIndex: number,
): string[] {
  const ayah = file.ayahs[ayahIndex]!;
  const raw = ayah.w.map(([uthmani]) => normalizeQuranic(uthmani));
  const perWord = ayah.w.map(([, imlaei]) => normalizeQuranic(imlaei));
  let lowSimilarity = 0;
  for (let i = 0; i < raw.length; i++) {
    if (wordSimilarity(raw[i] ?? "", perWord[i] ?? "") < 0.5) lowSimilarity++;
  }
  if (lowSimilarity >= 2 && lowSimilarity / raw.length > 0.5) {
    const tokens = tokenize(ayah.w.map(([, imlaei]) => imlaei).join(" "));
    const aligned = alignImlaeiTokens(raw, tokens);
    if (aligned) return aligned;
  }
  return perWord;
}

async function main() {
  const surahs = surahList as SurahMeta[];
  const words: string[] = [];
  const wordIndex = new Map<string, number>();
  const normCounts: Map<string, number>[] = [];
  const surahsOut: QuranSearchIndex["s"] = [];
  let ayahCount = 0;
  let wordCount = 0;
  let normalizedTokens = 0;

  for (const meta of surahs) {
    const raw = await readFile(path.join(QURAN_DIR, `${meta.id}.json`), "utf8");
    const file = JSON.parse(raw) as QuranSurahFile;
    if (file.id !== meta.id) {
      throw new Error(`Surah file ${meta.id} has id ${file.id}`);
    }
    if (file.ayahs.length !== meta.ayahs) {
      throw new Error(
        `Surah ${meta.id}: expected ${meta.ayahs} ayat, got ${file.ayahs.length}`,
      );
    }

    const ayahs: QuranSearchIndex["s"][number]["a"] = [];
    for (let ayahIndex = 0; ayahIndex < file.ayahs.length; ayahIndex++) {
      const ayah = file.ayahs[ayahIndex]!;
      if (ayah.w.length === 0) {
        throw new Error(`Surah ${meta.id}:${ayah.n} has no words`);
      }
      const desired = ayahNormalizedWords(file, ayahIndex);
      const indices: number[] = [];
      for (let wordPos = 0; wordPos < ayah.w.length; wordPos++) {
        const uthmani = ayah.w[wordPos]![0];
        const normalized = desired[wordPos] ?? normalizeQuranic(uthmani);
        const tokens = normalized ? normalized.split(" ") : [];
        if (tokens.length === 0) {
          throw new Error(`Surah ${meta.id}:${ayah.n} has an empty word`);
        }
        normalizedTokens += tokens.length;
        wordCount++;
        let index = wordIndex.get(uthmani);
        if (index === undefined) {
          index = words.length;
          wordIndex.set(uthmani, index);
          words.push(uthmani);
          normCounts.push(new Map());
        }
        const counts = normCounts[index]!;
        counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
        indices.push(index);
      }
      ayahs.push({ n: ayah.n, w: indices });
      ayahCount++;
    }
    surahsOut.push({ i: meta.id, a: ayahs });
  }

  if (surahsOut.length !== 114) {
    throw new Error(`Expected 114 surahs, got ${surahsOut.length}`);
  }
  if (ayahCount !== 6236) {
    throw new Error(`Expected 6236 ayat, got ${ayahCount}`);
  }

  // Majority normalized form per Uthmani word; only store words that differ from the default.
  const overrides: Record<string, string> = {};
  let overrideCount = 0;
  for (let index = 0; index < words.length; index++) {
    const counts = normCounts[index]!;
    let best = normalizeQuranic(words[index]!);
    let bestCount = -1;
    for (const [normalized, count] of counts) {
      if (count > bestCount) {
        best = normalized;
        bestCount = count;
      }
    }
    if (best !== normalizeQuranic(words[index]!)) {
      overrides[String(index)] = best;
      overrideCount++;
    }
  }

  const index: QuranSearchIndex = {
    v: 1,
    w: words,
    o: overrides,
    s: surahsOut,
  };
  const json = JSON.stringify(index);
  await writeFile(OUT_FILE, json);
  console.log(
    `Wrote ${surahsOut.length} surahs, ${ayahCount} ayat, ${wordCount} words ` +
      `(${words.length} unique, ${overrideCount} normalization overrides, ` +
      `${normalizedTokens} normalized tokens) to public/quran-search.json ` +
      `(${(Buffer.byteLength(json) / 1024).toFixed(0)} KB).`,
  );
}

await main();
