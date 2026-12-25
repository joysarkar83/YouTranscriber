import { Router } from "express";
import mongoose from "mongoose";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { Job } from "../models/Job.js";
import { LinkLog } from "../models/LinkLog.js";
import { Transcript } from "../models/Transcript.js";
import { answerQuestionOverTranscript, isAiConfigured } from "../services/aiOrganizer.js";
import {
  cleanupExpiredTranscripts,
  isJobRunning,
  requestPauseJob,
  startJobInBackground,
  subscribeJobEvents,
  TRANSCRIPT_RETENTION_MS,
  updateTranscriptPinRef
} from "../services/jobRunner.js";
import { renderSrt, renderVtt } from "../services/subtitleOrganizer.js";
import { discoverSource, getYtDlpHealth } from "../services/ytdlpService.js";
import { consumeSseTicket, createSseTicket } from "../utils/sseTickets.js";
import { parseYouTubeUrl } from "../utils/urlParser.js";
import { buildZip } from "../utils/zip.js";

const router = Router();
const discoverLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30 });
const jobCreateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });

function getMaxPlaylistVideos() {
  const n = Number(process.env.MAX_PLAYLIST_VIDEOS);
  return Number.isFinite(n) && n > 0 ? n : 50;
}

function getOwnerFilter(req) {
  return req.user?.id ? { userId: req.user.id } : { guestId: req.guestId };
}

function getOwnerKey(req) {
  return req.user?.id ? `user:${req.user.id}` : `guest:${req.guestId}`;
}

function extractByok(req) {
  const key = req.headers["x-ai-key"] || req.body?.byok?.key;
  const provider = req.headers["x-ai-provider"] || req.body?.byok?.provider || "gemini";
  if (typeof key === "string" && key.trim()) {
    return { provider: String(provider).trim(), key: key.trim() };
  }
  return null;
}

function ensureDbConnected(res) {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      error: "Database is not connected. Configure MONGODB_URI in server/.env and restart the server."
    });
    return false;
  }
  return true;
}

async function hydrateJobVideos(jobDoc) {
  const obj = jobDoc.toObject ? jobDoc.toObject() : jobDoc;
  const transcriptIds = obj.videos.map((v) => v.transcriptId).filter(Boolean);
  if (transcriptIds.length === 0) {
    return obj;
  }

  const docs = await Transcript.find({ _id: { $in: transcriptIds } }).lean();
  const byId = new Map(docs.map((d) => [String(d._id), d]));

  obj.videos = obj.videos.map((v) => {
    const t = v.transcriptId ? byId.get(String(v.transcriptId)) : null;
    if (!t) return v;
    return {
      ...v,
      rawTranscript: t.rawTranscript,
      organizedTranscript: t.organizedTranscript,
      summary: t.summary,
      sections: t.sections,
      cues: t.cues
    };
  });
  return obj;
}

router.get("/health", async (_req, res) => {
  const ytdlp = await getYtDlpHealth();
  res.json({
    ok: true,
    dbConnected: mongoose.connection.readyState === 1,
    aiConfigured: isAiConfigured(),
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || "",
    ytdlp
  });
});

// Short-lived single-use SSE ticket endpoint
router.get("/jobs/:id/events", async (req, res) => {
  const ticket = String(req.query.ticket || "").trim();
  const session = consumeSseTicket(ticket, req.params.id);
  if (!session) {
    return res.status(401).json({ error: "Invalid or expired SSE ticket." });
  }

  if (!ensureDbConnected(res)) return;
  const ownerQuery = session.ownerKey.startsWith("user:")
    ? { userId: session.ownerKey.slice(5) }
    : { guestId: session.ownerKey.slice(6) };

  const job = await Job.findOne({ _id: req.params.id, ...ownerQuery }).select("_id");
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const unsubscribe = subscribeJobEvents(req.params.id, (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 20000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

router.use(optionalAuth);

router.post("/jobs/:id/sse-ticket", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) }).select("_id");
  if (!job) return res.status(404).json({ error: "Job not found." });
  const ticket = createSseTicket({ ownerKey: getOwnerKey(req), jobId: job._id });
  res.json({ ticket });
});

