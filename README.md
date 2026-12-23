# YouTranscriber

A full-stack **MERN (MongoDB, Express, React, Node.js)** application that extracts, translates, and organizes transcripts from **single YouTube videos** and **YouTube playlists** into clean, timestamped study notes.

---

## Features

- **Single Video & Selective Playlist Support**: Auto-detects video or playlist URLs, lets you pick specific videos with runtime (`1.0x` / `1.5x` / `2.0x`) and token estimates, and supports pause, resume, and retry.
- **Translation & AI Organization**: Translates non-English captions (e.g., Hindi → English) via YouTube auto-translation or AI, with selectable styles (`Clean`, `Notes`, `Summary`, `Actions`) and grounded **Q&A** over single videos or entire playlists.
- **Cross-User Caching & 1-Hour TTL**: Transcripts are cached for 1 hour to avoid duplicate `yt-dlp` / LLM work, then automatically removed via MongoDB TTL indexes—unless **Pinned** (with multi-user reference counting).
- **Permanent Link History**: Keeps a per-user `LinkLog` of every submitted URL even after the 1-hour transcript expires, with one-click re-transcription.
- **Synced Player & Multi-Format Exports**: Embedded `youtube-nocookie.com` player synced to clickable timestamps, cross-video playlist search, and exports in `.md`, `.txt`, `.srt`, `.vtt`, and batch `.zip`.
- **BYOK (Bring Your Own Key)**: Users can supply a personal Gemini, Groq, or OpenAI API key stored strictly in browser `sessionStorage`.

---

## Architecture

```text
client/ (React 19 + Vite 6)
 ├── src/components/AuthGate.jsx         # Landing page + JWT Login / Register modal
 ├── src/components/TranscriptViewer.jsx # Organized/Markdown/Plain views, synced iframe, Q&A
 ├── src/App.jsx                         # Workspace, SSE listener, playlist picker, BYOK modal
 └── src/api/client.js                   # Authenticated fetch wrapper + SSE ticket client

server/ (Node.js ESM + Express 4 + Mongoose 8)
 ├── src/index.js                        # App boot, stuck-job recovery, 60s TTL sweep
 ├── src/middleware/
 │    ├── auth.js                        # JWT Bearer authentication
 │    └── rateLimit.js                   # Per-user sliding-window rate limiter
 ├── src/models/
 │    ├── User.js                        # User credentials (bcrypt passwordHash)
 │    ├── Job.js                         # Lightweight job queue + video refs + tokenUsage
 │    ├── Transcript.js                  # Normalized transcript cache + pinnedByJobIds + TTL
 │    └── LinkLog.js                     # Permanent per-user URL history
 ├── src/routes/
 │    ├── auth.js                        # /api/auth/register, /login, /me
 │    └── jobs.js                        # /api/discover, /jobs, /logs, /pin, /ask, /export, /events
 ├── src/services/
 │    ├── ytdlpService.js                # yt-dlp discovery, caption fetch, 429 & audio fallback
 │    ├── subtitleOrganizer.js           # VTT/SRT/TTML parser, chapters, SRT/VTT renderers
 │    ├── aiOrganizer.js                 # Gemini/Groq/OpenAI formatting, translation, top-K Q&A
 │    └── jobRunner.js                   # Background worker, SSE emitters, cache & TTL cleanup
 └── src/utils/
      ├── urlParser.js                   # YouTube URL validation & normalization
      ├── sseTickets.js                  # Short-lived single-use SSE tickets
      └── zip.js                         # Zero-dependency PKZIP archive builder
```

### Data & Lifecycle Flow
1. **Authentication**: Users sign in via JWT (`Authorization: Bearer <token>`). Live updates use `POST /api/jobs/:id/sse-ticket` to obtain a 30-second single-use ticket for `EventSource` (`GET /api/jobs/:id/events?ticket=...`).
2. **Deduplication & Storage**: Completed video transcripts live in the `Transcript` collection (preventing MongoDB's 16 MB BSON limit on large playlists) and are reused across users while valid.
3. **Retention & Pinning**: `Job` and `Transcript` documents expire 1 hour after completion unless pinned. `Transcript.pinnedByJobIds` tracks which jobs pin a shared transcript so unpinning or deleting one job never expires another user's pinned data.

---

## Prerequisites

- **Node.js 20+**
- **MongoDB** (MongoDB Atlas or local instance)
- **`yt-dlp`** installed on `PATH` (or configured via `YTDLP_PATH`)

---

## Setup & Running Locally

1. **Install dependencies**:
   ```powershell
   npm run install:all
   ```

2. **Configure environment variables**:
   ```powershell
   Copy-Item server\.env.example server\.env
   ```
   Fill in the **required** `MONGODB_URI` and `JWT_SECRET` in `server/.env` (and any optional AI keys).

3. **Start the backend & frontend** (in two terminals):
   ```powershell
   npm run dev:server
   ```
   ```powershell
   npm run dev:client
   ```
   Open **http://localhost:5173**.

---

## Tests & Build

- Run backend unit/integration tests:
  ```powershell
  npm test
  ```
- Build frontend for production:
  ```powershell
  npm run build
  ```
