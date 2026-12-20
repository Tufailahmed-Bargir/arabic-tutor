import { editDistance } from "@/lib/pronunciation";

export type WordStatus = "correct" | "wrong" | "skipped" | "uncertain";

/** How a settled expected word was reached. Plain correct, wrong and skipped omit this field. */
export type WordOutcome =
  "correct" | "substituted" | "skipped" | "uncertain" | "self-corrected";

export type InsertionKind = "added" | "repeated" | "self-corrected";

/**
 * A heard word (or one word of a repeated run) that does not belong to an expected word. `before`
 * is the expected word index it was heard before, so it sits in the gap after `before - 1` and
 * before `before` (0..n). It never rewrites the surrounding word results.
 */
export interface Insertion {
  before: number;
  heard: string;
  kind: InsertionKind;
}

export interface WordResult {
  status: WordStatus;
  /** What was heard in this word's place, or null when it was skipped. */
  heard: string | null;
  /** Optional explicit outcome; plain correct/wrong/skipped results leave it implicit. */
  outcome?: WordOutcome;
  /** True when the word was right after a stumble that was corrected in time. */
  corrected?: boolean;
  /** Recogniser confidence for uncertain results (0-1). */
  confidence?: number;
}

export interface Alignment {
  /** One result for each of the first `matched` expected words. */
  results: WordResult[];
  /** How many expected words the recitation reached. */
  matched: number;
  /** How many heard words were used; the rest trail after the last aligned word. */
  consumed: number;
  /** Heard words inserted between (or after) expected words. */
  insertions: Insertion[];
}

// Similarity helps locate substitutions. Only an exact normalized form earns correct status.
const CLOSE_MATCH = 0.7;

// Scores are maximised. A matched word earns up to +1 and a wrong one costs up to -1. Skipping an
// expected word costs more than a wrong word, so a heard word in its slot reads as a mistake rather
// than a skip. An extra heard word is cheap because repeats and corrections are common.
const SKIP = -1.2;
const EXTRA = -0.5;
// Pairing two heard words with one expected word, or the reverse, pays a small penalty.
const REGROUP = -0.1;

// At most this many consecutive expected words may be skipped in one unconfirmed stretch. This
// keeps a recogniser glitch or a jump to another ayah from silently charging a long run of words as
// skipped. A complete recitation (finish that covers the remaining passage) still accounts for all.
const MAX_SKIP_RUN = 2;

export function wordSimilarity(heard: string, expected: string): number {
  if (!heard || !expected) return 0;
  if (heard === expected) return 1;
  return (
    1 - editDistance(heard, expected) / Math.max(heard.length, expected.length)
  );
}

/** One expected word: its comparison form, or several accepted forms. */
export type ExpectedForm = string | readonly string[];

function primary(form: ExpectedForm): string {
  return typeof form === "string" ? form : (form[0] ?? "");
}

function formSimilarity(heard: string, form: ExpectedForm): number {
  if (typeof form === "string") return wordSimilarity(heard, form);
  return Math.max(0, ...form.map((f) => wordSimilarity(heard, f)));
}

function tokenMatchesForm(token: string, form: ExpectedForm | undefined) {
  if (!token || form === undefined) return false;
  if (typeof form === "string") return token === form;
  return form.includes(token);
}

// The most heard words one expected word may absorb: كهيعص is recited as five letter names.
const MAX_MERGE = 5;

function pairScore(similarity: number): number {
  return similarity >= CLOSE_MATCH ? similarity : -1 + 0.2 * similarity;
}

const Op = {
  Start: 0,
  Extra: 1,
  Skip: 2,
  Pair: 3,
  /** One expected word heard as several words. */
  Merge: 4,
  /** Two expected words heard as one word. */
  Split: 5,
} as const;
type Op = (typeof Op)[keyof typeof Op];

export interface AlignOptions {
  /**
   * The recitation is over and every expected word must be accounted for, so unreached words are
   * skipped. Otherwise the alignment may stop early, leaving later words for more speech.
   */
  complete?: boolean;
  /**
   * Finish-time settlement for a partially recited passage. Allows one skipped word followed by an
   * exact match, or a plausible trailing substitution, to settle even when the ordinary positive
   * evidence threshold is not met. It still never charges unreached tail words as skipped.
   */
  settle?: boolean;
  /**
   * Treat leading heard words as an optional intro (ta'awwudh/basmala) that may be ignored.
   * Default true. The session turns this off after the passage has started so an overlapping or
   * repeated boundary word is accounted for instead of silently dropped.
   */
  intro?: boolean;
}