router.post("/discover", discoverLimiter, async (req, res) => {
  try {
    const { url, mode = "auto" } = req.body || {};
    const parsed = parseYouTubeUrl(url, mode);
    const discovered = await discoverSource(parsed);
    const totalDurationSec = discovered.videos.reduce((acc, v) => acc + (v.duration || 0), 0);
    res.json({
      parsed,
      totalDurationSec,
      ...discovered
    });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to discover YouTube source." });
  }
});

router.get("/logs", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    await cleanupExpiredTranscripts();
    const logs = await LinkLog.find(getOwnerFilter(req))
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/logs/:id", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const deleted = await LinkLog.findOneAndDelete({
      _id: req.params.id,
      ...getOwnerFilter(req)
    });
    if (!deleted) return res.status(404).json({ error: "Log entry not found." });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/jobs", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    await cleanupExpiredTranscripts();
    const jobs = await Job.find(getOwnerFilter(req))
      .sort({ createdAt: -1 })
      .limit(30)
      .select("-videos.rawTranscript -videos.organizedTranscript -videos.sections");
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/jobs", jobCreateLimiter, async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const owner = getOwnerFilter(req);
    const activeCount = await Job.countDocuments({
      ...owner,
      status: { $in: ["pending", "processing"] }
    });
    if (activeCount >= 2) {
      return res.status(429).json({
        error: "You already have 2 active jobs running. Wait for one to finish or pause it first."
      });
    }

    const {
      url,
      mode = "auto",
      languages = ["en", "en-US", "en-GB"],
      targetLanguage = "en",
      outputStyle = "clean",
      useAiOrganization = false,
      rangeStart,
      rangeEnd,
      selectedVideoIds,
      discovered
    } = req.body || {};

    const byok = extractByok(req);
    const parsed = parseYouTubeUrl(url, mode);
    const sourceData =
      discovered && Array.isArray(discovered.videos) && discovered.videos.length > 0
        ? discovered
        : await discoverSource(parsed);

    let selectedVideos = sourceData.videos;
    if (Array.isArray(selectedVideoIds) && selectedVideoIds.length > 0) {
      const idSet = new Set(selectedVideoIds);
      selectedVideos = selectedVideos.filter((v) => idSet.has(v.videoId));
    } else if (sourceData.sourceType === "playlist" && (rangeStart || rangeEnd)) {
      const startIdx = Math.max(1, Number(rangeStart) || 1);
      const endIdx = Math.min(selectedVideos.length, Number(rangeEnd) || selectedVideos.length);
      if (startIdx <= endIdx) {
        selectedVideos = selectedVideos.slice(startIdx - 1, endIdx);
      }
    }

    if (selectedVideos.length === 0) {
      return res.status(400).json({ error: "Select at least one video to transcribe." });
    }

    const maxVideos = getMaxPlaylistVideos();
    if (selectedVideos.length > maxVideos) {
      selectedVideos = selectedVideos.slice(0, maxVideos);
    }

    const chosenLanguages =
      Array.isArray(languages) && languages.length > 0 ? languages : ["en"];
    const validStyle = ["clean", "notes", "summary", "actions"].includes(outputStyle)
      ? outputStyle
      : "clean";

    const job = await Job.create({
      ...owner,
      sourceUrl: parsed.normalizedUrl,
      sourceType: sourceData.sourceType || parsed.type,
      title: sourceData.title || "YouTube Transcript",
      channel: sourceData.channel || "",
      languages: chosenLanguages,
      targetLanguage:
        typeof targetLanguage === "string" && targetLanguage.trim() ? targetLanguage.trim() : "en",
      outputStyle: validStyle,
      useAiOrganization: Boolean(useAiOrganization),
      status: "pending",
      videos: selectedVideos.map((v, idx) => ({
        videoId: v.videoId,
        title: v.title,
        url: v.url,
        order: v.order ?? idx + 1,
        duration: v.duration || 0,
        channel: v.channel || "",
        thumbnail: v.thumbnail || "",
        status: "pending"
      }))
    });

    await LinkLog.create({
      ...owner,
      jobId: job._id,
      sourceUrl: job.sourceUrl,
      sourceType: job.sourceType,
      title: job.title,
      channel: job.channel,
      videoCount: job.videos.length,
      languages: chosenLanguages,
      targetLanguage: job.targetLanguage,
      outputStyle: job.outputStyle,
      useAiOrganization: job.useAiOrganization,
      status: "pending"
    });

    startJobInBackground(job._id, { byok });
    res.status(201).json(job);
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not create transcription job." });
  }
});

