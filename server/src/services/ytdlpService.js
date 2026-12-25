import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getLanguageLabel } from "./aiOrganizer.js";
import { organizeTranscript, parseSubtitleCues } from "./subtitleOrganizer.js";

const execFileAsync = promisify(execFile);

function getYtDlpBin() {
  return process.env.YTDLP_PATH?.trim() || "yt-dlp";
}

function getCommonYtDlpArgs() {
  const args = [];
  const cookiesFile = process.env.YTDLP_COOKIES_FILE?.trim();
  const cookiesBrowser = process.env.YTDLP_COOKIES_FROM_BROWSER?.trim();
  const jsRuntime = process.env.YTDLP_JS_RUNTIME?.trim();
  const proxy = process.env.YTDLP_PROXY?.trim();

  if (cookiesFile) args.push("--cookies", cookiesFile);
  else if (cookiesBrowser) args.push("--cookies-from-browser", cookiesBrowser);

  if (jsRuntime) args.push("--js-runtimes", jsRuntime);
  if (proxy) {
    const proxies = proxy.split(",").map((p) => p.trim()).filter(Boolean);
    if (proxies.length > 0) {
      const chosen = proxies[Math.floor(Math.random() * proxies.length)];
      args.push("--proxy", chosen);
    }
  }
  return args;
}

export function classifyYtDlpError(message = "") {
  const lower = String(message).toLowerCase();
  if (lower.includes("sign in to confirm") || lower.includes("not a bot")) {
    return "YouTube bot check triggered on this server IP. Add YTDLP_COOKIES_FILE in Render Secret Files.";
  }
  if (lower.includes("429") || lower.includes("too many requests")) {
    return "YouTube rate limit (HTTP 429). Wait a couple of minutes or increase YTDLP_SLEEP_INTERVAL.";
  }
  if (lower.includes("private video")) {
    return "This video is private.";
  }
  if (lower.includes("video unavailable")) {
    return "Video unavailable from this server IP (often geo-blocked or datacenter-restricted by YouTube; try YTDLP_COOKIES_FILE).";
  }
  return message;
}

let cachedYtDlpHealth = null;

export async function getYtDlpHealth() {
  if (cachedYtDlpHealth?.available) {
    return cachedYtDlpHealth;
  }
  try {
    const { stdout } = await execFileAsync(getYtDlpBin(), ["--version"], {
      timeout: 5000
    });
    cachedYtDlpHealth = { available: true, version: stdout.trim() };
    return cachedYtDlpHealth;
  } catch (err) {
    return { available: false, version: "", error: err.message };
  }
}

async function runYtDlp(args, timeoutMs = 45000) {
  const common = getCommonYtDlpArgs();
  try {
    const { stdout } = await execFileAsync(getYtDlpBin(), [...common, ...args], {
      timeout: timeoutMs,
      maxBuffer: 25 * 1024 * 1024
    });
    return stdout;
  } catch (err) {
    const msg = err.stderr?.trim() || err.message || "yt-dlp failed";
    const lower = msg.toLowerCase();
    // Retry once with alternate YouTube player clients when datacenter IPs get blocked/unavailable
    if (
      !common.includes("--cookies") &&
      (lower.includes("unavailable") || lower.includes("not a bot") || lower.includes("sign in to confirm"))
    ) {
      try {
        const { stdout } = await execFileAsync(
          getYtDlpBin(),
          [...common, "--extractor-args", "youtube:player_client=tv,web_embedded", ...args],
          { timeout: timeoutMs, maxBuffer: 25 * 1024 * 1024 }
        );
        return stdout;
      } catch (retryErr) {
        const retryMsg = retryErr.stderr?.trim() || retryErr.message || msg;
        throw new Error(classifyYtDlpError(retryMsg));
      }
    }
    throw new Error(classifyYtDlpError(msg));
  }
}

