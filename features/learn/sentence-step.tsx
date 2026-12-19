"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SpeakButton } from "@/components/speak-button";
import { MixedText } from "@/components/mixed-text";
import { matchesSentence, scenario, tilesFor, PASS_SCORE } from "./sentences";

const schema = z.object({
  answer: z
    .string()
    .trim()
    .min(1, "Write an answer or use the word bank.")
    .max(180),
});
export function SentenceStep({
  day,
  onContinue,
}: {
  day: number;
  onContinue: () => void;
}) {
  const [dictation, setDictation] = useState(false);
  return (
    <Challenge
      key={String(dictation)}
      day={day}
      dictation={dictation}
      onNext={() => {
        if (dictation) onContinue();
        else setDictation(true);
      }}
    />
  );
}
function Challenge({
  day,
  dictation,
  onNext,
}: {
  day: number;
  dictation: boolean;
  onNext: () => void;
}) {
  const task = scenario(day);
  const previous = scenario(day - 1);
  const target = dictation ? (previous?.target ?? task.model) : task.target;
  const cue = dictation ? (previous?.prompt ?? task.meaning) : task.prompt;
  const choices = tilesFor(
    target,
    task.model.split(" ").concat(["في", "أنا", "هنا"]),
    day,
  );
  const [bank, setBank] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [correct, setCorrect] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { answer: "" },
  });
  function submit({ answer }: z.infer<typeof schema>) {
    if (matchesSentence(answer, target)) setCorrect(true);
    else setAttempts((a) => a + 1);
  }
  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <p className="text-muted-foreground text-sm">
          {dictation
            ? "2 of 2 · Listening recall"
            : "1 of 2 · Make a new sentence"}
        </p>
        <h2 className="text-xl font-semibold">
          {dictation ? "Listen and write what you hear" : cue}
        </h2>
        {dictation ? (
          <div className="flex items-center gap-3">
            <SpeakButton text={target} label="Play sentence" />
            <SpeakButton text={target} slow label="Play sentence" />
            <details>
              <summary className="cursor-pointer text-sm">
                Text alternative
              </summary>
              <p>{cue}</p>
              <p dir="rtl" lang="ar" className="font-arabic text-2xl">
                {target}
              </p>
            </details>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Use the pattern from the lesson. Leave out vowel marks if you like.
          </p>
        )}
      </div>
      <form noValidate onSubmit={handleSubmit(submit)} className="space-y-4">
        <label className="block space-y-2">
          <span className="text-sm font-medium">Your answer in Arabic</span>
          <Input
            lang="ar"
            dir="rtl"
            autoComplete="off"
            className="font-arabic h-14 text-2xl md:text-2xl"
            readOnly={correct}
            {...register("answer")}
          />
        </label>
        {errors.answer && <p role="alert">{errors.answer.message}</p>}
        {!correct && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                aria-expanded={bank}
                onClick={() => setBank(!bank)}
              >
                {bank ? "Hide word bank" : "Use word bank"}
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => setValue("answer", "")}
              >
                Clear
              </Button>
            </div>
            {bank && (
              <div dir="rtl" lang="ar" className="flex flex-wrap gap-2">
                {choices.map((word, i) => (
                  <Button
                    type="button"
                    key={i}
                    className="font-arabic h-11 text-xl"
                    variant="secondary"
                    onClick={() =>
                      setValue(
                        "answer",
                        (getValues("answer") + " " + word).trim(),
                        { shouldValidate: true },
                      )
                    }
                  >
                    {word}
                  </Button>
                ))}
              </div>
            )}
            {attempts > 0 && (
              <div
                role="status"
                className="rounded-xl bg-amber-50 p-4 text-amber-950"
              >
                <p>
                  Try the lesson pattern again.{" "}
                  {dictation ? (
                    "Replay slowly and check the word order."
                  ) : (
                    <MixedText text={task.hint} />
                  )}
                </p>
                {attempts >= 2 && (
                  <details>
                    <summary className="cursor-pointer">
                      Compare with the model answer
                    </summary>
                    <p className="font-arabic text-2xl" dir="rtl" lang="ar">
                      {target}
                    </p>
                  </details>
                )}
              </div>
            )}
            <Button type="submit" disabled={isSubmitting}>
              Check sentence
            </Button>
          </>
        )}
      </form>
      {correct && (
        <div className="space-y-4">
          <div
            className="rounded-xl bg-emerald-50 p-4 text-emerald-950"
            role="status"
          >
            <strong>Correct. Say it aloud, then change one detail.</strong>
            <div className="mt-2 flex items-center gap-3">
              <SpeakButton text={target} />
              <span className="font-arabic text-2xl" dir="rtl" lang="ar">
                {target}
              </span>
            </div>
          </div>
          <Button onClick={onNext}>
            {dictation
              ? "Start quiz · " + PASS_SCORE + "% to pass"
              : "Listen and write"}
          </Button>
        </div>
      )}
    </section>
  );
}
