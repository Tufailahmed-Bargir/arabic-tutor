import {
  alignWords,
  type ExpectedForm,
  type Insertion,
  type InsertionKind,
  type WordResult,
} from "./align";
import { MUQATTAAT_IDS, spelledLetters } from "./muqattaat";
import { matchForm, tokenize } from "./normalize";
import type { QuranWord } from "./types";

export type {
  ExpectedForm,
  Insertion,
  InsertionKind,
  WordOutcome,
  WordResult,
  WordStatus,
} from "./align";

export interface HifzSession {
  /** Settled result per expected word; undefined means not reached yet. */
  results: (WordResult | undefined)[];
  /** Index of the first word that has not been settled. */
  cursor: number;
  /** Heard words not yet tied to an expected word, kept for the next segment. */
  carry: string[];
  /**
   * Inserted heard words in absolute expected-word gaps: `before` is an index 0..wordCount. They
   * never rewrite the surrounding word results.
   */
  insertions: Insertion[];
}

// How far past the cursor a segment may reach, beyond twice its own length.
const LOOKAHEAD = 12;
// Unaligned words older than this are dropped, so a long stretch of noise can't stall the cursor.
const MAX_CARRY = 30;
// Longest already-recited suffix checked for a repeated prefix/refrain.
const MAX_REPEAT_TOKENS = 20;

/**
 * Audio at or below this recogniser confidence is settled as `uncertain` instead of being counted
 * correct or charged as a mistake. The learner is invited to repeat instead of being told the ayah
 * is memorised.
 */
export const CONFIDENCE_THRESHOLD = 0.5;

export function createSession(wordCount: number): HifzSession {
  return {
    results: new Array(wordCount).fill(undefined),
    cursor: 0,
    carry: [],
    insertions: [],
  };
}

/** Comparison forms per word; disconnected letters also accept their recited letter names. */
export function expectedForms(words: readonly QuranWord[]): ExpectedForm[] {
  return words.map((w) =>
    MUQATTAAT_IDS.has(w.id)
      ? [matchForm(w.imlaei), spelledLetters(w.imlaei)]
      : matchForm(w.imlaei),
  );
}

export function isFinished(session: HifzSession): boolean {
  return session.cursor >= session.results.length;
}

function window(
  forms: readonly ExpectedForm[],
  cursor: number,
  heardCount: number,
) {
  return forms.slice(cursor, cursor + heardCount * 2 + LOOKAHEAD);
}

export interface Applied {
  session: HifzSession;
  /** Words newly settled wrong/skipped plus newly confirmed added insertions (one alert each). */
  newMistakes: number;
  /** Newly settled words marked uncertain because the audio confidence was low. */
  newUncertain: number;
}

function tokenMatchesForm(
  token: string,
  form: ExpectedForm | undefined,
): boolean {
  if (!token || form === undefined) return false;
  if (typeof form === "string") return token === form;
  return form.includes(token);
}

/**
 * Length of the longest leading heard run that repeats the expected suffix just before `cursor`,
 * but does not simply continue the upcoming expected words. Used to treat a repeated refrain,
 * restarted phrase or overlapping window boundary word as a harmless repetition rather than a jump
 * or an added mistake.
 */
function leadingRepeatLength(
  heard: readonly string[],
  cursor: number,
  forms: readonly ExpectedForm[],
): number {
  if (cursor <= 0 || heard.length === 0) return 0;
  const max = Math.min(cursor, heard.length, MAX_REPEAT_TOKENS);
  for (let length = max; length >= 1; length--) {
    let matchesSuffix = true;
    for (let t = 0; t < length; t++) {
      if (!tokenMatchesForm(heard[t] ?? "", forms[cursor - length + t])) {
        matchesSuffix = false;
        break;
      }
    }
    if (!matchesSuffix) continue;

    let matchesUpcoming = cursor + length <= forms.length;
    if (matchesUpcoming) {
      for (let t = 0; t < length; t++) {
        if (!tokenMatchesForm(heard[t] ?? "", forms[cursor + t])) {
          matchesUpcoming = false;
          break;
        }
      }
    }
    if (matchesUpcoming) continue;
    return length;
  }
  return 0;
}

