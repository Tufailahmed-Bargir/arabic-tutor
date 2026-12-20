import { beforeEach, describe, expect, test } from "bun:test";
import { getProgress, progressActions, todayPractice } from "./use-progress";
import { LESSONS } from "@/features/curriculum/lessons";
import { toDateKey } from "@/lib/date";

const FIRST = LESSONS[0]!.day;

// The store keeps module state and tolerates a missing localStorage, so it runs under bun test.
const today = toDateKey();

beforeEach(() => progressActions.reset());

describe("rateSpoken", () => {
  test("does not schedule a card twice when it was already reviewed today", () => {
    progressActions.completeLesson(FIRST, 100);
    progressActions.rateCard("d9w1", 4);
    const afterReview = getProgress().cards.d9w1;
    expect(afterReview?.interval).toBe(1);

    progressActions.rateSpoken("d9w1", 4);

    expect(getProgress().cards.d9w1).toEqual(afterReview!);
    expect(todayPractice(getProgress(), today).spoken).toBe(1);
  });

  test("reschedules a card that is due", () => {
    progressActions.completeLesson(FIRST, 100);
    const before = getProgress().cards.d9w2;
    progressActions.rateSpoken("d9w2", 4);
    expect(getProgress().cards.d9w2?.reps).toBe((before?.reps ?? 0) + 1);
  });

  test("never creates a card for a word that has not been studied", () => {
    progressActions.rateSpoken("d20w1", 4);
    expect(getProgress().cards.d20w1).toBeUndefined();
    expect(Object.keys(getProgress().cards)).toHaveLength(0);
    expect(todayPractice(getProgress(), today).spoken).toBe(1);
  });

  test("counts every drill and credits the streak", () => {
    progressActions.rateSpoken("d9w1", 5);
    progressActions.rateSpoken("d9w2", 3);
    expect(todayPractice(getProgress(), today).spoken).toBe(2);
    expect(getProgress().streak.current).toBe(1);
  });
});

describe("recordTalkSession", () => {
  test("ticks the talk step for today", () => {
    progressActions.recordTalkSession();
    expect(todayPractice(getProgress(), today).talkDone).toBe(true);
    expect(getProgress().talkSessions).toBe(1);
  });
});
test("an unsuccessful attempt neither unlocks a lesson nor wipes an earlier pass", () => {
  progressActions.completeLesson(FIRST, 0);
  progressActions.completeLesson(FIRST, 79);
  expect(getProgress().completed[String(FIRST)]).toBeUndefined();
  progressActions.completeLesson(FIRST, 80);
  progressActions.completeLesson(FIRST, 30);
  expect(getProgress().completed[String(FIRST)]?.score).toBe(80);
});

test("video progress survives lesson changes, deduplicates replays and resets on reopening", () => {
  const course = () => getProgress().videoCourses?.ml;
  progressActions.watchVideo("ml", "a", 60, 0, 20);
  progressActions.watchVideo("ml", "a", 60, 10, 25);
  progressActions.setCourse("ml", "b", []);
  expect(course()?.playback?.a?.ranges).toEqual([[0, 25]]);
  progressActions.watchVideo("ml", "a", 60, 25, 60);
  expect(course()?.current).toBe("b");
  expect(course()?.done).toEqual(["a"]);
  progressActions.setCourse("ml", "a", []);
  expect(course()?.playback?.a).toBeUndefined();
});
