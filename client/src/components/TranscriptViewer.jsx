import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileText,
  ListTree,
  Loader2,
  MessageSquare,
  PlaySquare,
  Search,
  Send,
  Sparkles
} from "lucide-react";
import { api } from "../api/client.js";

function formatSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  const h = Math.floor(m / 60);
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export default function TranscriptViewer({
  jobId,
  video,
  aiConfigured,
  isPlaylist,
  jumpStartSec
}) {
  const [viewMode, setViewMode] = useState("sections");
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState("");
  const [showPlayer, setShowPlayer] = useState(false);
  const [playerStart, setPlayerStart] = useState(0);

  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [qaScope, setQaScope] = useState("video");
  const [qaResult, setQaResult] = useState(null);
  const [qaError, setQaError] = useState("");

  useEffect(() => {
    if (typeof jumpStartSec === "number" && jumpStartSec >= 0) {
      setShowPlayer(true);
      setPlayerStart(jumpStartSec);
    }
  }, [jumpStartSec, video?.videoId]);

  const sections = useMemo(() => {
    if (!video) return [];
    const base =
      video.sections?.length > 0
        ? video.sections
        : [{ heading: "Transcript", startTime: "00:00", endTime: "", startSec: 0, text: video.rawTranscript }];
    if (!query.trim()) return base;
    const q = query.trim().toLowerCase();
    return base.filter(
      (s) => s.heading.toLowerCase().includes(q) || s.text.toLowerCase().includes(q)
    );
  }, [video, query]);

  if (!video) {
    return (
      <div className="empty-state">
        <FileText size={30} />
        <h3>Select a video</h3>
        <p>Choose any completed video to inspect its organized transcript.</p>
      </div>
    );
  }

  if (video.status === "pending" || video.status === "processing") {
    return (
      <div className="empty-state">
        <div className="spinner" />
        <p>
          {video.status === "processing"
            ? `Processing captions for "${video.title}"...`
            : `Queued: "${video.title}"`}
        </p>
      </div>
    );
  }

  if (video.status === "failed") {
    return (
      <div className="empty-state">
        <div className="error-banner">
          <strong>Failed:</strong> {video.error || "Could not retrieve captions."}
        </div>
      </div>
    );
  }

  const activeText =
    viewMode === "plain"
      ? video.rawTranscript
      : video.organizedTranscript || video.rawTranscript;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeText || "");
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!question.trim() || !jobId) return;
    setAsking(true);
    setQaError("");
    try {
      const targetId = isPlaylist && qaScope === "all" ? "all" : video.videoId;
      const res = await api.askJob(jobId, question.trim(), targetId);
      setQaResult({ question: question.trim(), answer: res.answer });
      setQuestion("");
    } catch (err) {
      setQaError(err.message);
    } finally {
      setAsking(false);
    }
  };

  const handleTimestampClick = (sec) => {
    setShowPlayer(true);
    setPlayerStart(Math.max(0, Math.floor(sec || 0)));
  };

  return (
    <div>
      <div className="viewer-top">
        <div>
          <h3 className="viewer-video-title">{video.title}</h3>
          <div className="mono-strip">
            {video.channel && <span className="mono-chip">{video.channel}</span>}
            {video.duration > 0 && <span className="mono-chip">{formatSec(video.duration)}</span>}
            {video.language && <span className="mono-chip cyan">{video.language}</span>}
            {video.cached && <span className="mono-chip emerald">CACHED</span>}
            {video.method === "captions+ai" && (
              <span className="mono-chip violet">
                <Sparkles size={11} style={{ marginRight: 4 }} />
                AI
              </span>
            )}
          </div>
        </div>

        <div className="job-actions-bar">
          <button
            className={`ghost-btn ${showPlayer ? "pinned" : ""}`}
            onClick={() => setShowPlayer((p) => !p)}
            type="button"
          >
            <PlaySquare size={14} /> {showPlayer ? "Hide Video" : "Watch"}
          </button>

          <div className="segmented-glass">
            <button
              className={viewMode === "sections" ? "active" : ""}
              onClick={() => setViewMode("sections")}
              type="button"
            >
              <ListTree size={13} /> Organized
            </button>
            <button
              className={viewMode === "markdown" ? "active" : ""}
              onClick={() => setViewMode("markdown")}
              type="button"
            >
              Markdown
            </button>
            <button
              className={viewMode === "plain" ? "active" : ""}
              onClick={() => setViewMode("plain")}
              type="button"
            >
              Plain
            </button>
          </div>

          <button className="ghost-btn" onClick={handleCopy} type="button">
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            className="ghost-btn"
            onClick={() => api.downloadExport(jobId, video.title, "srt", video.videoId)}
            type="button"
          >
            <Download size={13} /> .srt
          </button>
          <button
            className="ghost-btn"
            onClick={() => api.downloadExport(jobId, video.title, "vtt", video.videoId)}
            type="button"
          >
            <Download size={13} /> .vtt
          </button>
        </div>
      </div>

      {showPlayer && (
        <div className="player-frame">
          <iframe
            key={`${video.videoId}-${playerStart}`}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
              video.videoId
            )}?start=${playerStart}&autoplay=1`}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}

      {viewMode === "sections" && (
        <div className="viewer-toolbar">
          <div className="glass-search">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search inside video..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {aiConfigured && (
            <form onSubmit={handleAsk} className="glass-search" style={{ flex: 1.4 }}>
              <MessageSquare size={14} />
              <input
                type="text"
                placeholder="Ask this video or playlist..."
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              {isPlaylist && (
                <select
                  value={qaScope}
                  onChange={(e) => setQaScope(e.target.value)}
                  className="vanta-select"
                  style={{ padding: "3px 8px", fontSize: 11, borderRadius: 9999 }}
                  aria-label="Q&A Scope"
                >
                  <option value="video">This video</option>
                  <option value="all">Whole playlist</option>
                </select>
              )}
              <button
                type="submit"
                className="ghost-btn"
                style={{ padding: "4px 10px" }}
                disabled={asking || !question.trim()}
              >
                {asking ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
              </button>
            </form>
          )}
        </div>
      )}

      {qaError && <div className="error-banner">{qaError}</div>}

      {qaResult && (
        <div className="qa-answer-box">
          <div className="mono-label" style={{ color: "#c4b5fd", marginBottom: 6 }}>
            Q: {qaResult.question}
          </div>
          <div style={{ whiteSpace: "pre-wrap" }}>{qaResult.answer}</div>
        </div>
      )}

      {viewMode === "sections" ? (
        <div className="sections-stack">
          {video.summary && !query && (
            <div className="takeaways-callout">
              <h4>
                <Sparkles size={14} /> Key Takeaways
              </h4>
              <div className="section-prose">{video.summary}</div>
            </div>
          )}

          {sections.length === 0 ? (
            <p className="mono-label" style={{ padding: "16px 0" }}>
              No sections match "{query}".
            </p>
          ) : (
            sections.map((sec, idx) => (
              <section className="section-card" key={`${sec.heading}-${idx}`}>
                <div className="section-card-head">
                  <h4>{sec.heading}</h4>
                  <button
                    type="button"
                    className="ts-pill"
                    onClick={() => handleTimestampClick(sec.startSec)}
                    title="Jump player to this timestamp"
                  >
                    {sec.startTime}
                    {sec.endTime ? ` – ${sec.endTime}` : ""}
                  </button>
                </div>
                <div className="section-prose">{sec.text}</div>
              </section>
            ))
          )}
        </div>
      ) : (
        <pre className="raw-code-block">{activeText}</pre>
      )}
    </div>
  );
}