function pickCaptionTrack(info, languages) {
  const requested = info?.requested_subtitles || {};
  for (const lang of languages) {
    if (requested[lang]?.url) {
      return { lang, entry: requested[lang] };
    }
  }

  const reqKeys = Object.keys(requested);
  for (const lang of languages) {
    const prefix = lang.split("-")[0].toLowerCase();
    const matchKey = reqKeys.find(
      (k) => k.toLowerCase().startsWith(prefix) && requested[k]?.url
    );
    if (matchKey) {
      return { lang: matchKey, entry: requested[matchKey] };
    }
  }

  if (reqKeys.length > 0 && requested[reqKeys[0]]?.url) {
    return { lang: reqKeys[0], entry: requested[reqKeys[0]] };
  }

  // Fallback: inspect info.subtitles (manual) then info.automatic_captions
  const sources = [info?.subtitles || {}, info?.automatic_captions || {}];
  const preferredExts = ["vtt", "srv3", "ttml", "srt"];

  for (const source of sources) {
    const availKeys = Object.keys(source);
    if (availKeys.length === 0) continue;

    let chosenKey = null;
    for (const lang of languages) {
      const prefix = lang.split("-")[0].toLowerCase();
      chosenKey =
        availKeys.find((k) => k.toLowerCase() === lang.toLowerCase()) ||
        availKeys.find((k) => k.toLowerCase().startsWith(prefix));
      if (chosenKey) break;
    }
    if (!chosenKey) chosenKey = availKeys[0];

    const tracks = Array.isArray(source[chosenKey]) ? source[chosenKey] : [];
    const track =
      preferredExts.map((ext) => tracks.find((t) => t.ext === ext && t.url)).find(Boolean) ||
      tracks.find((t) => t.url);

    if (track) {
      return { lang: chosenKey, entry: track };
    }
  }

  return null;
}

