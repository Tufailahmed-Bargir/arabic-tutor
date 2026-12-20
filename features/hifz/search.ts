import { normalizeQuranic, tokenize } from "./normalize";

export const DEFAULT_SEARCH_LIMIT = 50;
export const DEFAULT_MIN_WORDS = 2;

/**
 * Compact offline search index written by scripts/build-quran-search.ts.
 * `w` is the unique Uthmani display word table; `s` holds all 114 surahs and each ayah's
 * word-index array. Normalized word arrays are derived on load with the shared Hifz normalizer.
 */
export interface QuranSearchIndex {
  v: 1;
  w: string[];
  /** Optional overrides: word index -> normalized Hifz skeleton when it differs from normalizing `w`. */
  o?: Record<string, string>;
  s: {
    i: number;
    a: {
      n: number;
      w: number[];
    }[];
  }[];
}

export interface SearchOptions {
  /** Maximum results returned. Defaults to 50. */
  limit?: number;
  /** Minimum normalized transcript words required. Defaults to 2. */
  minWords?: number;
}

export interface VoiceSearchResult {
  surah: number;
  ayah: number;
  /** 1-based word position in the ayah, inclusive. */
  startWord: number;
  /** 1-based word position in the ayah, inclusive. */
  endWord: number;
  /** Full ayah display text (Uthmani). */
  text: string;
  /** Matched phrase display text. */
  matchText: string;
  /** Normalized phrase that matched. */
  normalized: string;
  /** Higher is better; identical exact matches tie. */
  score: number;
  /** True when another distinct location ties at the same score; ask the user instead of choosing. */
  ambiguous: boolean;
}

interface DerivedAyah {
  surah: number;
  ayah: number;
  words: string[];
  text: string;
  tokens: string[];
  /** 1-based stored word position for each normalized token. */
  tokenWordPos: number[];
}

interface TokenLocation {
  ayahIndex: number;
  tokenIndex: number;
}

interface DerivedIndex {
  ayahs: DerivedAyah[];
  byToken: Map<string, TokenLocation[]>;
}

const derivedCache = new WeakMap<QuranSearchIndex, DerivedIndex>();

function derive(index: QuranSearchIndex): DerivedIndex {
  const cached = derivedCache.get(index);
  if (cached) return cached;

  const normalizedWords = index.w.map(
    (word, wordIndex) => index.o?.[String(wordIndex)] ?? normalizeQuranic(word),
  );
  const ayahs: DerivedAyah[] = [];
  const byToken = new Map<string, TokenLocation[]>();

  for (const surah of index.s) {
    for (const ayah of surah.a) {
      const words = ayah.w.map((wordIndex) => index.w[wordIndex] ?? "");
      const tokens: string[] = [];
      const tokenWordPos: number[] = [];
      words.forEach((_, wordIndex) => {
        const normalized = normalizedWords[ayah.w[wordIndex] ?? -1] ?? "";
        if (!normalized) return;
        for (const token of normalized.split(" ")) {
          if (!token) continue;
          tokens.push(token);
          tokenWordPos.push(wordIndex + 1);
        }
      });
      const ayahIndex = ayahs.length;
      tokens.forEach((token, tokenIndex) => {
        const list = byToken.get(token);
        const location: TokenLocation = { ayahIndex, tokenIndex };
        if (list) list.push(location);
        else byToken.set(token, [location]);
      });
      ayahs.push({
        surah: surah.i,
        ayah: ayah.n,
        words,
        text: words.join(" "),
        tokens,
        tokenWordPos,
      });
    }
  }

  const derived: DerivedIndex = { ayahs, byToken };
  derivedCache.set(index, derived);
  return derived;
}

function normalizeOptions(options: SearchOptions): {
  limit: number;
  minWords: number;
} {
  const minWords =
    options.minWords === undefined
      ? DEFAULT_MIN_WORDS
      : Number.isFinite(options.minWords)
        ? Math.max(1, Math.floor(options.minWords))
        : DEFAULT_MIN_WORDS;
  const limit =
    options.limit === undefined
      ? DEFAULT_SEARCH_LIMIT
      : Number.isFinite(options.limit)
        ? Math.floor(options.limit)
        : 0;
  return { limit, minWords };
}

