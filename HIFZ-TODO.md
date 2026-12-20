# Hifz checker · DeepSeek implementation checklist

**Owner** DeepSeek implements. Codex independently verifies the resulting changes. All boxes below are pending. Work in the existing Arabic Tutor repository at C:\dev\clients\arabic, starting from 728245f or its successor. Run the desktop app at http://localhost:3000/hifz.

**Goal** Let me recite from memory without stopping after every ayah. Follow my position, tell me quickly when I miss, add or change a word, let me correct myself, and help me review trouble spots. Keep desktop recognition offline. Use Tarteel's published behavior as a reference. Use the existing app's design and Quran data. Do not claim equivalent accuracy or access to Tarteel's model.

## 1. First milestone — continuous offline recitation

- [ ] Record a baseline on this Windows PC. Measure mic readiness, time to first highlight, delay between a spoken word ending and feedback, and time to finish. Separate cold startup from warm recognition. Record CPU, peak memory and queue depth during a five-minute run.
- [ ] Inspect features/hifz/local-speech.ts and app/api/hifz/route.ts. Today the client submits after 700 ms of silence or 22 seconds of audio. Each POST starts Python and loads Whisper again. Reuse the installed multilingual model at ~/.cache/hifz-arabic in a supervised local worker. Load once, handle crashes, bound pending work and release resources on idle and shutdown. Preserve the My Learning shortcut and cold startup.
- [ ] Reuse the existing 16 kHz PCM capture. Show Preparing until the mic is capturing. Buffer initial audio during model warmup. Stream overlapping windows with sequence IDs and timestamps, produce tentative words during speech, then reconcile stable words once. Keep the last short phrase on Finish. Ignore duplicate, stale and out-of-order responses. Avoid sending an unbounded backlog on slower CPUs.
- [ ] Connect interim results to previewInterim and stable results to applyFinal in features/hifz/use-recitation.ts and session.ts. Keep partial hypotheses reversible. Never give credit from expected text alone. Preserve an unprompted transcript for checking errors if the recognition engine uses a Quran vocabulary bias.
- [ ] Pause flushes pending audio once. Resume preserves position. Cancel, retry and passage change stop the microphone and invalidate pending work. A recognition failure must preserve settled progress and allow retry without saving a false score. Distinguish blocked permission, missing device, silence, model unavailable and worker failure. Show one actionable error.
- [ ] Keep audio in memory on this PC by default. Keep local service access restricted to the local app with origin, payload and resource limits. No automatic cloud fallback, new paid services or saved audio. Explain browser speech processing before enabling it elsewhere.
- [ ] Proposed performance target on this PC after warmup — first visible progress within 2 seconds during continuous speech, p95 stable feedback within 3 seconds of sufficient spoken context. Report measured results and misses. A forced pause after each ayah fails this milestone.

## 2. Word-level mistakes and recovery

- [ ] Extend features/hifz/align.ts, session.ts and types.ts. Track correct, substituted, skipped, added, repeated, self-corrected, uncertain and unreached outcomes. Store insertions between word IDs. Today an insertion can incorrectly turn the following word into a substitution. Keep the canonical Quran text immutable.
- [ ] Wait for enough context before confirming a skip. Handle pauses, breath, a restarted phrase, repeated verses, similar endings and a jump to another ayah. When location is ambiguous, keep the last reliable position and ask for a few more words. Never charge an entire unrecited tail as skipped.
- [ ] Allow immediate self-correction across chunk boundaries. Reconcile the original flag once, retain its correction for review and avoid double penalties. Treat low-confidence audio as uncertain and invite a repeat. Never record uncertainty as a clean memorized ayah.
- [ ] Keep normalization, split and joined words, optional introductory phrases, and disconnected letter names working. Explicitly test the basmala when it is part of the chosen passage. Avoid broad fuzzy matches that hide genuine substitutions.
- [ ] Provide one optional vibration or visual alert per confirmed mistake. Offer pause-on-error and continue modes. A learner can retry from the mistake, request a one-word hint, or reveal the ayah. Preserve assisted-practice rules for hints and Peek. Never reveal future words in hidden mode, including to assistive technology.

## 3. Practice and review

