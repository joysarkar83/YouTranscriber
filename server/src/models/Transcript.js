import mongoose from "mongoose";

const sectionSchema = new mongoose.Schema(
  {
    heading: { type: String, required: true },
    startTime: { type: String, default: "00:00" },
    endTime: { type: String, default: "" },
    startSec: { type: Number, default: 0 },
    text: { type: String, required: true }
  },
  { _id: false }
);

const cueSchema = new mongoose.Schema(
  {
    startSec: { type: Number, required: true },
    endSec: { type: Number, required: true },
    text: { type: String, required: true }
  },
  { _id: false }
);

const transcriptSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true, index: true },
    targetLanguage: { type: String, default: "en" },
    outputStyle: {
      type: String,
      enum: ["clean", "notes", "summary", "actions"],
      default: "clean"
    },
    useAiOrganization: { type: Boolean, default: false },
    title: { type: String, default: "" },
    channel: { type: String, default: "" },
    duration: { type: Number, default: 0 },
    language: { type: String, default: "" },
    method: { type: String, default: "captions" },
    rawTranscript: { type: String, default: "" },
    organizedTranscript: { type: String, default: "" },
    summary: { type: String, default: "" },
    sections: { type: [sectionSchema], default: [] },
    cues: { type: [cueSchema], default: [] },
    pinned: { type: Boolean, default: false },
    pinnedByJobIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Job" }],
      default: []
    },
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true }
);

transcriptSchema.index(
  { videoId: 1, targetLanguage: 1, outputStyle: 1, useAiOrganization: 1 },
  { name: "transcript_cache_lookup" }
);
transcriptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Transcript = mongoose.model("Transcript", transcriptSchema);