async function transcribeAudioWithCloudAI(videoUrl, metadata, targetLanguage = "en", byok = null) {
  const customKey = byok?.key?.trim();
  const customProvider = (byok?.provider || "").toLowerCase();
  const geminiKey =
    customKey && customProvider === "gemini" ? customKey : process.env.GEMINI_API_KEY?.trim();
  const groqKey =
    customKey && customProvider === "groq" ? customKey : process.env.GROQ_API_KEY?.trim();
  const openaiKey =
    customKey && customProvider === "openai" ? customKey : process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !groqKey && !openaiKey) {
    return null;
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-audio-"));
  const outTemplate = path.join(tempDir, "audio.%(ext)s");
  const targetLabel = getLanguageLabel(targetLanguage);
  const translateToEnglish = targetLanguage && targetLanguage.toLowerCase() === "en";

  try {
    await runYtDlp(
      [
        "-f",
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
        "--no-playlist",
        "--no-warnings",
        "-o",
        outTemplate,
        videoUrl
      ],
      120000
    );

    const files = await fs.readdir(tempDir);
    if (files.length === 0) {
      throw new Error("Audio download produced no file.");
    }
    const audioPath = path.join(tempDir, files[0]);
    const audioBuffer = await fs.readFile(audioPath);
    const ext = path.extname(audioPath).toLowerCase();
    const mimeType =
      ext === ".m4a" ? "audio/mp4" : ext === ".webm" ? "audio/webm" : "audio/mpeg";

    let rawText = "";

    if (groqKey || openaiKey) {
      const form = new FormData();
      form.append("file", new Blob([audioBuffer], { type: mimeType }), files[0]);
      form.append("model", groqKey ? "whisper-large-v3-turbo" : "whisper-1");
      const action = translateToEnglish ? "translations" : "transcriptions";
      const endpoint = groqKey
        ? `https://api.groq.com/openai/v1/audio/${action}`
        : `https://api.openai.com/v1/audio/${action}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${groqKey || openaiKey}` },
        body: form
      });
      if (!res.ok) {
        throw new Error(`${groqKey ? "Groq" : "OpenAI"} audio transcription failed (${res.status})`);
      }
      const data = await res.json();
      rawText = data.text || "";
    } else if (geminiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const promptText = targetLabel
        ? `Transcribe and translate the spoken audio into ${targetLabel} as clean, punctuated paragraphs. Return only the ${targetLabel} transcript text.`
        : "Transcribe the spoken audio accurately into clean, punctuated paragraphs. Return only the transcript text.";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: promptText },
                {
                  inlineData: {
                    mimeType,
                    data: audioBuffer.toString("base64")
                  }
                }
              ]
            }
          ]
        })
      });
      if (!res.ok) throw new Error(`Gemini audio transcription failed (${res.status})`);
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    }

    if (!rawText.trim()) {
      return null;
    }

    const cues = [{ startSec: 0, endSec: metadata.duration || 0, text: rawText.trim() }];
    const organized = organizeTranscript({ cues, chapters: [], metadata });
    return {
      ...organized,
      metadata,
      language: translateToEnglish ? "en" : "auto-transcribed",
      translatedToTarget: true
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Discover metadata and video list for either a single YouTube video or a playlist.
 * @param {{ type: "video" | "playlist", normalizedUrl: string }} parsed
 */
export async function discoverSource(parsed) {
  if (parsed.type === "video") {
    const raw = await runYtDlp([
      "--dump-single-json",
      "--skip-download",
      "--no-playlist",
      "--no-warnings",
      parsed.normalizedUrl
    ]);
    const info = JSON.parse(raw);
    if (!info?.id) {
      throw new Error("Could not retrieve video metadata.");
    }
    const video = {
      videoId: info.id,
      title: info.title || info.id,
      url: `https://www.youtube.com/watch?v=${info.id}`,
      order: 1,
      duration: Number(info.duration || 0),
      channel: info.channel || info.uploader || "",
      thumbnail: info.thumbnail || ""
    };
    return {
      sourceType: "video",
      title: video.title,
      channel: video.channel,
      videos: [video]
    };
  }

  const raw = await runYtDlp([
    "--flat-playlist",
    "--dump-single-json",
    "--skip-download",
    "--ignore-errors",
    "--no-warnings",
    parsed.normalizedUrl
  ]);
  const info = JSON.parse(raw);
  const entries = Array.isArray(info?.entries) ? info.entries : [];
  const videos = entries
    .filter((item) => item && item.id)
    .map((item, idx) => ({
      videoId: item.id,
      title: item.title || item.id,
      url: `https://www.youtube.com/watch?v=${item.id}`,
      order: idx + 1,
      duration: Number(item.duration || 0),
      channel: item.channel || item.uploader || info.channel || info.uploader || "",
      thumbnail:
        item.thumbnails?.[0]?.url ||
        `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`
    }));

  if (videos.length === 0) {
    throw new Error("No available videos were found in this playlist.");
  }

  return {
    sourceType: "playlist",
    title: info.title || "YouTube Playlist",
    channel: info.channel || info.uploader || "",
    videos
  };
}

/**
 * Fetch captions (or fall back to cloud AI audio transcription if configured) and organize transcript.
 * @param {string} videoUrl
 * @param {string[]} languages
 */
export async function fetchAndOrganizeVideo(
  videoUrl,
  languages = ["en", "en-US", "en-GB"],
  targetLanguage = "en",
  byok = null
) {
  const baseLangs = languages.length > 0 ? languages : ["en"];
  const searchLangs =
    targetLanguage && targetLanguage !== "auto" && !baseLangs.includes(targetLanguage)
      ? [targetLanguage, ...baseLangs]
      : baseLangs;

  const expandedLangs = [];
  for (const l of searchLangs) {
    expandedLangs.push(l);
    const base = l.split("-")[0];
    if (base && !expandedLangs.includes(`${base}.*`)) {
      expandedLangs.push(`${base}.*`);
    }
  }

  const raw = await runYtDlp([
    "--dump-single-json",
    "--skip-download",
    "--no-playlist",
    "--write-subs",
    "--write-auto-subs",
    "--sub-langs",
    expandedLangs.join(","),
    "--no-warnings",
    videoUrl
  ]);

  const info = JSON.parse(raw);
  const metadata = {
    title: info.title || info.id,
    channel: info.channel || info.uploader || "",
    url: `https://www.youtube.com/watch?v=${info.id}`,
    duration: Number(info.duration || 0),
    language: ""
  };

  const chosen = pickCaptionTrack(info, searchLangs);

  if (!chosen?.entry?.url) {
    const audioResult = await transcribeAudioWithCloudAI(videoUrl, metadata, targetLanguage, byok);
    if (audioResult) {
      return audioResult;
    }
    throw new Error(
      "No accessible manual or automatic captions were found for this video. (Set GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in server/.env to enable audio transcription fallback.)"
    );
  }

  let payload = "";
  let ext = ".vtt";
  let translatedToTarget = false;

  const needsTranslate =
    targetLanguage &&
    targetLanguage !== "auto" &&
    !chosen.lang.toLowerCase().startsWith(targetLanguage.toLowerCase());

  let fetchUrl = chosen.entry.url;
  if (needsTranslate && fetchUrl.includes("youtube.com/api/timedtext")) {
    const u = new URL(fetchUrl);
    u.searchParams.set("tlang", targetLanguage);
    const tRes = await fetch(u.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9"
      },
      signal: AbortSignal.timeout(30000)
    }).catch(() => null);
    if (tRes?.ok) {
      const tText = await tRes.text();
      if (tText.trim()) {
        payload = tText;
        ext = chosen.entry.ext ? `.${chosen.entry.ext.replace(/^\./, "")}` : ".vtt";
        translatedToTarget = true;
      }
    }
  }

  if (!payload) {
    const response = await fetch(fetchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9"
      },
      signal: AbortSignal.timeout(30000)
    });

    if (response.ok) {
      payload = await response.text();
      ext = chosen.entry.ext ? `.${chosen.entry.ext.replace(/^\./, "")}` : ".vtt";
    } else if (response.status === 429) {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-sub-"));
      try {
        await runYtDlp(
          [
            "--skip-download",
            "--no-playlist",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            chosen.lang,
            "--sub-format",
            "vtt/srv3/ttml/srt/best",
            "--sleep-requests",
            "2",
            "--no-warnings",
            "-o",
            path.join(tempDir, "caption"),
            videoUrl
          ],
          45000
        ).catch(() => {});

        const files = await fs.readdir(tempDir);
        const subFile = files.find((f) => /\.(vtt|srv3|ttml|srt|xml)$/i.test(f));
        if (subFile) {
          payload = await fs.readFile(path.join(tempDir, subFile), "utf-8");
          ext = path.extname(subFile).toLowerCase();
        }
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }

      if (!payload) {
        const audioResult = await transcribeAudioWithCloudAI(
          videoUrl,
          metadata,
          targetLanguage,
          byok
        ).catch(() => null);
        if (audioResult) {
          return audioResult;
        }
        throw new Error(
          "Caption download failed with HTTP 429 (YouTube rate limit). Wait a minute and retry."
        );
      }
    } else {
      throw new Error(`Caption download failed with HTTP ${response.status}.`);
    }
  }

  const cues = parseSubtitleCues(payload, ext);

  if (cues.length === 0) {
    throw new Error("Caption track was empty after parsing.");
  }

  const finalLang = translatedToTarget ? `${chosen.lang} -> ${targetLanguage}` : chosen.lang;
  metadata.language = finalLang;

  const organized = organizeTranscript({
    cues,
    chapters: info.chapters || [],
    metadata
  });

  return {
    ...organized,
    metadata,
    language: finalLang,
    translatedToTarget
  };
}
