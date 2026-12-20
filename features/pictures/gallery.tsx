"use client";
import { useState } from "react";
import { Search } from "lucide-react";
import { getWordImage } from "@/features/curriculum/images";
import type { Word } from "@/features/curriculum/types";
import { SpeakButton } from "@/components/speak-button";
import { WordPicture } from "@/components/word-picture";
import { ArabicText } from "@/components/arabic-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { findPictures, homeExamples, topics, vocabulary } from "./vocabulary";

function Picture({ word, hidden }: { word: Word; hidden: boolean }) {
  const [revealed, setRevealed] = useState(false);
  const image = getWordImage(word.id, "large");
  if (!image) return null;
  const show = !hidden || revealed;
  const example = homeExamples[word.en];
  return (
    <li className="bg-card min-w-0 overflow-hidden rounded-2xl border">
      <WordPicture
        image={image}
        alt={show ? word.en : "Picture to name"}
        size={500}
        sizes="(min-width: 1024px) 250px, 46vw"
        className="aspect-[4/3] w-full"
      />
      <div className="space-y-2 p-3">
        {show ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <SpeakButton text={word.ar} label={"Hear " + word.tr} />
              <ArabicText
                text={word.ar}
                className="text-3xl [overflow-wrap:anywhere]"
              />
            </div>
            <div className="text-sm">
              <strong className="capitalize">{word.en}</strong>
              <p className="text-muted-foreground">{word.tr}</p>
            </div>
            {example && (
              <details className="border-t pt-2">
                <summary className="cursor-pointer text-sm font-medium">
                  Example
                </summary>
                <div className="mt-2 flex flex-wrap items-center justify-between">
                  <SpeakButton text={example[0]} label="Hear example" />
                  <ArabicText text={example[0]} size="sm" />
                </div>
                <p className="text-muted-foreground text-sm">{example[1]}</p>
              </details>
            )}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">Say it in Arabic.</p>
        )}
        {hidden && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setRevealed(!revealed)}
          >
            {revealed ? "Hide" : "Reveal"}
          </Button>
        )}
      </div>
    </li>
  );
}
export function Gallery({ onQuiz }: { onQuiz: (words: Word[]) => void }) {
  const [topic, setTopic] = useState("Home");
  const [query, setQuery] = useState("");
  const [hidden, setHidden] = useState(false);
  const words = findPictures(
    topics.find((t) => t.name === topic)?.words ?? vocabulary,
    query,
  );
  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-3 left-3 size-4" />
          <Input
            type="search"
            dir="auto"
            aria-label="Find a picture"
            className="h-10 pl-9"
            value={query}
            placeholder="House, bayt, بيت…"
            onChange={(e) => {
              setQuery(e.target.value);
              setTopic("All topics");
            }}
          />
        </div>
        <select
          className="bg-background h-10 rounded-lg border px-3 text-sm"
          aria-label="Picture topic"
          value={topic}
          onChange={(e) => {
            setTopic(e.target.value);
            setQuery("");
          }}
        >
          {["All topics", ...topics.map((t) => t.name)].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-sm">
          <Switch checked={hidden} onCheckedChange={setHidden} />
          Hide answers
        </label>
        <Button disabled={!words.length} onClick={() => onQuiz(words)}>
          Practise these words
        </Button>
      </div>
      <p aria-live="polite" className="text-muted-foreground text-sm">
        {words.length} {words.length === 1 ? "picture" : "pictures"} · {topic}
      </p>
      {words.length ? (
        <ul
          className="grid grid-cols-2 items-start gap-3 lg:grid-cols-3"
          key={topic + query + hidden}
        >
          {words.map((w) => (
            <Picture key={w.id} word={w} hidden={hidden} />
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border p-6 text-center">
          <p>No picture matches your search.</p>
          <Button variant="link" onClick={() => setQuery("")}>
            Show all pictures
          </Button>
        </div>
      )}
    </section>
  );
}