function stripRepeatedPrefix(
  heard: readonly string[],
  cursor: number,
  forms: readonly ExpectedForm[],
): { remaining: string[]; insertions: Insertion[] } {
  const insertions: Insertion[] = [];
  let remaining = heard.slice();
  while (remaining.length > 0 && cursor > 0) {
    const length = leadingRepeatLength(remaining, cursor, forms);
    if (length === 0) break;
    for (let t = 0; t < length; t++) {
      const token = remaining[t];
      if (token !== undefined) {
        insertions.push({ before: cursor, heard: token, kind: "repeated" });
      }
    }
    remaining = remaining.slice(length);
  }
  return { remaining, insertions };
}

/** Upgrades boundary insertions that repeat already-settled expected words (single or phrase). */
function upgradeRepeatedInsertions(
  insertions: readonly Insertion[],
  forms: readonly ExpectedForm[],
): Insertion[] {
  const next = insertions.map((ins) => ({ ...ins }));
  for (const ins of next) {
    if (ins.kind !== "added") continue;
    const { before, heard } = ins;
    if (
      (before > 0 && tokenMatchesForm(heard, forms[before - 1])) ||
      (before < forms.length && tokenMatchesForm(heard, forms[before]))
    ) {
      ins.kind = "repeated";
    }
  }
  for (let start = 0; start < next.length;) {
    const before = next[start]?.before ?? 0;
    let end = start + 1;
    while (end < next.length && next[end]?.before === before) end++;
    const tokens = next.slice(start, end).map((ins) => ins.heard);
    const matchesAt = (startIndex: number) => {
      if (startIndex < 0 || startIndex + tokens.length > forms.length) {
        return false;
      }
      return tokens.every((token, k) =>
        tokenMatchesForm(token, forms[startIndex + k]),
      );
    };
    if (matchesAt(before - tokens.length) || matchesAt(before)) {
      for (let k = start; k < end; k++) {
        const ins = next[k];
        if (ins?.kind === "added") ins.kind = "repeated";
      }
    }
    start = end;
  }
  return next;
}

/**
 * Classifies heard words left after the last settled word (or after the passage end). `previousHeard`
 * is what the last settled result heard, so a repeated wrong attempt is not mislabelled as added.
 */
function classifyTrailing(
  tokens: readonly string[],
  before: number,
  forms: readonly ExpectedForm[],
  previousHeard: string | null = null,
): Insertion[] {
  const previous = previousHeard ? previousHeard.split(" ").at(-1) : null;
  const insertions: Insertion[] = tokens.map((heard) => ({
    before,
    heard,
    kind: "added",
  }));
  insertions.forEach((ins, index) => {
    if (
      (before > 0 && tokenMatchesForm(ins.heard, forms[before - 1])) ||
      (before < forms.length && tokenMatchesForm(ins.heard, forms[before])) ||
      (previous !== null && ins.heard === previous) ||
      (index > 0 && tokens[index - 1] === ins.heard) ||
      (index + 1 < tokens.length && tokens[index + 1] === ins.heard)
    ) {
      ins.kind = "repeated";
    }
  });
  const matchesAt = (startIndex: number) => {
    if (startIndex < 0 || startIndex + tokens.length > forms.length) {
      return false;
    }
    return tokens.every((token, k) =>
      tokenMatchesForm(token, forms[startIndex + k]),
    );
  };
  if (matchesAt(before - tokens.length) || matchesAt(before)) {
    for (const ins of insertions) ins.kind = "repeated";
  }
  return insertions;
}

interface CommitOptions {
  complete?: boolean;
  settle?: boolean;
  confidence?: number;
}

