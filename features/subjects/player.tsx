"use client";
import { Video } from "./video";
import { courseTime, durationLabel } from "./time";
import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useProgress, progressActions } from "@/features/progress/use-progress";
import {
  courseProgress,
  instructor,
  studyPath,
  findCourse,
  type Course,
} from "./catalog";

export function Player({ course }: { course: Course }) {
  const progress = useProgress();
  const [query, setQuery] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const { lessons, slug, playlist } = course;
  const { index, count, done } = courseProgress(
    course,
    progress?.videoCourses?.[slug],
  );
  const lesson = lessons[index];
  const time = courseTime(course, progress?.videoCourses?.[slug]);
  const inPath = studyPath.includes(slug);
  const companion =
    slug === "generative-ai"
      ? findCourse("generative-ai-iitm")
      : slug === "generative-ai-iitm"
        ? findCourse("generative-ai")
        : undefined;
  const completed = done.has(lesson.id);
  const visible = lessons
    .map((l, i) => ({ ...l, i }))
    .filter(
      (l) =>
        (!pendingOnly || !done.has(l.id)) &&
        l.title.toLowerCase().includes(query.trim().toLowerCase()),
    );
  function choose(i: number) {
    progressActions.setCourse(slug, lessons[i].id, [...done]);
    document.getElementById("lecture")?.scrollIntoView({ block: "nearest" });
  }
  function toggle() {
    if (completed) done.delete(lesson.id);
    else done.add(lesson.id);
    progressActions.setCourse(slug, lesson.id, [...done]);
    toast.success(
      completed
        ? "Marked incomplete"
        : done.size === lessons.length
          ? "Course complete"
          : "Lecture completed",
    );
  }
  return (
    <>
      <Link
        href="/subjects"
        className="inline-flex items-center gap-2 text-sm hover:underline"
      >
        <ArrowLeft size={16} /> All subjects
      </Link>
      <h1 className="mt-4 max-w-3xl font-serif text-3xl tracking-tight sm:text-4xl">
        {course.title}
      </h1>
      <div className="mt-2 mb-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
        <span>
          {instructor} · {course.source}
        </span>
        <a
          className="inline-flex items-center gap-1 underline"
          href={"https://www.youtube.com/playlist?list=" + playlist}
          target="_blank"
          rel="noreferrer"
        >
          Original playlist <ExternalLink size={14} />
        </a>
      </div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums">
        <strong>{durationLabel(time.remaining)} left</strong>
        <span>{durationLabel(time.total)} total at 1×</span>
        <progress
          aria-label="Video time completed"
          className="h-2 w-full accent-emerald-700"
          value={time.total - time.remaining}
          max={time.total}
        />
      </div>
      {inPath && (
        <nav
          aria-label="Suggested NPTEL study order"
          className="mb-6 grid gap-2 sm:grid-cols-2"
        >
          {studyPath.map((id, i) => (
            <Link
              key={id}
              href={"/subjects/" + id}
              aria-current={slug === id ? "page" : undefined}
              className="rounded-xl border border-black/10 bg-white px-4 py-3 text-sm font-medium hover:underline aria-[current=page]:bg-[#124c43] aria-[current=page]:text-white"
            >
              <span className="block text-xs opacity-85">
                Part {i + 1} of {studyPath.length}
              </span>
              {findCourse(id)?.title}
            </Link>
          ))}
        </nav>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_350px]">
        <section
          id="lecture"
          className="min-w-0 overflow-hidden rounded-2xl border bg-white"
        >
          {progress ? (
            <Video key={lesson.id} lesson={lesson} slug={slug} />
          ) : (
            <Skeleton className="aspect-video w-full" />
          )}
          <div className="p-4 sm:p-6">
            <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600">
              <span>
                Video {index + 1} of {lessons.length} · {lesson.duration}
              </span>
              <a
                className="inline-flex items-center gap-1 underline"
                href={"https://www.youtube.com/watch?v=" + lesson.id}
                target="_blank"
                rel="noreferrer"
              >
                Watch on YouTube <ExternalLink size={14} />
              </a>
            </div>
            <h2 className="mt-3 mb-6 text-xl font-semibold">{lesson.title}</h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="outline"
                aria-label="Previous video"
                disabled={!progress || index === 0}
                onClick={() => choose(index - 1)}
              >
                <ArrowLeft />
              </Button>
              <Button
                disabled={!progress}
                aria-pressed={completed}
                className={
                  completed
                    ? "bg-emerald-700 text-white hover:bg-emerald-800"
                    : ""
                }
                onClick={toggle}
              >
                <Check />
                {completed ? "Completed" : "Mark complete"}
              </Button>
              <Button
                variant="outline"
                aria-label="Next video"
                disabled={!progress || index === lessons.length - 1}
                onClick={() => choose(index + 1)}
              >
                Next <ArrowRight />
              </Button>
            </div>
          </div>
          {companion && (
            <Link
              href={"/subjects/" + companion.slug}
              className="block border-t p-5 text-sm font-medium hover:underline"
            >
              Other edition · {companion.source} · {companion.lessons.length}{" "}
              videos →
            </Link>
          )}
        </section>
        <section className="overflow-hidden rounded-2xl border bg-white">
          <div className="space-y-3 border-b p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Course content</h2>
              <span className="text-sm text-slate-600" aria-live="polite">
                {count}/{lessons.length} complete
              </span>
            </div>
            <div className="relative">
              <Search className="absolute top-2.5 left-3 size-4 text-slate-500" />
              <Input
                aria-label="Search lectures"
                type="search"
                maxLength={120}
                className="pl-9"
                value={query}
                placeholder="Search lectures"
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-emerald-800"
                checked={pendingOnly}
                onChange={(e) => setPendingOnly(e.target.checked)}
              />
              Hide completed
            </label>
          </div>
          <ol className="max-h-[60dvh] divide-y overflow-y-auto">
            {visible.map((l) => (
              <li key={l.id}>
                <button
                  disabled={!progress}
                  aria-current={l.i === index ? "step" : undefined}
                  className="flex w-full cursor-pointer items-start gap-3 p-4 text-left text-sm hover:bg-stone-50 aria-current:bg-emerald-50 aria-current:text-emerald-950"
                  onClick={() => choose(l.i)}
                >
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-current text-xs">
                    {done.has(l.id) ? (
                      <Check size={15} aria-label="Completed" />
                    ) : (
                      l.i + 1
                    )}
                  </span>
                  <span className="font-medium">
                    {l.title}
                    <span className="mt-1 block text-xs font-normal text-slate-600">
                      {l.duration}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {!visible.length && (
            <p className="p-5 text-sm">
              No matching lectures.{" "}
              <button
                className="cursor-pointer underline"
                onClick={() => {
                  setQuery("");
                  setPendingOnly(false);
                }}
              >
                Show all
              </button>
            </p>
          )}
        </section>
      </div>
    </>
  );
}
