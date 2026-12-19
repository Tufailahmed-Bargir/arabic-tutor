import { normalizeArabic } from "@/lib/arabic";
import scenarios from "./scenarios.json";
import { createRng, shuffle } from "./exercises";
export { PASS_SCORE } from "./pass-score";
export function scenario(day: number) {
  return scenarios[String(day) as keyof typeof scenarios];
}
export function matchesSentence(value: string, target: string) {
  const clean = (s: string) => normalizeArabic(s.replace(/[،؛؟.!?,]/g, " "));
  return Boolean(clean(value)) && clean(value) === clean(target);
}
export function tilesFor(target: string, extra: string[], day: number) {
  const tokens = target.split(" ");
  const distractors = extra
    .filter((t) => !tokens.some((w) => matchesSentence(w, t)))
    .slice(0, 2);
  return shuffle([...tokens, ...distractors], createRng(day * 531));
}