function commit(
  session: HifzSession,
  heardInput: readonly string[],
  forms: readonly ExpectedForm[],
  { complete = false, settle = false, confidence }: CommitOptions = {},
): Applied {
  const lowConfidence =
    confidence !== undefined && confidence < CONFIDENCE_THRESHOLD;

  if (isFinished(session)) {
    if (heardInput.length === 0) {
      return { session, newMistakes: 0, newUncertain: 0 };
    }
    const insertions = session.insertions.slice();
    let newMistakes = 0;
    if (!lowConfidence) {
      const previousHeard = session.results[forms.length - 1]?.heard ?? null;
      const trailing = classifyTrailing(
        heardInput,
        forms.length,
        forms,
        previousHeard,
      );
      for (const ins of trailing) {
        insertions.push(ins);
        if (ins.kind === "added") newMistakes++;
      }
    }
    return {
      session: { ...session, insertions, carry: [] },
      newMistakes,
      newUncertain: 0,
    };
  }

  if (heardInput.length === 0) {
    return { session, newMistakes: 0, newUncertain: 0 };
  }

  const baseCursor = session.cursor;
  const stripped = stripRepeatedPrefix(heardInput, baseCursor, forms);
  const heard = stripped.remaining;
  if (heard.length === 0) {
    return {
      session: {
        ...session,
        insertions: lowConfidence
          ? session.insertions
          : [...session.insertions, ...stripped.insertions],
        carry: [],
      },
      newMistakes: 0,
      newUncertain: 0,
    };
  }

  const expected =
    complete || settle
      ? forms.slice(baseCursor)
      : window(forms, baseCursor, heard.length);
  const alignment = alignWords(expected, heard, {
    complete,
    settle: complete ? false : settle,
    intro: baseCursor === 0,
  });

  const results = session.results.slice();
  let newMistakes = 0;
  alignment.results.forEach((result, offset) => {
    results[baseCursor + offset] = result;
    if (result.status === "wrong" || result.status === "skipped") newMistakes++;
  });
  const cursor = baseCursor + alignment.matched;

  const newInsertions: Insertion[] = [];
  if (!lowConfidence) newInsertions.push(...stripped.insertions);

  const alignedInsertions = alignment.insertions.map((ins) => ({
    ...ins,
    before: baseCursor + ins.before,
  }));
  const classified = lowConfidence
    ? alignedInsertions
    : upgradeRepeatedInsertions(alignedInsertions, forms);
  if (!lowConfidence) {
    for (const ins of classified) {
      newInsertions.push(ins);
      if (ins.kind === "added") newMistakes++;
    }
  }

  let rest = heard.slice(alignment.consumed);
  const postInsertions: Insertion[] = [];
  while (rest.length > 0 && cursor > 0) {
    const length = leadingRepeatLength(rest, cursor, forms);
    if (length === 0) break;
    for (let t = 0; t < length; t++) {
      const token = rest[t];
      if (token !== undefined) {
        postInsertions.push({ before: cursor, heard: token, kind: "repeated" });
      }
    }
    rest = rest.slice(length);
  }
  if (!lowConfidence) newInsertions.push(...postInsertions);

  let carried: string[] = [];
  if (cursor >= forms.length) {
    if (rest.length > 0) {
      const previousHeard = results[forms.length - 1]?.heard ?? null;
      const trailing = classifyTrailing(
        rest,
        forms.length,
        forms,
        previousHeard,
      );
      if (!lowConfidence) {
        for (const ins of trailing) {
          newInsertions.push(ins);
          if (ins.kind === "added") newMistakes++;
        }
      }
    }
    carried = [];
  } else {
    // Low-confidence leftovers are dropped rather than re-settled later as if they were clear.
    carried = lowConfidence ? [] : rest.slice(-MAX_CARRY);
  }

  let newUncertain = 0;
  if (lowConfidence) {
    for (let index = baseCursor; index < cursor; index++) {
      const result = results[index];
      if (!result) continue;
      results[index] = {
        status: "uncertain",
        heard: result.heard,
        outcome: "uncertain",
        confidence,
      };
      newUncertain++;
    }
    newMistakes = 0;
  }

  return {
    session: {
      results,
      cursor,
      carry: carried,
      insertions: lowConfidence
        ? session.insertions
        : [...session.insertions, ...newInsertions],
    },
    newMistakes,
    newUncertain,
  };
}

