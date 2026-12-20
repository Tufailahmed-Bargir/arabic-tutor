"use client";
import { getWordImage } from "@/features/curriculum/images";
import { WordPicture } from "@/components/word-picture";
import { useState } from "react";
import { LETTERS } from "@/features/curriculum/alphabet";
import { ALPHABET_LESSONS } from "@/features/curriculum/lessons";
import { MixedText } from "@/components/mixed-text";
import { SpeakButton } from "@/components/speak-button";
import { Button } from "@/components/ui/button";
import { progressActions, useProgress } from "@/features/progress/use-progress";
import { createRng, shuffle } from "./exercises";

export function AlphabetPrimer() {
  const progress = useProgress();
  const [index, setIndex] = useState(0);
  const done = progress?.readingGroups ?? [];
  return (
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer font-semibold">
        Start with Arabic script · {done.length}/8 groups
      </summary>
      <p className="text-muted-foreground my-3 text-sm">
        Learn 28 letters and the short vowel marks. Read right to left, then
        check your recall.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        {ALPHABET_LESSONS.map((lesson, i) => (
          <Button
            key={lesson.day}
            variant={i === index ? "default" : "outline"}
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
          >
            {done.includes(i) ? "✓ " : ""}
            {i === 7 ? "Vowels" : i + 1}
          </Button>
        ))}
      </div>
      <Group key={index} index={index} next={() => setIndex(index + 1)} />
    </details>
  );
}
function Group({ index, next }: { index: number; next: () => void }) {
  const lesson = ALPHABET_LESSONS[index];
  const [question, setQuestion] = useState(-1);
  const [error, setError] = useState(false);
  const letters = LETTERS.slice(index * 4, index * 4 + 4);
  const cards = lesson.words.map((w, i) => {
    const letter = letters[i];
    return {
      word: w,
      answer: letter?.char ?? w.ar,
      clue: letter ? letter.name + " · " + letter.sound : w.tr + " · " + w.en,
      forms: letter
        ? letter.joinsNext
          ? [letter.char + "ـ", "ـ" + letter.char + "ـ", "ـ" + letter.char]
          : [letter.char, "ـ" + letter.char]
        : [],
    };
  });
  const order = shuffle(cards, createRng(351 + index));
  const active = order[question];
  function check(answer: string) {
    if (answer !== active.answer) {
      setError(true);
      return;
    }
    setError(false);
    if (question === cards.length - 1) progressActions.finishReading(index);
    setQuestion(question + 1);
  }
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">{lesson.title}</h2>
      {question === -1 ? (
        <>
          <p className="text-sm">
            <MixedText text={lesson.grammar?.body ?? ""} />
          </p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {cards.map(({ word, answer, forms, clue }) => {
              const image = getWordImage(word.id, "large");
              return (
                <li key={word.id} className="rounded-xl border p-4">
                  {image && (
                    <WordPicture
                      image={image}
                      alt={word.en}
                      size={500}
                      sizes="(min-width:640px) 320px, 80vw"
                      className="aspect-video w-full rounded-lg"
                    />
                  )}
                  <p className="font-arabic text-3xl" dir="rtl" lang="ar">
                    {answer} {forms.join("  ")}
                  </p>
                  <p className="my-2 text-sm">{clue}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <SpeakButton text={word.ar} label={"Hear " + word.tr} />
                    <span lang="ar" dir="rtl" className="font-arabic text-xl">
                      {word.ar}
                    </span>
                    {letters.length > 0 && (
                      <span className="text-sm">
                        {word.tr} · {word.en}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <Button onClick={() => setQuestion(0)}>Check my reading</Button>
        </>
      ) : active ? (
        <div className="space-y-4" aria-live="polite">
          <p>
            {question + 1}/{cards.length} · Find {active.clue}
          </p>
          <div className="flex flex-wrap gap-2" dir="rtl" lang="ar">
            {cards.map((c) => (
              <Button
                key={c.word.id}
                className="font-arabic h-14 min-w-14 text-2xl"
                variant="outline"
                onClick={() => check(c.answer)}
              >
                {c.answer}
              </Button>
            ))}
          </div>
          {error && <p>Try again. Check the dots and vowel marks.</p>}
          <Button
            variant="ghost"
            onClick={() => {
              setQuestion(-1);
              setError(false);
            }}
          >
            Review this group
          </Button>
        </div>
      ) : (
        <div role="status">
          Group complete.{" "}
          {index < 7 ? (
            <Button onClick={next}>Next group</Button>
          ) : (
            "Continue with the daily lessons below."
          )}
        </div>
      )}
    </section>
  );
}
