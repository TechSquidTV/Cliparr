import type { SubtitleCue } from "@/lib/subtitles/types";

const MAX_PHRASE_GAP_SECONDS = 2;

// Keep original UTF-16 offsets so highlights retain the subtitle's punctuation,
// casing and line breaks even when a phrase crosses cue boundaries.
function searchableText(text: string) {
  let value = "";
  const offsets: number[] = [];
  for (const { 0: character, index } of text.matchAll(/./gsu)) {
    if (/['’]/u.test(character)) {
      continue;
    }
    const part = /[\p{L}\p{M}\p{N}]/u.test(character)
      ? character.toLowerCase()
      : " ";
    if (part === " " && (!value || value.endsWith(" "))) {
      continue;
    }
    value += part;
    for (let unit = 0; unit < part.length; unit++) {
      offsets.push(index + Math.min(unit, character.length - 1));
    }
  }
  return { value: value.trimEnd(), offsets };
}

export function subtitleSearchText(cues: readonly SubtitleCue[]) {
  const text = cues.map((cue) => cue.text).join(" ");
  let offset = 0;
  let phrase = 0;
  const ranges = cues.map((cue, index) => {
    if (
      index > 0 &&
      cue.startTime - cues[index - 1].endTime > MAX_PHRASE_GAP_SECONDS
    ) {
      phrase++;
    }
    const start = offset;
    offset += cue.text.length + 1;
    return { start, end: offset - 1, time: cue.startTime, phrase };
  });
  return { text, ranges, ...searchableText(text) };
}

export function findSubtitleMatches(
  { text, ranges, value, offsets }: ReturnType<typeof subtitleSearchText>,
  query: string,
) {
  const needle = searchableText(query).value;
  const matches: {
    firstCue: number;
    lastCue: number;
    time: number;
    before: string;
    highlight: string;
    after: string;
  }[] = [];
  if (!needle) {
    return matches;
  }

  // A cue has only one seek target, even if the same word occurs twice.
  let cueIndex = 0;
  for (
    let index = value.indexOf(needle);
    index !== -1;
    index = value.indexOf(needle, index + 1)
  ) {
    const start = offsets[index];
    const end = offsets[index + needle.length - 1] + 1;
    while (cueIndex < ranges.length && ranges[cueIndex].end <= start) {
      cueIndex++;
    }
    const cue = ranges[cueIndex];
    if (!cue || start < cue.start) {
      continue;
    }
    let last = cueIndex;
    while (ranges[last].end < end) {
      last++;
    }
    if (cue.phrase !== ranges[last].phrase) {
      continue;
    }
    matches.push({
      firstCue: cueIndex,
      lastCue: last,
      time: cue.time,
      before: text.slice(cue.start, start),
      highlight: text.slice(start, end),
      after: text.slice(end, ranges[last].end),
    });
    cueIndex++;
  }
  return matches;
}