export interface ApplyOptions {
  /**
   * Recogniser confidence for this segment (0-1). Below `CONFIDENCE_THRESHOLD`, newly settled words
   * become `uncertain` rather than correct or mistaken.
   */
  confidence?: number;
}

/** Settles words against a final transcript segment from the recogniser. */
export function applyFinal(
  session: HifzSession,
  forms: readonly ExpectedForm[],
  text: string,
  options: ApplyOptions = {},
): Applied {
  return commit(session, [...session.carry, ...tokenize(text)], forms, {
    confidence: options.confidence,
  });
}

/**
 * Indexes of words an interim (still changing) transcript appears to have recited correctly.
 * Nothing is settled and nothing is marked wrong until the segment is final.
 */
export function previewInterim(
  session: HifzSession,
  forms: readonly ExpectedForm[],
  text: string,
): number[] {
  const heard = [...session.carry, ...tokenize(text)];
  if (isFinished(session) || heard.length === 0) return [];
  const alignment = alignWords(
    window(forms, session.cursor, heard.length),
    heard,
    { intro: session.cursor === 0 },
  );
  return alignment.results.flatMap((r, offset) =>
    r.status === "correct" ? [session.cursor + offset] : [],
  );
}

/**
 * Settles leftover heard words when recitation stops. If the leftovers plausibly cover the rest of
 * the passage, every remaining word must be accounted for; otherwise only plausible final evidence
 * is settled and unreached words stay unreached (never charged as skipped).
 */
export function finishSession(
  session: HifzSession,
  forms: readonly ExpectedForm[],
): HifzSession {
  if (isFinished(session)) {
    if (session.carry.length === 0) return { ...session, carry: [] };
    const previousHeard = session.results[forms.length - 1]?.heard ?? null;
    const trailing = classifyTrailing(
      session.carry,
      forms.length,
      forms,
      previousHeard,
    );
    return {
      ...session,
      insertions: [...session.insertions, ...trailing],
      carry: [],
    };
  }
  const remaining = forms.length - session.cursor;
  const usable = stripRepeatedPrefix(session.carry, session.cursor, forms)
    .remaining.length;
  const complete =
    remaining > 0 &&
    remaining <= usable &&
    (session.cursor > 0 || usable === remaining);
  const applied = commit(
    session,
    session.carry,
    forms,
    complete ? { complete: true } : { settle: true },
  );
  let next = applied.session;
  // Leftover heard words that could not be settled by finish (for example an extra word after a
  // partial passage) are still reported as insertions rather than silently discarded.
  if (next.carry.length > 0) {
    const before = Math.min(next.cursor, forms.length);
    const previousHeard = next.results[next.cursor - 1]?.heard ?? null;
    const leftovers = classifyTrailing(
      next.carry,
      before,
      forms,
      previousHeard,
    );
    next = {
      ...next,
      insertions: [...next.insertions, ...leftovers],
      carry: [],
    };
  }
  return { ...next, carry: [] };
}

export interface Mistake {
  word: QuranWord;
  status: "wrong" | "skipped" | "uncertain";
  heard: string | null;
  outcome?: "substituted" | "skipped" | "uncertain" | "self-corrected";
  corrected?: boolean;
  errorType?: "substituted" | "skipped" | "uncertain" | "added";
}

export interface MappedInsertion {
  /** Expected word immediately before the gap, if any. */
  afterWordId: string | null;
  /** Expected word immediately after the gap, if any. */
  beforeWordId: string | null;
  /** Absolute expected-word gap index 0..total. */
  beforeIndex: number;
  ayah: number;
  heard: string;
  kind: InsertionKind;
}

