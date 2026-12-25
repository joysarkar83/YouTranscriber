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

const videoSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true },
    title: { type: String, required: true },
    url: { type: String, required: true },
    order: { type: Number, required: true },
    duration: { type: Number, default: 0 },
    channel: { type: String, default: "" },
    thumbnail: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"],
      default: "pending"
    },
    transcriptId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Transcript",
      default: null
    },
    cached: { type: Boolean, default: false },
    language: { type: String, default: "" },
    method: { type: String, default: "" },
    // Kept optional for backwards-compatibility with existing jobs; new jobs store full text in Transcript
    rawTranscript: { type: String, default: "" },
    organizedTranscript: { type: String, default: "" },
    summary: { type: String, default: "" },
    sections: { type: [sectionSchema], default: [] },
    error: { type: String, default: "" },
    completedAt: { type: Date }
  },
  { _id: false }
);

const jobSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true
    },
    guestId: {
      type: String,
      default: null,
      index: true
    },
    sourceUrl: { type: String, required: true },
    sourceType: {
      type: String,
      enum: ["video", "playlist"],
      required: true
    },
    title: { type: String, default: "Untitled Job" },
    channel: { type: String, default: "" },
    languages: { type: [String], default: ["en", "en-US", "en-GB"] },
    targetLanguage: { type: String, default: "en" },
    outputStyle: {
      type: String,
      enum: ["clean", "notes", "summary", "actions"],
      default: "clean"
    },
    useAiOrganization: { type: Boolean, default: false },
    pinned: { type: Boolean, default: false },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 }
    },
    status: {
      type: String,
      enum: ["pending", "processing", "paused", "completed", "failed"],
      default: "pending"
    },
    completedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    videos: { type: [videoSchema], default: [] }
  },
  { timestamps: true }
);

jobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Job = mongoose.model("Job", jobSchema);
