import { expect, test } from "bun:test";
import {
  seconds,
  courseTime,
  mergeRanges,
  covered,
  continuousStep,
} from "./time";
import { courses } from "./catalog";
test("course durations include hours and older manual completions", () => {
  expect(seconds("2:04:10")).toBe(7450);
  const c = courses[0],
    first = c.lessons[0].id;
  const { total } = courseTime(c);
  expect(courseTime(c, { current: first, done: [first] }).remaining).toBe(
    total - 213,
  );
});
test("replays and seeks do not count as extra study", () => {
  expect(continuousStep(0, 45, 1, 1)).toBe(false);
  expect(continuousStep(4, 6, 1, 2)).toBe(true);
  const ranges = mergeRanges(
    [
      [0, 10],
      [20, 25],
    ],
    5,
    13,
  );
  expect(covered(ranges)).toBe(18);
  expect(mergeRanges(ranges, 10, 22)).toEqual([[0, 25]]);
});
