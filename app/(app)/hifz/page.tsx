import type { Metadata } from "next";
import { Amiri_Quran } from "next/font/google";
import Link from "next/link";

import { HifzClient } from "@/features/hifz/hifz-client";

// Loaded here only, so other pages don't download the Quran font.
const amiriQuran = Amiri_Quran({
  weight: "400",
  subsets: ["arabic"],
  variable: "--font-amiri-quran",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Hifz checker — word-level Quran practice",
  description:
    "Recite a passage from memory in follow-along, hidden or blind mode. Get word-level feedback and a review queue. Compares recognized Arabic words only; it does not grade tajweed, short vowels or makhraj.",
  robots: { index: false, follow: false },
};

export default function HifzPage() {
  return (
    <div
      className={`${amiriQuran.variable} mx-auto w-full max-w-3xl space-y-6`}
    >
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Hifz checker
        </h1>
        <p className="text-muted-foreground text-sm">
          Choose a passage and recite from memory in follow-along, hidden or
          blind mode. Word-level feedback marks what was matched, missed, added
          or uncertain, and a review queue keeps recurring mistakes together.
          The checker compares recognized Arabic words only; it cannot grade
          tajweed, short vowels, makhraj or stopping conventions.
        </p>
      </header>
      <HifzClient />
      <footer className="text-muted-foreground space-y-1 border-t pt-4 text-xs">
        <p>
          Quran text and word data from{" "}
          <a
            href="https://quran.com"
            className="underline underline-offset-4"
            rel="noopener noreferrer"
          >
            Quran.com
          </a>{" "}
          (Quran Foundation), shown in the Amiri Quran typeface.
        </p>
        <p>
          On a configured desktop, offline recognition keeps audio in memory on
          this PC. Elsewhere, browser speech stays off until you explicitly turn
          it on and may send speech to the browser&apos;s recognition service.
          Hifz never saves audio. Automatic marks are a guide, not a certificate
          of memorisation.{" "}
          <Link href="/credits" className="underline underline-offset-4">
            Credits
          </Link>
        </p>
      </footer>
    </div>
  );
}
