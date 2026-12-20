import type { Course } from "./catalog";
import type { ProgressState } from "@/lib/storage";
type RecordState = NonNullable<ProgressState["videoCourses"]>[string];
type Range = [number, number];
export function seconds(label: string) {
  return label.split(":").reduce((sum, n) => sum * 60 + Number(n), 0);
}
export function durationLabel(seconds: number) {
  const n = Math.ceil(seconds);
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  return (
    [h && h + "h", m && m + "m", s && s + "s"].filter(Boolean).join(" ") || "0s"
  );
}
export function mergeRanges(
  previous: Range[],
  from: number,
  to: number,
): Range[] {
  const merged: Range[] = [];
  const next: Range = [from, to];
  for (const [start, end] of [...previous, next].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else if (end > start) merged.push([start, end]);
  }
  return merged;
}
export function covered(ranges: Range[]) {
  return ranges.reduce((n, [a, b]) => n + b - a, 0);
}
export function courseTime(course: Course, record?: RecordState) {
  const done = new Set(record?.done);
  let total = 0,
    remaining = 0;
  for (const lesson of course.lessons) {
    const length = seconds(lesson.duration);
    total += length;
    if (!done.has(lesson.id))
      remaining += Math.max(
        0,
        length - covered(record?.playback?.[lesson.id]?.ranges ?? []),
      );
  }
  return { total, remaining };
}
export function continuousStep(
  from: number,
  to: number,
  elapsed: number,
  rate: number,
) {
  return to > from && to - from <= Math.min(8, elapsed * rate + 0.55);
}