- [ ] Reuse recite-panel.tsx, mushaf-view.tsx and summary.tsx. Offer visible follow-along, hidden memorization and a blind test with feedback deferred until Finish. Use readable RTL text, automatic scrolling, non-color mistake cues, keyboard controls and a visible mic state. Check narrow mobile and desktop layouts.
- [ ] Show completion separately from accuracy. Example — four correctly recited words of 29 means 4/29 covered and 100% of reached words matched. Report extra words separately and count them against a clean attempt. Explain how corrections affect first-pass and final results. Silence produces no grade.
- [ ] Show expected versus heard text, word location, error type and correction for each confirmed mistake. Allow dismissing a false flag or marking a missed mistake. Recompute affected totals, review history and ayah strength without double-counting. Offer undo.
- [ ] Extend features/hifz/progress.ts, features/progress/use-progress.ts and lib/storage.ts with bounded per-word history. Preserve existing arabic.progress.v1 data, including course playback and Arabic lesson progress. Test migration, reload, quota failure and deletion. Save no raw audio. Keep practice separate from unassisted mastery.
- [ ] Create a review queue for recurring mistakes. Open the selected ayah with context, retry it, and show whether the same mistake returns. Add optional randomized tests over a chosen range.
- [ ] After the selected-passage flow works, add optional voice search across all 114 surahs. Locate a distinctive phrase and continue following it. Show alternatives for repeated passages. Never silently choose among identical matches or save a voice search as a test.

## 4. Explicit accuracy boundary

- [ ] Deliver word-level checking first. Current normalize.ts removes diacritics. Matching the written verse cannot prove the spoken vowels were correct. Keep tashkeel grading disabled until a separate audio-based evaluator is validated on labeled examples with qualified review. Test short vowels, shadda, stopping versus continuing, and supported reading conventions separately. Do not advertise tajweed or makhraj grading.

## 5. Acceptance cases for DeepSeek and independent Codex verification

Run deterministic alignment tests and real audio through the browser capture path. Synthetic transcripts alone cannot establish speech accuracy. Use authorized recordings in an isolated browser profile. Keep private recordings out of Git. The examples below are test inputs, including deliberate errors.

| Case                                                                                           | Expected evidence                                                                                                                 |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Al-Fatihah 1:1, بسم الله الرحمن الرحيم                                                         | Four matches, next cursor at 1:2, no dropped opening word after Listening.                                                        |
| Target 112:1, قل هو الله أحد, heard قل الله أحد                                                | Only هو skipped once the next words confirm it.                                                                                   |
| Same target, heard قل هو رب الله أحد                                                           | رب added between هو and الله. Both surrounding words stay correct.                                                                |
| Same target, heard قل هو الله واحد                                                             | Final substitution at أحد, including when Finish arrives immediately.                                                             |
| Same target, heard قل هو هو الله أحد                                                           | Harmless repetition. No false insertion, duplicate credit or repeated alert.                                                      |
| Wrong word then immediate correction across two windows                                        | One corrected event, stable cursor, no duplicate penalty.                                                                         |
| Al-Fatihah 1:1–7 continuously, then a separate run stopping after 1:1                          | Progress updates during speech. Partial run leaves 25 unreached and records just one completed ayah.                              |
| Refrain in Ar-Rahman, Ayat al-Kursi, disconnected letters at 2:1                               | No arbitrary verse jump, no duplicated window boundary, accepted spoken letter names.                                             |
| Silence, background noise, refused mic, worker crash, two tabs, switching passages mid-request | No invented matches, leaked microphone, stale results or overwritten progress.                                                    |
| Offline desktop after restart, old saved progress, hint, Peek, false flag dismissal, refresh   | Works without external speech requests. Existing data survives. Assisted attempts do not raise mastery. Corrections persist once. |

- [ ] Include clean and intentionally mistaken recordings from multiple speakers at varied speeds. Report sample counts, false alerts on clean speech, precision and recall by mistake type, cursor drift and median/p95 latency. Separate recognition errors from alignment errors. Report untested conditions honestly.
- [ ] Run targeted Prettier on changed files, bun run typecheck, bun run lint, bun test and bun run build. Baseline was 241 tests. Keep previous coverage, updating the insertion assertion in features/hifz/hifz.test.ts to assert its precise location.
- [ ] Hand Codex the commit or working tree, change summary, reproduction commands, test results, measured latency and known issues. Leave an isolated reproducible test path. Codex will review the diff, rerun checks, verify the desktop shortcut, disconnect external services, run unseen audio and inspect saved progress. Leave independent verification pending until performed.

## Public behavior references

- [Tarteel Premium features](https://support.tarteel.ai/en/articles/12414387-what-s-tarteel-premium)
- [Voice search](https://support.tarteel.ai/en/articles/12414480-ai-voice-search)
- [Reviewing mistaken detections](https://support.tarteel.ai/en/articles/16559266-a-mistake-was-detected-that-i-didn-t-make)
- [Tashkeel settings](https://support.tarteel.ai/en/articles/12414420-how-to-turn-on-tashkeel-mistake-detection)

Performance targets and engineering choices here are proposed for Arabic Tutor. The references describe user-facing features only.
