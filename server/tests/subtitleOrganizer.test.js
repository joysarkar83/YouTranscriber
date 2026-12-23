import assert from "node:assert/strict";
import test from "node:test";
import { organizeTranscript, parseSubtitleCues } from "../src/services/subtitleOrganizer.js";

test("parseSubtitleCues parses VTT, strips tags, and deduplicates rolling captions", () => {
  const vtt = `WEBVTT
Kind: captions
Language: en

00:00:01.000 --> 00:00:03.000
<c>Hello</c> world

00:00:03.000 --> 00:00:05.000
Hello world how are you

00:00:05.500 --> 00:00:07.000
Hello world how are you
`;
  const cues = parseSubtitleCues(vtt, ".vtt");
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "Hello world");
  assert.equal(cues[1].text, "how are you");
});

test("organizeTranscript groups cues by chapters when available", () => {
  const cues = [
    { startSec: 2, endSec: 5, text: "Welcome to the intro." },
    { startSec: 65, endSec: 70, text: "Now let us dive into the main topic." }
  ];
  const chapters = [
    { start_time: 0, end_time: 60, title: "Introduction" },
    { start_time: 60, end_time: 120, title: "Main Topic" }
  ];
  const result = organizeTranscript({
    cues,
    chapters,
    metadata: { title: "Test Video", channel: "Test Channel", duration: 120, language: "en" }
  });

  assert.equal(result.sections.length, 2);
  assert.equal(result.sections[0].heading, "Introduction");
  assert.equal(result.sections[1].heading, "Main Topic");
  assert.match(result.organizedTranscript, /# Test Video/);
  assert.match(result.organizedTranscript, /## Introduction \[00:00 - 01:00\]/);
});
