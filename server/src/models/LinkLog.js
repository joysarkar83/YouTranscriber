import mongoose from "mongoose";

const linkLogSchema = new mongoose.Schema(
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
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Job",
      index: true
    },
    sourceUrl: { type: String, required: true },
    sourceType: {
      type: String,
      enum: ["video", "playlist"],
      required: true
    },
    title: { type: String, default: "Untitled" },
    channel: { type: String, default: "" },
    videoCount: { type: Number, default: 0 },
    completedCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    languages: { type: [String], default: ["en"] },
    targetLanguage: { type: String, default: "en" },
    outputStyle: { type: String, default: "clean" },
    useAiOrganization: { type: Boolean, default: false },
    pinned: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["pending", "processing", "paused", "completed", "failed"],
      default: "pending"
    },
    completedAt: { type: Date, default: null },
    transcriptExpiresAt: { type: Date, default: null },
    transcriptExpired: { type: Boolean, default: false }
  },
  { timestamps: true }
);

export const LinkLog = mongoose.model("LinkLog", linkLogSchema);