router.get("/jobs/:id", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    await cleanupExpiredTranscripts();
    const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!job) {
      return res.status(404).json({
        error: "Transcript job not found or expired (transcripts are automatically removed 1 hour after completion)."
      });
    }
    const hydrated = await hydrateJobVideos(job);
    res.json({
      ...hydrated,
      isRunning: isJobRunning(job._id)
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Saving (Pinning) requires Google Sign-In
router.post("/jobs/:id/pin", requireAuth, async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const job = await Job.findOne({ _id: req.params.id, userId: req.user.id });
    if (!job) return res.status(404).json({ error: "Job not found." });

    const nextPinned = req.body?.pinned !== undefined ? Boolean(req.body.pinned) : !job.pinned;
    job.pinned = nextPinned;

    let nextExpiresAt = null;
    if (!nextPinned && job.status === "completed") {
      const base = job.completedAt ? new Date(job.completedAt).getTime() : Date.now();
      nextExpiresAt = new Date(Math.max(Date.now() + 5 * 60 * 1000, base + TRANSCRIPT_RETENTION_MS));
    }
    job.expiresAt = nextExpiresAt;
    await job.save();

    const transcriptIds = job.videos.map((v) => v.transcriptId).filter(Boolean);
    await updateTranscriptPinRef(transcriptIds, job._id, nextPinned, nextExpiresAt);

    await LinkLog.updateOne(
      { jobId: job._id },
      { $set: { pinned: nextPinned, transcriptExpiresAt: nextExpiresAt, transcriptExpired: false } }
    );

    const hydrated = await hydrateJobVideos(job);
    res.json(hydrated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/jobs/:id/ask", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const { question, videoId } = req.body || {};
    if (!question?.trim()) {
      return res.status(400).json({ error: "Please enter a question." });
    }

    const byok = extractByok(req);
    const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!job) return res.status(404).json({ error: "Job not found or expired." });

    const hydrated = await hydrateJobVideos(job);
    const completed = hydrated.videos.filter((v) => v.status === "completed");
    const items =
      videoId && videoId !== "all"
        ? completed.filter((v) => v.videoId === videoId)
        : completed;

    if (items.length === 0) {
      return res.status(400).json({ error: "No completed videos available to answer questions." });
    }

    const { answer, usage } = await answerQuestionOverTranscript({
      question: question.trim(),
      items,
      byok
    });

    if (usage?.totalTokens > 0) {
      job.tokenUsage = job.tokenUsage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
      job.tokenUsage.promptTokens += usage.promptTokens || 0;
      job.tokenUsage.completionTokens += usage.completionTokens || 0;
      job.tokenUsage.totalTokens += usage.totalTokens || 0;
      await job.save();
    }

    res.json({ answer, usage });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/jobs/:id/pause", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!job) return res.status(404).json({ error: "Job not found." });

    const requested = requestPauseJob(job._id);
    if (!requested && job.status === "processing") {
      job.status = "paused";
      await job.save();
    }
    res.json({ ok: true, pauseRequested: requested });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/jobs/:id/resume", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!job) return res.status(404).json({ error: "Job not found." });

    for (const v of job.videos) {
      if (v.status === "processing") v.status = "pending";
    }
    await job.save();
    startJobInBackground(job._id, { byok: extractByok(req) });
    res.json({ ok: true, job });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/jobs/:id/retry", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const job = await Job.findOne({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!job) return res.status(404).json({ error: "Job not found." });

    const { videoIds } = req.body || {};
    const targetSet = Array.isArray(videoIds) && videoIds.length > 0 ? new Set(videoIds) : null;

    for (const v of job.videos) {
      if (v.status === "failed" && (!targetSet || targetSet.has(v.videoId))) {
        v.status = "pending";
        v.error = "";
      }
    }
    await job.save();
    startJobInBackground(job._id, { byok: extractByok(req) });
    res.json({ ok: true, job });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Downloading (.md, .txt, .srt, .vtt, .zip) requires Google Sign-In
router.get("/jobs/:id/export", requireAuth, async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    const job = await Job.findOne({ _id: req.params.id, userId: req.user.id });
    if (!job) return res.status(404).json({ error: "Job not found or expired." });

    const hydrated = await hydrateJobVideos(job);
    const format = ["md", "txt", "srt", "vtt", "zip"].includes(req.query.format)
      ? req.query.format
      : "md";
    const videoId = req.query.videoId ? String(req.query.videoId) : null;

    const completed = [...hydrated.videos]
      .filter((v) => v.status === "completed" && (!videoId || v.videoId === videoId))
      .sort((a, b) => a.order - b.order);

    const baseTitle = videoId && completed[0] ? completed[0].title : job.title || "transcript";
    const safeTitle = baseTitle.replace(/[<>:"/\\|?*]+/g, "_").slice(0, 80);

    if (format === "zip") {
      const entries = completed.map((v) => {
        const cleanName = v.title.replace(/[<>:"/\\|?*]+/g, "_").slice(0, 80);
        const prefix = String(v.order).padStart(2, "0");
        return {
          name: `${prefix}_${cleanName}.md`,
          content: v.organizedTranscript || `# ${v.title}\n\n${v.rawTranscript}`
        };
      });
      const zipBuffer = buildZip(entries);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${safeTitle}.zip"`);
      return res.send(zipBuffer);
    }

    let content = "";
    if (format === "srt") {
      content = completed.map((v) => renderSrt(v.cues || [])).join("\n");
    } else if (format === "vtt") {
      content = completed.map((v) => renderVtt(v.cues || [])).join("\n");
    } else {
      content = completed
        .map((v) =>
          format === "txt"
            ? `${v.title}\n${v.url}\n\n${v.rawTranscript}`
            : v.organizedTranscript || `# ${v.title}\n\n${v.rawTranscript}`
        )
        .join("\n\n---\n\n");
    }

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeTitle}.${format}"`);
    res.send(content + (content.endsWith("\n") ? "" : "\n"));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/jobs/:id", async (req, res) => {
  if (!ensureDbConnected(res)) return;
  try {
    requestPauseJob(req.params.id);
    const deleted = await Job.findOneAndDelete({ _id: req.params.id, ...getOwnerFilter(req) });
    if (!deleted) return res.status(404).json({ error: "Job not found." });

    const transcriptIds = deleted.videos.map((v) => v.transcriptId).filter(Boolean);
    const fallbackExp = deleted.completedAt
      ? new Date(new Date(deleted.completedAt).getTime() + TRANSCRIPT_RETENTION_MS)
      : new Date(Date.now() + TRANSCRIPT_RETENTION_MS);
    await updateTranscriptPinRef(transcriptIds, deleted._id, false, fallbackExp);

    await LinkLog.updateOne({ jobId: deleted._id }, { $set: { transcriptExpired: true } });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
