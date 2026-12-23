import "dotenv/config";
import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import authRouter from "./routes/auth.js";
import jobsRouter from "./routes/jobs.js";
import { cleanupExpiredTranscripts, recoverStuckJobs } from "./services/jobRunner.js";

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const MONGODB_URI = process.env.MONGODB_URI?.trim();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use("/api/auth", authRouter);
app.use("/api", jobsRouter);

async function start() {
  if (!MONGODB_URI) {
    console.warn(
      "WARNING: MONGODB_URI is not set in server/.env. API will start, but database endpoints will return 503 until configured."
    );
  } else {
    try {
      await mongoose.connect(MONGODB_URI);
      console.log("Connected to MongoDB");
      await recoverStuckJobs().catch((err) =>
        console.error("Stuck job recovery error:", err.message)
      );
      await cleanupExpiredTranscripts().catch(() => {});
      setInterval(() => {
        cleanupExpiredTranscripts().catch((err) =>
          console.error("Cleanup interval error:", err.message)
        );
      }, 60 * 1000);
    } catch (err) {
      console.error("MongoDB connection error:", err.message);
    }
  }

  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

start();
