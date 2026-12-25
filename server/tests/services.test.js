import assert from "node:assert/strict";
import test from "node:test";
import { clearRateLimits, createRateLimiter } from "../src/middleware/rateLimit.js";
import { getLanguageLabel } from "../src/services/aiOrganizer.js";
import { renderSrt, renderVtt } from "../src/services/subtitleOrganizer.js";
import { classifyYtDlpError } from "../src/services/ytdlpService.js";

test("renderSrt and renderVtt format cues into valid subtitle files", () => {
  const cues = [
    { startSec: 0, endSec: 2.5, text: "Hello world" },
    { startSec: 65.125, endSec: 68.5, text: "Second line" }
  ];

  const srt = renderSrt(cues);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:02,500\nHello world/);
  assert.match(srt, /2\n00:01:05,125 --> 00:01:08,500\nSecond line/);

  const vtt = renderVtt(cues);
  assert.match(vtt, /^WEBVTT\n\n00:00:00\.000 --> 00:00:02\.500\nHello world/);
});

test("classifyYtDlpError maps bot checks and rate limits to actionable messages", () => {
  assert.match(
    classifyYtDlpError("ERROR: Sign in to confirm you're not a bot"),
    /bot check/i
  );
  assert.match(
    classifyYtDlpError("HTTP Error 429: Too Many Requests"),
    /rate limit/i
  );
  assert.match(
    classifyYtDlpError("Private video"),
    /private/i
  );
  assert.match(
    classifyYtDlpError("Video unavailable"),
    /unavailable/i
  );
});

test("createRateLimiter blocks requests exceeding max within window", () => {
  clearRateLimits();
  const limiter = createRateLimiter({ windowMs: 60000, max: 2 });
  const req = { user: { id: "user-1" } };

  let nextCalls = 0;
  const next = () => {
    nextCalls += 1;
  };
  let statusCode = 200;
  const res = {
    status(code) {
      statusCode = code;
      return { json() {} };
    }
  };

  limiter(req, res, next);
  limiter(req, res, next);
  assert.equal(nextCalls, 2);
  assert.equal(statusCode, 200);

  limiter(req, res, next);
  assert.equal(nextCalls, 2);
  assert.equal(statusCode, 429);
});

test("getLanguageLabel resolves common language codes", () => {
  assert.equal(getLanguageLabel("en"), "English");
  assert.equal(getLanguageLabel("hi"), "Hindi");
  assert.equal(getLanguageLabel("auto"), "");
});