export interface HifzSummary {
  correct: number;
  wrong: number;
  skipped: number;
  /** Expected words settled as uncertain from low-confidence audio. */
  uncertain: number;
  /** Expected words in the passage. */
  total: number;
  /** Expected words with a settled result: correct + wrong + skipped + uncertain. */
  reached: number;
  /** Expected words with no settled result yet. */
  unreached: number;
  /** Floor of correct / reached * 100; 0 when nothing was reached. */
  accuracy: number;
  /** Final correct words that were right on the first attempt (excludes self-corrections). */
  firstPassCorrect: number;
  /** Added insertion words: between expected words or after the passage. */
  added: number;
  /** Harmless repetitions, reconciled without penalty. */
  repeated: number;
  /** Stumbles that were corrected in time; reviewed without a final wrong word. */
  selfCorrected: number;
  mistakesByAyah: { ayah: number; mistakes: Mistake[] }[];
  firstMistake: QuranWord | null;
  /**
   * Every ayah whose words were all reached. `clean` is false when it contains a wrong, skipped or
   * uncertain word, or an added insertion. Harmless repeats and corrected stumbles do not flip it
   * (they are reported separately and affect firstPassCorrect instead).
   */
  ayahOutcomes: { ayah: number; clean: boolean }[];
  insertions: MappedInsertion[];
}

export function summarize(
  words: readonly QuranWord[],
  session: HifzSession,
): HifzSummary {
  let correct = 0;
  let wrong = 0;
  let skipped = 0;
  let uncertain = 0;
  let firstPassCorrect = 0;
  const byAyah = new Map<number, Mistake[]>();
  const ayahState = new Map<number, { clean: boolean; reached: boolean }>();

  words.forEach((word, index) => {
    const result = session.results[index];
    const state = ayahState.get(word.ayah) ?? { clean: true, reached: true };
    if (!result) {
      state.reached = false;
    } else if (result.status === "correct") {
      correct++;
      if (!result.corrected && result.outcome !== "self-corrected") {
        firstPassCorrect++;
      }
    } else {
      if (result.status === "wrong") wrong++;
      else if (result.status === "uncertain") uncertain++;
      else skipped++;
      state.clean = false;
      const list = byAyah.get(word.ayah) ?? [];
      const status = result.status;
      list.push({
        word,
        status,
        heard: result.heard,
        outcome:
          status === "skipped"
            ? "skipped"
            : status === "uncertain"
              ? "uncertain"
              : "substituted",
        errorType:
          status === "skipped"
            ? "skipped"
            : status === "uncertain"
              ? "uncertain"
              : "substituted",
      });
      byAyah.set(word.ayah, list);
    }
    ayahState.set(word.ayah, state);
  });

  const insertions: MappedInsertion[] = session.insertions.map((ins) => {
    const beforeIndex = Math.max(0, Math.min(ins.before, words.length));
    const beforeWord = words[beforeIndex];
    const afterWord = words[beforeIndex - 1];
    const ayah =
      beforeWord?.ayah ?? words[words.length - 1]?.ayah ?? afterWord?.ayah ?? 0;
    return {
      afterWordId: afterWord?.id ?? null,
      beforeWordId: beforeWord?.id ?? null,
      beforeIndex,
      ayah,
      heard: ins.heard,
      kind: ins.kind,
    };
  });

  let added = 0;
  let repeated = 0;
  let selfCorrected = 0;
  for (const ins of insertions) {
    if (ins.kind === "added") {
      added++;
      const state = ayahState.get(ins.ayah);
      if (state) state.clean = false;
    } else if (ins.kind === "repeated") {
      repeated++;
    } else {
      selfCorrected++;
    }
  }

  const reached = correct + wrong + skipped + uncertain;
  const mistakesByAyah = [...byAyah].map(([ayah, mistakes]) => ({
    ayah,
    mistakes,
  }));
  return {
    correct,
    wrong,
    skipped,
    uncertain,
    total: words.length,
    reached,
    unreached: words.length - reached,
    accuracy: reached === 0 ? 0 : Math.floor((correct / reached) * 100),
    firstPassCorrect,
    added,
    repeated,
    selfCorrected,
    mistakesByAyah,
    firstMistake: mistakesByAyah[0]?.mistakes[0]?.word ?? null,
    ayahOutcomes: [...ayahState]
      .filter(([, s]) => s.reached)
      .map(([ayah, s]) => ({ ayah, clean: s.clean })),
    insertions,
  };
}