/**
 * Aligns heard words to expected words in order (both already normalised, see `tokenize` and
 * `matchForm`).
 *
 * Mid-recitation (`complete` false) the alignment only commits a prefix whose last matched word is
 * an exact match. A trailing substitution is left unconsumed for the next segment so it can be
 * confirmed or self-corrected across a window boundary; a skip needs enough following exact words
 * to pay for its cost before it is confirmed. Insertions are reported separately in `insertions`
 * and never rewrite the surrounding word results.
 */
export function alignWords(
  expected: readonly ExpectedForm[],
  heard: readonly string[],
  { complete = false, settle = false, intro = true }: AlignOptions = {},
): Alignment {
  const n = expected.length;
  const m = heard.length;
  const width = n + 1;
  const score = new Float64Array((m + 1) * width).fill(-Infinity);
  const op = new Uint8Array((m + 1) * width);
  // Heard words taken by a Merge.
  const takes = new Uint8Array((m + 1) * width);
  // Consecutive Skip ops in the chosen path to a cell.
  const skipRun = new Uint8Array((m + 1) * width);
  const at = (i: number, j: number) => i * width + j;
  score[at(0, 0)] = 0;

  // A heard block that immediately repeats the block before it is a repeat, not a reason to skip
  // an expected stretch. Guard only Skip transitions; matching expected duplicated phrases still
  // works because they pair normally without skipping.
  const repeatedStart = new Uint8Array(m + 1);
  for (let i = 2; i < m; i++) {
    const limit = Math.min(i, m - i);
    for (let length = 2; length <= limit; length++) {
      let same = true;
      for (let t = 0; t < length; t++) {
        if (heard[i + t] !== heard[i - length + t]) {
          same = false;
          break;
        }
      }
      if (same) {
        repeatedStart[i] = 1;
        break;
      }
    }
  }

  for (let j = 1; j <= n; j++) {
    // Mid-recitation, a leading stretch of skipped expected words is capped like any unconfirmed
    // skip run so a jump into a later passage cannot settle. A complete recitation accounts for all.
    if (complete || j <= MAX_SKIP_RUN) {
      score[at(0, j)] = j * SKIP;
      op[at(0, j)] = Op.Skip;
    }
  }
  if (intro) {
    // Leading heard words are free and ignored as an optional intro.
    for (let i = 1; i <= m; i++) {
      score[at(i, 0)] = 0;
      op[at(i, 0)] = Op.Start;
    }
  } else {
    for (let i = 1; i <= m; i++) {
      score[at(i, 0)] = (score[at(i - 1, 0)] ?? 0) + EXTRA;
      op[at(i, 0)] = Op.Extra;
      takes[at(i, 0)] = 1;
    }
  }

  for (let i = 1; i <= m; i++) {
    const h = heard[i - 1] ?? "";
    for (let j = 1; j <= n; j++) {
      const e = expected[j - 1] ?? "";
      let best =
        (score[at(i - 1, j - 1)] ?? 0) + pairScore(formSimilarity(h, e));
      let bestOp: Op = Op.Pair;
      let bestTake = 1;

      const extra = (score[at(i - 1, j)] ?? 0) + EXTRA;
      // On a tie, put a repeated heard word after the expected word it repeats rather than before.
      if (extra >= best) [best, bestOp] = [extra, Op.Extra];

      const prevRun = skipRun[at(i, j - 1)] ?? 0;
      if (
        (complete || (!repeatedStart[i] && prevRun < MAX_SKIP_RUN)) &&
        (score[at(i, j - 1)] ?? 0) + SKIP > best
      ) {
        best = (score[at(i, j - 1)] ?? 0) + SKIP;
        bestOp = Op.Skip;
      }

      let joinedHeard = h;
      for (let take = 2; take <= Math.min(MAX_MERGE, i); take++) {
        joinedHeard = (heard[i - take] ?? "") + joinedHeard;
        if (
          typeof e === "string" ? joinedHeard !== e : !e.includes(joinedHeard)
        )
          continue;
        const merge =
          (score[at(i - take, j - 1)] ?? 0) + 1 + REGROUP * (take - 1);
        if (merge > best) [best, bestOp, bestTake] = [merge, Op.Merge, take];
      }
      if (j >= 2) {
        const joined = primary(expected[j - 2] ?? "") + primary(e);
        const split =
          (score[at(i - 1, j - 2)] ?? 0) +
          (h === joined ? 2 : -Infinity) +
          REGROUP;
        if (split > best) [best, bestOp, bestTake] = [split, Op.Split, 1];
      }

      score[at(i, j)] = best;
      op[at(i, j)] = bestOp;
      takes[at(i, j)] = bestTake;
      skipRun[at(i, j)] = bestOp === Op.Skip ? prevRun + 1 : 0;
    }
  }

  const lastIsExact = (i: number, j: number): boolean => {
    if (i <= 0 || j <= 0) return false;
    const step = op[at(i, j)];
    if (step === Op.Pair) {
      return formSimilarity(heard[i - 1] ?? "", expected[j - 1] ?? "") === 1;
    }
    return step === Op.Merge || step === Op.Split;
  };

  const settleReady = (i: number, j: number): boolean => {
    if (i <= 0 || j <= 0) return false;
    const step = op[at(i, j)];
    if (step === Op.Pair) {
      return (
        formSimilarity(heard[i - 1] ?? "", expected[j - 1] ?? "") >= CLOSE_MATCH
      );
    }
    return step === Op.Merge || step === Op.Split;
  };

  let endI = 0;
  let endJ = 0;
  let endScore = 0;
  if (complete) {
    // Every expected word must be accounted for; end at the best path that covers all of them.
    endJ = n;
    endScore = score[at(0, n)] ?? 0;
    for (let i = 1; i <= m; i++) {
      const s = score[at(i, n)] ?? 0;
      if (s > endScore + 1e-9) [endScore, endI, endJ] = [s, i, n];
    }
  } else if (settle) {
    // Finish-time settlement: take the best plausible endpoint even if its score is negative,
    // as long as it is better than ignoring the whole segment (score of one skip).
    let found = false;
    let bestScore = -Infinity;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (!settleReady(i, j)) continue;
        const s = score[at(i, j)] ?? 0;
        if (s <= SKIP + 1e-9) continue;
        if (!found || s > bestScore + 1e-9) {
          found = true;
          bestScore = s;
          endI = i;
          endJ = j;
          endScore = s;
        }
      }
    }
    if (!found) {
      endI = 0;
      endJ = 0;
      endScore = 0;
    }
  } else {
    // Mid-recitation: only stop where the last reached expected word was matched exactly.
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (!lastIsExact(i, j)) continue;
        const s = score[at(i, j)] ?? 0;
        if (s > endScore + 1e-9) [endScore, endI, endJ] = [s, i, j];
      }
    }
  }

  const results: WordResult[] = new Array<WordResult>(endJ);
  const resultStart = new Int32Array(endJ).fill(-1);
  interface RawInsertion {
    before: number;
    heard: string;
    heardIndex: number;
  }
  const raw: RawInsertion[] = [];

  let i = endI;
  let j = endJ;
  while (j > 0) {
    const step = op[at(i, j)];
    if (step === Op.Pair) {
      const h = heard[i - 1] ?? "";
      const similarity = formSimilarity(h, expected[j - 1] ?? "");
      results[j - 1] =
        similarity === 1
          ? { status: "correct", heard: h }
          : { status: "wrong", heard: h };
      resultStart[j - 1] = i - 1;
      i -= 1;
      j -= 1;
    } else if (step === Op.Merge) {
      const take = Math.max(1, takes[at(i, j)] ?? 1);
      const words = heard.slice(i - take, i);
      const h = words.join(" ");
      const similarity = formSimilarity(words.join(""), expected[j - 1] ?? "");
      results[j - 1] =
        similarity === 1
          ? { status: "correct", heard: h }
          : { status: "wrong", heard: h };
      resultStart[j - 1] = i - take;
      i -= take;
      j -= 1;
    } else if (step === Op.Split) {
      const h = heard[i - 1] ?? "";
      const joined =
        primary(expected[j - 2] ?? "") + primary(expected[j - 1] ?? "");
      const status = h === joined ? "correct" : "wrong";
      results[j - 1] = { status, heard: h };
      results[j - 2] = { status, heard: h };
      resultStart[j - 2] = i - 1;
      resultStart[j - 1] = i - 1;
      i -= 1;
      j -= 2;
    } else if (step === Op.Skip) {
      results[j - 1] = { status: "skipped", heard: null };
      j -= 1;
    } else if (step === Op.Extra) {
      if (i <= 0) break;
      raw.push({ before: j, heard: heard[i - 1] ?? "", heardIndex: i - 1 });
      i -= 1;
    } else {
      break;
    }
  }

  // Leading heard words that were accounted for as insertions (intro disabled).
  while (j === 0 && i > 0 && op[at(i, 0)] === Op.Extra) {
    raw.push({ before: 0, heard: heard[i - 1] ?? "", heardIndex: i - 1 });
    i -= 1;
  }

  let consumed = endI;
  const last = results[endJ - 1];
  // Once the whole expected slice is matched, any leftover heard words trail after the passage
  // end. Record them instead of dropping them as unconsumed carry.
  if (endJ === n && n > 0 && last?.status === "correct" && endI < m) {
    for (let k = endI; k < m; k++) {
      raw.push({ before: n, heard: heard[k] ?? "", heardIndex: k });
    }
    consumed = m;
  }

  raw.sort((a, b) => a.heardIndex - b.heardIndex);
  const kinds: (InsertionKind | undefined)[] = new Array(raw.length);

  const matchesHeardSeq = (tokens: readonly string[], start: number) => {
    if (start < 0 || start + tokens.length > m) return false;
    return tokens.every((t, k) => t === heard[start + k]);
  };
  const matchesExpectedSeq = (
    tokens: readonly string[],
    start: number,
  ): boolean => {
    if (start < 0 || start + tokens.length > n) return false;
    return tokens.every((t, k) => tokenMatchesForm(t, expected[start + k]));
  };

  // Individual repetitions equal a neighbouring heard or expected word.
  raw.forEach((entry, index) => {
    const { before, heard: token, heardIndex } = entry;
    const repeated =
      (heardIndex > 0 && heard[heardIndex - 1] === token) ||
      (heardIndex + 1 < m && heard[heardIndex + 1] === token) ||
      (before > 0 && tokenMatchesForm(token, expected[before - 1])) ||
      (before < n && tokenMatchesForm(token, expected[before]));
    if (repeated) kinds[index] = "repeated";
  });

  // Blocks (including single words) that repeat the phrase just before or ahead of them.
  for (let start = 0; start < raw.length;) {
    const before = raw[start]?.before ?? 0;
    let end = start + 1;
    while (end < raw.length && raw[end]?.before === before) end++;
    const tokens = raw.slice(start, end).map((e) => e.heard);
    const firstIndex = raw[start]?.heardIndex ?? 0;
    const lastIndex = raw[end - 1]?.heardIndex ?? 0;
    if (
      matchesHeardSeq(tokens, firstIndex - tokens.length) ||
      matchesHeardSeq(tokens, lastIndex + 1) ||
      matchesExpectedSeq(tokens, before - tokens.length) ||
      matchesExpectedSeq(tokens, before)
    ) {
      for (let k = start; k < end; k++) kinds[k] = "repeated";
    }
    start = end;
  }

  // A wrong attempt immediately retracted for the right word: the inserted word resembles the
  // expected word it precedes and the following heard word matched that word exactly.
  raw.forEach((entry, index) => {
    if (kinds[index]) return;
    const { before, heard: token, heardIndex } = entry;
    const result = results[before];
    if (
      result?.status === "correct" &&
      result.outcome !== "self-corrected" &&
      resultStart[before] === heardIndex + 1
    ) {
      const similarity = formSimilarity(token, expected[before] ?? "");
      if (similarity >= CLOSE_MATCH && similarity < 1) {
        kinds[index] = "self-corrected";
        results[before] = {
          ...result,
          outcome: "self-corrected",
          corrected: true,
        };
        return;
      }
    }
    kinds[index] = "added";
  });

  const insertions: Insertion[] = raw.map((entry, index) => ({
    before: entry.before,
    heard: entry.heard,
    kind: kinds[index] ?? "added",
  }));

  return { results, matched: endJ, consumed, insertions };
}
