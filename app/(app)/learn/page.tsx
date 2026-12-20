import Link from "next/link";
import type { Metadata } from "next";

import { AlphabetPrimer } from "@/features/learn/alphabet-primer";
import { LessonList } from "@/features/learn/lesson-list";

export const metadata: Metadata = {
  title: "Lessons",
  description:
    "Your daily Arabic lessons, from first greetings to everyday conversation.",
  robots: { index: false, follow: false },
};

export default function LearnPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Lessons</h1>
        <p className="text-muted-foreground text-sm">
          Listen, write a new sentence and score 80% on the quiz to complete
          each lesson.
        </p>
      </header>
      <Link
        href="/pictures"
        className="block rounded-xl border bg-emerald-50 p-4 font-medium text-emerald-950"
      >
        Picture vocabulary · بَيْت · bayt · house →
      </Link>
      <AlphabetPrimer />
      <LessonList />
    </div>
  );
}