/**
 * Pure offline phrase search over the full Quran index. Matches a contiguous normalized phrase
 * inside an ayah and returns every location sorted by score. Identical repeated passages tie and
 * are all returned (subject to `limit`), marked `ambiguous`.
 */
export function searchIndex(
  index: QuranSearchIndex,
  transcript: string,
  options: SearchOptions = {},
): VoiceSearchResult[] {
  const tokens = tokenize(transcript);
  const { limit, minWords } = normalizeOptions(options);
  if (tokens.length === 0 || tokens.length < minWords || limit <= 0) return [];

  const derived = derive(index);
  const first = tokens[0];
  if (!first) return [];
  const starts = derived.byToken.get(first);
  if (!starts || starts.length === 0) return [];

  const byLocation = new Map<string, VoiceSearchResult>();
  for (const start of starts) {
    const ayah = derived.ayahs[start.ayahIndex];
    if (!ayah) continue;
    if (start.tokenIndex + tokens.length > ayah.tokens.length) continue;
    let matched = true;
    for (let offset = 1; offset < tokens.length; offset++) {
      if (ayah.tokens[start.tokenIndex + offset] !== tokens[offset]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    const endToken = start.tokenIndex + tokens.length - 1;
    const startWord = ayah.tokenWordPos[start.tokenIndex] ?? 1;
    const endWord = ayah.tokenWordPos[endToken] ?? startWord;
    const coversWholeAyah =
      start.tokenIndex === 0 && tokens.length === ayah.tokens.length;
    const score = tokens.length * 100 + (coversWholeAyah ? 10 : 0);
    const key = `${ayah.surah}:${ayah.ayah}:${startWord}:${endWord}`;
    const result: VoiceSearchResult = {
      surah: ayah.surah,
      ayah: ayah.ayah,
      startWord,
      endWord,
      text: ayah.text,
      matchText: ayah.words.slice(startWord - 1, endWord).join(" "),
      normalized: tokens.join(" "),
      score,
      ambiguous: false,
    };
    const previous = byLocation.get(key);
    if (!previous || result.score > previous.score) {
      byLocation.set(key, result);
    }
  }

  const results = [...byLocation.values()];
  if (results.length === 0) return [];

  results.sort(
    (a, b) =>
      b.score - a.score ||
      a.surah - b.surah ||
      a.ayah - b.ayah ||
      a.startWord - b.startWord,
  );

  const scoreCounts = new Map<number, number>();
  for (const result of results) {
    scoreCounts.set(result.score, (scoreCounts.get(result.score) ?? 0) + 1);
  }
  for (const result of results) {
    result.ambiguous = (scoreCounts.get(result.score) ?? 0) > 1;
  }

  return results.slice(0, limit);
}

let indexPromise: Promise<QuranSearchIndex> | null = null;

/** Lazily fetches and caches the committed search index from /public. */
export function loadQuranSearchIndex(): Promise<QuranSearchIndex> {
  if (!indexPromise) {
    indexPromise = fetch("/quran-search.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Could not load Quran search index (${response.status}).`,
          );
        }
        return (await response.json()) as QuranSearchIndex;
      })
      .catch((error: unknown) => {
        indexPromise = null;
        throw error;
      });
  }
  return indexPromise;
}

/** Clears the cached index promise (for retries or tests). */
export function clearQuranSearchCache(): void {
  indexPromise = null;
}

/**
 * Offline voice-search entry point. Short or empty transcripts return [] without fetching the
 * index. Results are locations only; nothing is persisted or graded here.
 */
export async function searchQuran(
  transcript: string,
  options: SearchOptions = {},
): Promise<VoiceSearchResult[]> {
  const tokens = tokenize(transcript);
  const { limit, minWords } = normalizeOptions(options);
  if (tokens.length === 0 || tokens.length < minWords || limit <= 0) return [];
  const index = await loadQuranSearchIndex();
  return searchIndex(index, transcript, options);
}
