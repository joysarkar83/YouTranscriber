import { Job } from "../models/Job.js";
import { LinkLog } from "../models/LinkLog.js";
import { Transcript } from "../models/Transcript.js";
import { enhanceWithAi } from "./aiOrganizer.js";
import { fetchAndOrganizeVideo } from "./ytdlpService.js";

export const TRANSCRIPT_RETENTION_MS = 60 * 60 * 1000; // 1 hour

const activeJobs = new Map();
const jobListeners = new Map();

function getInterVideoDelayMs() {
  const sec = Number(process.env.YTDLP_SLEEP_INTERVAL);
  return Number.isFinite(sec) && sec >= 0 ? sec * 1000 : 2000;
}

function isTransientError(message) {
  const lower = message.toLowerCase();
  return ["429", "rate limit", "temporar", "timeout", "econnreset", "fetch failed"].some((term) =>
    lower.includes(term)
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isJobRunning(jobId) {
  return activeJobs.has(String(jobId));
}

export function subscribeJobEvents(jobId, listener) {
  const key = String(jobId);
  if (!jobListeners.has(key)) {
    jobListeners.set(key, new Set());
  }
  jobListeners.get(key).add(listener);
  return () => {
    const set = jobListeners.get(key);
    if (set) {
      set.delete(listener);
      if (set.size === 0) jobListeners.delete(key);
    }
  };
}

function emitJobUpdate(job) {
  const key = String(job._id);
  const set = jobListeners.get(key);
  if (!set) return;
  const payload = {
    _id: job._id,
    status: job.status,
    pinned: job.pinned,
    expiresAt: job.expiresAt,
    videos: job.videos.map((v) => ({
      videoId: v.videoId,
      title: v.title,
      order: v.order,
      status: v.status,
      cached: v.cached,
      language: v.language,
      method: v.method,
      error: v.error
    }))
  };
  for (const listener of set) {
    try {
      listener(payload);
    } catch {
      // Ignore closed stream listener
    }
  }
}

export function requestPauseJob(jobId) {
  const state = activeJobs.get(String(jobId));
  if (state) {
    state.stopRequested = true;
    return true;
  }
  return false;
}

async function syncLinkLog(job) {
  const completedCount = job.videos.filter((v) => v.status === "completed").length;
  const failedCount = job.videos.filter((v) => v.status === "failed").length;

  await LinkLog.findOneAndUpdate(
    { jobId: job._id },
    {
      $set: {
        status: job.status,
        videoCount: job.videos.length,
        completedCount,
        failedCount,
        pinned: Boolean(job.pinned),
        completedAt: job.completedAt || null,
        transcriptExpiresAt: job.expiresAt || null,
        transcriptExpired: false
      }
    }
  );
}

/**
 * Recover any jobs left in "processing" state after a server crash or restart.
 */
export async function recoverStuckJobs() {
  const stuck = await Job.find({ status: "processing" });
  for (const job of stuck) {
    for (const v of job.videos) {
      if (v.status === "processing") {
        v.status = "pending";
      }
    }
    job.status = "paused";
    await job.save();
    await syncLinkLog(job);
  }
}

export async function cleanupExpiredTranscripts() {
  const now = new Date();
  const expiredJobs = await Job.find({
    pinned: { $ne: true },
    expiresAt: { $ne: null, $lte: now }
  }).select("_id");

  if (expiredJobs.length > 0) {
    const ids = expiredJobs.map((j) => j._id);
    await Job.deleteMany({ _id: { $in: ids } });
    await LinkLog.updateMany(
      { jobId: { $in: ids } },
      { $set: { transcriptExpired: true } }
    );
  }

  await Transcript.deleteMany({
    pinned: { $ne: true },
    expiresAt: { $ne: null, $lte: now }
  });

  // Also mark any non-pinned logs whose expiresAt passed OR whose Job was already TTL-deleted by MongoDB
  await LinkLog.updateMany(
    {
      pinned: { $ne: true },
      transcriptExpired: false,
      transcriptExpiresAt: { $ne: null, $lte: now }
    },
    { $set: { transcriptExpired: true } }
  );

  const activeLogs = await LinkLog.find({
    pinned: { $ne: true },
    transcriptExpired: false,
    jobId: { $ne: null }
  }).select("_id jobId");

  if (activeLogs.length > 0) {
    const existingJobs = await Job.find({
      _id: { $in: activeLogs.map((l) => l.jobId) }
    }).select("_id");
    const existingSet = new Set(existingJobs.map((j) => String(j._id)));
    const orphanedLogIds = activeLogs
      .filter((l) => !existingSet.has(String(l.jobId)))
      .map((l) => l._id);
    if (orphanedLogIds.length > 0) {
      await LinkLog.updateMany(
        { _id: { $in: orphanedLogIds } },
        { $set: { transcriptExpired: true } }
      );
    }
  }
}

export async function updateTranscriptPinRef(transcriptIds, jobId, shouldPin, fallbackExpiresAt) {
  if (!transcriptIds?.length) return;
  if (shouldPin) {
    await Transcript.updateMany(
      { _id: { $in: transcriptIds } },
      {
        $addToSet: { pinnedByJobIds: jobId },
        $set: { pinned: true, expiresAt: null }
      }
    );
    return;
  }

  await Transcript.updateMany(
    { _id: { $in: transcriptIds } },
    { $pull: { pinnedByJobIds: jobId } }
  );
  // Only unpin and restore TTL on transcripts no longer pinned by ANY job
  await Transcript.updateMany(
    { _id: { $in: transcriptIds }, pinnedByJobIds: { $size: 0 } },
    { $set: { pinned: false, expiresAt: fallbackExpiresAt } }
  );
}

export function startJobInBackground(jobId, { maxRetries = 3, byok = null } = {}) {
  const key = String(jobId);
  if (activeJobs.has(key)) {
    return false;
  }

  const control = { stopRequested: false };
  activeJobs.set(key, control);

  runJobLoop(key, control, maxRetries, byok)
    .catch((err) => {
      console.error(`Job ${key} crashed:`, err);
    })
    .finally(() => {
      activeJobs.delete(key);
    });

  return true;
}

async function runJobLoop(jobId, control, maxRetries, byok) {
  const job = await Job.findById(jobId);
  if (!job) return;

  job.status = "processing";
  if (!job.pinned) job.expiresAt = null;
  await job.save();
  await syncLinkLog(job);
  emitJobUpdate(job);

  const orderedVideos = [...job.videos].sort((a, b) => a.order - b.order);
  const targetLang = job.targetLanguage || "en";
  const outputStyle = job.outputStyle || "clean";

  for (const video of orderedVideos) {
    if (control.stopRequested) {
      job.status = "paused";
      await job.save();
      await syncLinkLog(job);
      emitJobUpdate(job);
      return;
    }

    if (video.status === "completed" || video.status === "failed") {
      continue;
    }

    video.status = "processing";
    video.error = "";
    await job.save();
    emitJobUpdate(job);

    // 1. Check cross-user 1-hour Transcript cache first
    const cached = await Transcript.findOne({
      videoId: video.videoId,
      targetLanguage: targetLang,
      outputStyle,
      useAiOrganization: Boolean(job.useAiOrganization),
      $or: [{ pinned: true }, { expiresAt: { $gt: new Date() } }]
    }).sort({ createdAt: -1 });

    if (cached) {
      video.status = "completed";
      video.transcriptId = cached._id;
      video.cached = true;
      video.language = cached.language;
      video.method = cached.method;
      video.duration = cached.duration || video.duration;
      video.channel = cached.channel || video.channel;
      video.completedAt = new Date();
      await job.save();
      await syncLinkLog(job);
      emitJobUpdate(job);
      continue;
    }

    // 2. Otherwise fetch via yt-dlp / AI
    let attempts = 0;
    while (true) {
      try {
        const result = await fetchAndOrganizeVideo(video.url, job.languages, targetLang, byok);
        let finalData = {
          sections: result.sections,
          summary: "",
          organizedTranscript: result.organizedTranscript,
          method: "captions",
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
        };

        const needsTranslation =
          targetLang !== "auto" &&
          result.language &&
          !result.language.toLowerCase().startsWith(targetLang.toLowerCase()) &&
          !result.translatedToTarget;

        if (job.useAiOrganization || needsTranslation || outputStyle !== "clean") {
          finalData = await enhanceWithAi({
            metadata: result.metadata,
            sections: result.sections,
            organizedTranscript: result.organizedTranscript,
            targetLanguage: targetLang,
            outputStyle,
            byok
          });
        }

        if (finalData.usage?.totalTokens > 0) {
          job.tokenUsage = job.tokenUsage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
          job.tokenUsage.promptTokens += finalData.usage.promptTokens || 0;
          job.tokenUsage.completionTokens += finalData.usage.completionTokens || 0;
          job.tokenUsage.totalTokens += finalData.usage.totalTokens || 0;
        }

        const transcriptDoc = await Transcript.create({
          videoId: video.videoId,
          targetLanguage: targetLang,
          outputStyle,
          useAiOrganization: Boolean(job.useAiOrganization),
          title: result.metadata.title || video.title,
          channel: result.metadata.channel || video.channel,
          duration: result.metadata.duration || video.duration,
          language: result.language,
          method: finalData.method,
          rawTranscript: result.rawTranscript,
          organizedTranscript: finalData.organizedTranscript,
          summary: finalData.summary,
          sections: finalData.sections,
          cues: result.cues || [],
          pinned: Boolean(job.pinned),
          pinnedByJobIds: job.pinned ? [job._id] : [],
          expiresAt: job.pinned ? null : new Date(Date.now() + TRANSCRIPT_RETENTION_MS)
        });

        video.status = "completed";
        video.transcriptId = transcriptDoc._id;
        video.cached = false;
        video.language = result.language;
        video.method = finalData.method;
        video.duration = result.metadata.duration || video.duration;
        video.channel = result.metadata.channel || video.channel;
        video.completedAt = new Date();
        break;
      } catch (err) {
        const msg = err.message || "Transcription failed";
        if (isTransientError(msg) && attempts < maxRetries && !control.stopRequested) {
          const delayMs = msg.includes("429") ? 5000 * 2 ** attempts : 1500 * 2 ** attempts;
          await sleep(delayMs);
          attempts += 1;
          continue;
        }
        video.status = "failed";
        video.error = msg;
        break;
      }
    }

    await job.save();
    await syncLinkLog(job);
    emitJobUpdate(job);

    if (!control.stopRequested && orderedVideos.length > 1) {
      await sleep(getInterVideoDelayMs());
    }
  }

  const allFailed = job.videos.length > 0 && job.videos.every((v) => v.status === "failed");
  if (control.stopRequested) {
    job.status = "paused";
  } else if (allFailed) {
    job.status = "failed";
  } else {
    const completedAt = new Date();
    job.status = "completed";
    job.completedAt = completedAt;
    if (!job.pinned) {
      const expiresAt = new Date(completedAt.getTime() + TRANSCRIPT_RETENTION_MS);
      job.expiresAt = expiresAt;
      const transcriptIds = job.videos.map((v) => v.transcriptId).filter(Boolean);
      if (transcriptIds.length > 0) {
        await Transcript.updateMany(
          { _id: { $in: transcriptIds }, pinned: { $ne: true } },
          { $set: { expiresAt } }
        );
      }
    }
  }

  await job.save();
  await syncLinkLog(job);
  emitJobUpdate(job);
}
