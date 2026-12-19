import { test, expect } from "bun:test";
import { LESSONS } from "@/features/curriculum/lessons";
import { matchesSentence, scenario, tilesFor } from "./sentences";
test("every visible day has a model, a new target and all the tiles needed to respond", () => {
  for (const { day } of LESSONS) {
    const task = scenario(day);
    expect(task.prompt.length).toBeGreaterThan(5);
    expect(matchesSentence(task.model, task.target)).toBe(false);
    const tiles = tilesFor(task.target, task.model.split(" "), day);
    for (const word of task.target.split(" ")) expect(tiles).toContain(word);
  }
});
test("Arabic recall ignores harakat and punctuation but checks word order and negation", () => {
  expect(matchesSentence("أَنَا بِخَيْر، شُكْرًا!", "أنا بخير شكرًا")).toBe(
    true,
  );
  expect(matchesSentence("أحب القهوة", "لا أحب القهوة")).toBe(false);
  expect(matchesSentence("الخير صباح", "صباح الخير")).toBe(false);
});
