import { formatDuration } from "../utils/urlParser.js";

const TAG_RE = /<[^>]+>/g;
const ASS_TAG_RE = /\{\\[^}]+\}/g;
const TIME_RANGE_RE =
  /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function cleanLine(line) {
  return decodeEntities(line)
    .replace(TAG_RE, "")
    .replace(ASS_TAG_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

function toSeconds(hours, minutes, seconds, millis) {
  return (
    Number(hours || 0) * 3600 +
    Number(minutes || 0) * 60 +
    Number(seconds || 0) +
    Number(millis || 0) / 1000
  );
}

/**
 * Parse VTT, SRT, or XML/TTML/SRV3 captions into timed cues.
 * @param {string} content
 * @param {string} extension
 * @returns {Array<{ startSec: number, endSec: number, text: string }>}
 */
export function parseSubtitleCues(content, extension = ".vtt") {
  if (!content || typeof content !== "string") return [];
  const ext = extension.toLowerCase();

  if ([".xml", ".ttml", ".srv3", ".srv2", ".srv1"].includes(ext)) {
    const cues = [];
    // Matches <p t="1234" d="567">...</p> or <text start="1.23" dur="4.56">...</text>
    const tagRegex = /<(p|text)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let match;
    while ((match = tagRegex.exec(content)) !== null) {
      const attrs = match[2];
      const inner = cleanLine(match[3]);
      if (!inner) continue;

      let startSec = 0;
      let endSec = 0;
      const tMatch = attrs.match(/\bt="(\d+(?:\.\d+)?)"/);
      const dMatch = attrs.match(/\bd="(\d+(?:\.\d+)?)"/);
      const startMatch = attrs.match(/\bstart="(\d+(?:\.\d+)?)"/);
      const durMatch = attrs.match(/\bdur="(\d+(?:\.\d+)?)"/);

      if (tMatch) {
        startSec = Number(tMatch[1]) / 1000;
        endSec = startSec + (dMatch ? Number(dMatch[1]) / 1000 : 2);
      } else if (startMatch) {
        startSec = Number(startMatch[1]);
        endSec = startSec + (durMatch ? Number(durMatch[1]) : 2);
      }

      cues.push({ startSec, endSec, text: inner });
    }
    if (cues.length > 0) return deduplicateCues(cues);
  }

  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const cues = [];
  let currentStart = null;
  let currentEnd = null;
  let buffer = [];

  const flush = () => {
    if (currentStart !== null && buffer.length > 0) {
      const text = cleanLine(buffer.join(" "));
      if (text) {
        cues.push({ startSec: currentStart, endSec: currentEnd ?? currentStart, text });
      }
    }
    currentStart = null;
    currentEnd = null;
    buffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (
      trimmed.toUpperCase() === "WEBVTT" ||
      trimmed.startsWith("NOTE") ||
      trimmed.startsWith("Kind:") ||
      trimmed.startsWith("Language:")
    ) {
      continue;
    }

    const timeMatch = trimmed.match(TIME_RANGE_RE);
    if (timeMatch) {
      flush();
      currentStart = toSeconds(timeMatch[1], timeMatch[2], timeMatch[3], timeMatch[4]);
      currentEnd = toSeconds(timeMatch[5], timeMatch[6], timeMatch[7], timeMatch[8]);
      continue;
    }

    if (currentStart === null && /^\d+$/.test(trimmed)) {
      continue; // SRT cue index
    }

    if (currentStart !== null) {
      buffer.push(trimmed);
    } else {
      const cleaned = cleanLine(trimmed);
      if (cleaned) {
        cues.push({ startSec: 0, endSec: 0, text: cleaned });
      }
    }
  }
  flush();

  return deduplicateCues(cues);
}

function deduplicateCues(cues) {
  const result = [];
  let lastRawText = "";

  for (const cue of cues) {
    if (cue.text === lastRawText) {
      const prev = result[result.length - 1];
      if (prev) prev.endSec = Math.max(prev.endSec, cue.endSec);
      continue;
    }

    const prev = result[result.length - 1];
    if (!prev) {
      result.push({ ...cue });
      lastRawText = cue.text;
      continue;
    }

    // YouTube auto-captions often repeat the previous cue's text as a prefix
    if (lastRawText && cue.text.startsWith(lastRawText + " ")) {
      const remainder = cue.text.slice(lastRawText.length).trim();
      lastRawText = cue.text;
      if (remainder) {
        result.push({ startSec: cue.startSec, endSec: cue.endSec, text: remainder });
      }
      continue;
    }

    if (prev.text.endsWith(cue.text)) {
      lastRawText = cue.text;
      continue;
    }

    result.push({ ...cue });
    lastRawText = cue.text;
  }
  return result;
}

function formatParagraphs(cues) {
  if (!cues.length) return "";
  const paragraphs = [];
  let current = [];
  let charCount = 0;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const prev = cues[i - 1];
    const gap = prev ? cue.startSec - prev.endSec : 0;

    current.push(cue.text);
    charCount += cue.text.length + 1;

    const endsSentence = /[.!?]$/.test(cue.text);
    const shouldBreak =
      (gap >= 2.5 && charCount >= 120) ||
      (endsSentence && charCount >= 420) ||
      charCount >= 650;

    if (shouldBreak) {
      paragraphs.push(current.join(" ").trim());
      current = [];
      charCount = 0;
    }
  }

  if (current.length > 0) {
    paragraphs.push(current.join(" ").trim());
  }

  return paragraphs.join("\n\n");
}

/**
 * Organize timed cues into chapters/sections and clean Markdown.
 */
export function organizeTranscript({ cues, chapters = [], metadata = {} }) {
  const rawTranscript = cues.map((c) => c.text).join(" ").replace(/\s+/g, " ").trim();
  if (!rawTranscript) {
    return { rawTranscript: "", sections: [], cues: [], organizedTranscript: "" };
  }

  let sections = [];

  if (Array.isArray(chapters) && chapters.length > 0) {
    sections = chapters
      .map((ch, idx) => {
        const start = Number(ch.start_time ?? 0);
        const end = Number(ch.end_time ?? Infinity);
        const chapterCues = cues.filter((c) => c.startSec >= start && c.startSec < end);
        const text = formatParagraphs(chapterCues);
        if (!text) return null;
        return {
          heading: ch.title?.trim() || `Chapter ${idx + 1}`,
          startTime: formatDuration(start),
          endTime: Number.isFinite(end) ? formatDuration(end) : "",
          startSec: Math.max(0, Math.floor(start)),
          text
        };
      })
      .filter(Boolean);
  }

  if (sections.length === 0) {
    const SEGMENT_SECONDS = 120;
    const hasTimestamps = cues.some((c) => c.startSec > 0 || c.endSec > 0);

    if (!hasTimestamps) {
      sections = [
        {
          heading: "Transcript",
          startTime: "00:00",
          endTime: metadata.duration ? formatDuration(metadata.duration) : "",
          startSec: 0,
          text: formatParagraphs(cues)
        }
      ];
    } else {
      let bucketStart = 0;
      let bucket = [];
      let partIndex = 1;

      for (const cue of cues) {
        if (bucket.length > 0 && cue.startSec >= bucketStart + SEGMENT_SECONDS) {
          const endSec = bucket[bucket.length - 1].endSec || cue.startSec;
          sections.push({
            heading: `Part ${partIndex++}`,
            startTime: formatDuration(bucket[0].startSec),
            endTime: formatDuration(endSec),
            startSec: Math.max(0, Math.floor(bucket[0].startSec)),
            text: formatParagraphs(bucket)
          });
          bucketStart = cue.startSec;
          bucket = [];
        }
        if (bucket.length === 0) {
          bucketStart = cue.startSec;
        }
        bucket.push(cue);
      }

      if (bucket.length > 0) {
        const endSec = bucket[bucket.length - 1].endSec || metadata.duration || bucket[0].startSec;
        sections.push({
          heading: `Part ${partIndex}`,
          startTime: formatDuration(bucket[0].startSec),
          endTime: endSec ? formatDuration(endSec) : "",
          startSec: Math.max(0, Math.floor(bucket[0].startSec)),
          text: formatParagraphs(bucket)
        });
      }
    }
  }

  const organizedTranscript = renderMarkdownTranscript({ metadata, sections });
  return { rawTranscript, sections, cues, organizedTranscript };
}

function formatSubtitleTimestamp(sec, separator = ".") {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(millis).padStart(3, "0")}`;
}

export function renderSrt(cues = []) {
  return cues
    .map((c, idx) => {
      const start = formatSubtitleTimestamp(c.startSec, ",");
      const end = formatSubtitleTimestamp(Math.max(c.endSec || c.startSec + 2, c.startSec + 0.5), ",");
      return `${idx + 1}\n${start} --> ${end}\n${c.text}`;
    })
    .join("\n\n") + (cues.length ? "\n" : "");
}

export function renderVtt(cues = []) {
  const body = cues
    .map((c) => {
      const start = formatSubtitleTimestamp(c.startSec, ".");
      const end = formatSubtitleTimestamp(Math.max(c.endSec || c.startSec + 2, c.startSec + 0.5), ".");
      return `${start} --> ${end}\n${c.text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}${cues.length ? "\n" : ""}`;
}

export function renderMarkdownTranscript({ metadata = {}, sections = [], summary = "" }) {
  const lines = [];
  lines.push(`# ${metadata.title || "YouTube Transcript"}`);
  lines.push("");
  if (metadata.channel) lines.push(`- **Channel:** ${metadata.channel}`);
  if (metadata.url) lines.push(`- **Source:** ${metadata.url}`);
  if (metadata.duration) lines.push(`- **Duration:** ${formatDuration(metadata.duration)}`);
  if (metadata.language) lines.push(`- **Language:** ${metadata.language}`);
  lines.push("");

  if (summary) {
    lines.push("## Key Takeaways");
    lines.push("");
    lines.push(summary.trim());
    lines.push("");
  }

  for (const section of sections) {
    const timeLabel = section.endTime
      ? `[${section.startTime} - ${section.endTime}]`
      : `[${section.startTime}]`;
    lines.push(`## ${section.heading} ${timeLabel}`);
    lines.push("");
    lines.push(section.text);
    lines.push("");
  }

  return lines.join("\n").trim() + "\n";
}
