import assert from "node:assert/strict";
import { test } from "node:test";

import {
  findSubtitleMatches,
  subtitleSearchText,
} from "@/lib/subtitles/findSubtitleMatches";

const track = subtitleSearchText(
  ["It’s very, very", "INTENSE.\nA", "mushroom!", "Very nice."].map(
    (text, startTime) => ({
      text,
      startTime,
      endTime: startTime + 1,
      lines: text.split("\n"),
    }),
  ),
);

void test("finds a phrase across cues and preserves the original text", () => {
  assert.deepEqual(findSubtitleMatches(track, " very intense a mushroom "), [
    {
      firstCue: 0,
      lastCue: 2,
      time: 0,
      before: "It’s very, ",
      highlight: "very INTENSE.\nA mushroom",
      after: "!",
    },
  ]);
  assert.equal(findSubtitleMatches(track, "it's very").length, 1);
});

void test("returns one jump per matching cue in playback order", () => {
  assert.deepEqual(
    findSubtitleMatches(track, "VERY").map((match) => match.time),
    [0, 3],
  );
  assert.deepEqual(findSubtitleMatches(track, " ... "), []);
  assert.deepEqual(findSubtitleMatches(track, "missing"), []);
});

void test("phrases span short pauses but stop at longer gaps", () => {
  const dialogue = subtitleSearchText(
    ["first", "second", "third"].map((text, index) => ({
      text,
      lines: [text],
      startTime: [0, 3, 7][index],
      endTime: [1, 4, 8][index],
    })),
  );
  assert.equal(findSubtitleMatches(dialogue, "first second").length, 1);
  assert.deepEqual(findSubtitleMatches(dialogue, "second third"), []);
  assert.deepEqual(findSubtitleMatches(dialogue, "first second third"), []);
  assert.equal(findSubtitleMatches(dialogue, "third")[0].time, 7);
});
