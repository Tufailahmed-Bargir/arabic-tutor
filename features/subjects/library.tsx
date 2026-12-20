"use client";
import { courseTime, durationLabel } from "./time";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
  completedCourseDays,
  TOTAL_LESSONS,
} from "@/features/curriculum/lessons";
import { useProgress } from "@/features/progress/use-progress";
import { courses, courseProgress, instructor, pathLabel } from "./catalog";

const covers = [
  "bg-[#124c43] text-[#bfefd1]",
  "bg-[#183c6a] text-[#afddfe]",
  "bg-[#56316b] text-[#ffd4f8]",
  "bg-[#843b22] text-[#ffda98]",
  "bg-[#164561] text-[#9be5ef]",
];
function Cover({ kind }: { kind: number }) {
  if (!kind)
    return (
      <span lang="ar" dir="rtl" className="font-arabic pr-4 text-6xl">
        العَرَبِيَّة
      </span>
    );
  return (
    <svg
      viewBox="0 0 180 120"
      className="h-32 w-44"
      fill="none"
      stroke="currentColor"
      strokeWidth=".85"
    >
      {Array.from({ length: 20 }, (_, i) =>
        kind === 1 ? (
          <path
            key={i}
            d={`M0 ${105 - i * 3} C60 ${140 - i * 6} 65 ${-90 + i * 8} 180 ${40 + i * 3}`}
          />
        ) : kind === 2 ? (
          <ellipse
            key={i}
            cx="95"
            cy="60"
            rx="55"
            ry="22"
            transform={`rotate(${i * 9} 95 60)`}
          />
        ) : (
          <rect
            key={i}
            x={39 + i * 2}
            y={9 + i * 2}
            width={102 - i * 4}
            height={102 - i * 4}
            rx="6"
            transform={`rotate(${i * 4} 90 60)`}
          />
        ),
      )}
    </svg>
  );
}
export function Library() {
  const state = useProgress();
  const items = [
    {
      title: "Modern Standard Arabic",
      subject: "Languages",
      part: null,
      by: "Daily lessons · Speaking & review",
      href: "/dashboard",
      total: TOTAL_LESSONS,
      count: state ? completedCourseDays(state.completed).size : 0,
      unit: "lessons",
      time: null,
    },
    ...courses.map((c) => ({
      title:
        c.slug === "generative-ai-iitm"
          ? "Generative AI · IIT Madras edition"
          : c.title,
      subject: c.subject,
      part: pathLabel(c.slug),
      by: instructor + " · " + c.source,
      href: "/subjects/" + c.slug,
      total: c.lessons.length,
      count: courseProgress(c, state?.videoCourses?.[c.slug]).count,
      unit: "videos",
      time: courseTime(c, state?.videoCourses?.[c.slug]),
    })),
  ];
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {items.map((c, i) => (
        <Link
          key={c.href}
          href={c.href}
          className="group flex flex-col overflow-hidden rounded-2xl border border-black/10 bg-white transition-shadow hover:shadow-lg focus-visible:outline-2"
        >
          <div
            className={`flex h-32 items-center justify-between overflow-hidden px-5 sm:px-7 ${covers[i % covers.length]}`}
          >
            <span className="max-w-32 text-lg leading-tight font-medium text-white">
              {c.part && (
                <span className="mb-1 block text-sm font-normal">{c.part}</span>
              )}
              {c.subject}
            </span>
            <div aria-hidden>
              <Cover kind={i} />
            </div>
          </div>
          <div className="flex flex-1 flex-col p-5 sm:p-7">
            <div className="flex justify-between gap-3">
              <h2 className="max-w-sm text-xl leading-tight font-semibold tracking-tight sm:text-2xl">
                {c.title}
              </h2>
              <ArrowUpRight aria-hidden className="shrink-0" />
            </div>
            <p className="mt-2 mb-6 text-sm text-slate-600">{c.by}</p>
            <div className="mt-auto flex justify-between text-sm">
              <span>
                {state ? c.count + " of " : ""}
                {c.total} {c.unit}
              </span>
              <strong>
                {c.count === c.total
                  ? "Review"
                  : c.count
                    ? "Continue"
                    : "Open course"}
              </strong>
            </div>
            {c.time && (
              <p className="mt-2 text-sm text-slate-600 tabular-nums">
                {durationLabel(c.time.remaining)} left ·{" "}
                {durationLabel(c.time.total)} total
              </p>
            )}
            <progress
              aria-label={c.title}
              value={c.time ? c.time.total - c.time.remaining : c.count}
              max={c.time?.total ?? c.total}
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full accent-emerald-700"
            />
          </div>
        </Link>
      ))}
    </div>
  );
}
