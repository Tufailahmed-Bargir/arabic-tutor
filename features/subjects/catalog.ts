import courses from "./courses.json";
export { courses };
export type Course = (typeof courses)[number];
export const instructor = "Prathosh A P";
export function findCourse(slug: string) {
  return courses.find((course) => course.slug === slug);
}
export function courseProgress(
  course: Course,
  record?: { current: string; done: string[] },
) {
  const done = new Set(record?.done);
  const count = course.lessons.filter((l) => done.has(l.id)).length;
  const index = course.lessons.findIndex((l) => l.id === record?.current);
  const next = course.lessons.findIndex((l) => !done.has(l.id));
  return { count, index: index < 0 ? Math.max(0, next) : index, done };
}
export const studyPath = ["machine-learning", "generative-ai"];
export function pathLabel(slug: string) {
  const position = studyPath.indexOf(slug);
  return position < 0
    ? null
    : "Part " + (position + 1) + " of " + studyPath.length;
}
