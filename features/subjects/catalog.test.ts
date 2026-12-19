import { expect, test } from "bun:test";
import { courseProgress, courses, findCourse } from "./catalog";
test("entire distinct playlist snapshots, including the supplied lecture", () => {
  expect(courses.map((c) => c.lessons.length)).toEqual([89, 45, 20]);
  expect(findCourse("machine-learning")?.lessons[1].id).toBe("G2h7nD_Stxg");
  for (const c of courses) {
    expect(new Set(c.lessons.map((l) => l.id)).size).toBe(c.lessons.length);
    for (const l of c.lessons) {
      expect(l.id).toMatch(/^[\w-]{11}$/);
      expect(l.duration).toMatch(/^\d+(:\d\d){1,2}$/);
    }
  }
});
test("resume by stable ID and ignore removed videos", () => {
  const c = courses[0];
  expect(courseProgress(c, { current: c.lessons[4].id, done: [] }).index).toBe(
    4,
  );
  const result = courseProgress(c, {
    current: "removed",
    done: ["removed", c.lessons[0].id],
  });
  expect(result.count).toBe(1);
  expect(result.index).toBe(1);
});
