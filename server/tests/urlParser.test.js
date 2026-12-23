import assert from "node:assert/strict";
import test from "node:test";
import { formatDuration, parseYouTubeUrl } from "../src/utils/urlParser.js";

test("parseYouTubeUrl detects standard watch video", () => {
  const res = parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(res.type, "video");
  assert.equal(res.videoId, "dQw4w9WgXcQ");
});

test("parseYouTubeUrl detects youtu.be short link", () => {
  const res = parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ?t=10");
  assert.equal(res.type, "video");
  assert.equal(res.videoId, "dQw4w9WgXcQ");
});

test("parseYouTubeUrl detects playlist link", () => {
  const res = parseYouTubeUrl("https://www.youtube.com/playlist?list=PL123456");
  assert.equal(res.type, "playlist");
  assert.equal(res.listId, "PL123456");
});

test("parseYouTubeUrl respects video mode override on watch+list URL", () => {
  const res = parseYouTubeUrl(
    "https://www.youtube.com/watch?v=abc123&list=PL123456",
    "video"
  );
  assert.equal(res.type, "video");
  assert.equal(res.videoId, "abc123");
});

test("parseYouTubeUrl rejects non-YouTube URLs", () => {
  assert.throws(() => parseYouTubeUrl("https://example.com/watch?v=123"));
});

test("formatDuration formats mm:ss and hh:mm:ss", () => {
  assert.equal(formatDuration(65), "01:05");
  assert.equal(formatDuration(3661), "01:01:01");
});
