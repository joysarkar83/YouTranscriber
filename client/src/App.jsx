import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  KeyRound,
  ListChecks,
  Loader2,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X
} from "lucide-react";
import { api, getByok, getToken, setByok, setToken } from "./api/client.js";
import AuthGate from "./components/AuthGate.jsx";
import LandingPage from "./components/LandingPage.jsx";
import TranscriptViewer from "./components/TranscriptViewer.jsx";

const OUTPUT_LANGUAGE_OPTIONS = [
  { code: "en", label: "English" },
  { code: "auto", label: "Original Language" },
  { code: "hi", label: "Hindi" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "bn", label: "Bengali" }
];

const AI_STYLES = [
  { value: "off", label: "Off" },
  { value: "clean", label: "Clean" },
  { value: "notes", label: "Notes" },
  { value: "summary", label: "Summary" },
  { value: "actions", label: "Actions" }
];

const DEFAULT_SOURCE_LANGS = ["en", "en-US", "en-GB", "hi", "ta", "te", "bn", "es", "fr", "de"];

function formatRemaining(expiresAt, nowMs, pinned) {
  if (pinned) return "PINNED";
  if (!expiresAt) return "";
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (diffMs <= 0) return "EXPIRED";
  const mins = Math.ceil(diffMs / 60000);
  return mins >= 60 ? "1H TTL" : `${mins}M TTL`;
}

function formatRuntime(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function StatusDot({ status }) {
  if (status === "completed") return <span className="dot-emerald" />;
  if (status === "processing") return <span className="dot-cyan dot-pulse" />;
  if (status === "paused") return <span className="dot-amber" />;
  if (status === "failed") return <span className="dot-rose" />;
  return <span className="dot-amber" style={{ opacity: 0.45 }} />;
}

export default function App() {
  const [health, setHealth] = useState({ dbConnected: true, aiConfigured: false, googleClientId: "" });
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [view, setView] = useState("landing");
  const [authModal, setAuthModal] = useState({ open: false, reason: "" });

  const [byokState, setByokState] = useState(() => getByok() || { provider: "gemini", key: "" });
  const [showByok, setShowByok] = useState(false);

  const [url, setUrl] = useState("");
  const [targetLanguage, setTargetLanguage] = useState("en");
  const [aiMode, setAiMode] = useState("off");

  const [discovering, setDiscovering] = useState(false);
  const [playlistPicker, setPlaylistPicker] = useState(null);
  const [pickedIds, setPickedIds] = useState(new Set());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const [sidebarTab, setSidebarTab] = useState("active");
  const [jobs, setJobs] = useState([]);
  const [logs, setLogs] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [selectedVideoId, setSelectedVideoId] = useState(null);
  const [jumpStartSec, setJumpStartSec] = useState(null);
  const [playlistQuery, setPlaylistQuery] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const urlInputRef = useRef(null);

  const userInitials = useMemo(() => {
    const parts = String(user?.name || "U").trim().split(/\s+/);
    return parts
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("");
  }, [user?.name]);

  const isPlaylistInput = useMemo(() => url.includes("list="), [url]);
  const aiReady = Boolean(health.aiConfigured || byokState.key?.trim());

  const loadData = async () => {
    try {
      const [jobList, logList] = await Promise.all([api.listJobs(), api.listLogs()]);
      setJobs(jobList);
      setLogs(logList);
    } catch (err) {
      if (err.status === 401) {
        handleLogout();
      } else {
        setError(err.message);
      }
    }
  };

  useEffect(() => {
    async function init() {
      try {
        const h = await api.health();
        setHealth(h);
        if (h.aiConfigured || getByok()?.key) setAiMode("clean");
        if (h.dbConnected && getToken()) {
          const me = await api.me();
          setUser(me.user);
          setView("workspace");
        }
      } catch {
        setToken("");
        setUser(null);
      } finally {
        setAuthChecking(false);
      }
    }
    init();
  }, []);

  useEffect(() => {
    if (!authChecking && health.dbConnected) {
      loadData();
    }
  }, [user, authChecking, health.dbConnected]);

  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
      if (health.dbConnected) loadData();
    }, 30000);
    return () => clearInterval(interval);
  }, [user, health.dbConnected]);

  useEffect(() => {
    if (!activeJob?._id) return;
    if (!["pending", "processing"].includes(activeJob.status)) return;

    let es = null;
    let cancelled = false;

    api
      .getSseTicket(activeJob._id)
      .then(({ ticket }) => {
        if (cancelled) return;
        es = new EventSource(api.eventsUrl(activeJob._id, ticket));
        es.onmessage = async (event) => {
          try {
            const payload = JSON.parse(event.data);
            const anyNewlyDone = payload.videos?.some((pv) => {
              const old = activeJob.videos?.find((ov) => ov.videoId === pv.videoId);
              return pv.status === "completed" && old?.status !== "completed";
            });

            if (anyNewlyDone || ["completed", "failed", "paused"].includes(payload.status)) {
              const full = await api.getJob(activeJob._id);
              setActiveJob(full);
              loadData();
            } else {
              setActiveJob((prev) =>
                prev && prev._id === payload._id
                  ? {
                      ...prev,
                      status: payload.status,
                      expiresAt: payload.expiresAt,
                      videos: prev.videos.map((v) => {
                        const u = payload.videos?.find((pv) => pv.videoId === v.videoId);
                        return u ? { ...v, ...u } : v;
                      })
                    }
                  : prev
              );
            }
          } catch {
            // Ignore parse errors
          }
        };
        es.onerror = () => es?.close();
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [activeJob?._id, activeJob?.status]);

  const handleLogout = () => {
    setToken("");
    setUser(null);
    setJobs([]);
    setLogs([]);
    setActiveJob(null);
    setSelectedVideoId(null);
    setError("");
  };

  const handleSaveByok = (e) => {
    e.preventDefault();
    setByok(byokState);
    if (byokState.key?.trim() && aiMode === "off") setAiMode("clean");
    setShowByok(false);
  };

  const handlePickPlaylist = async () => {
    setError("");
    setDiscovering(true);
    try {
      const data = await api.discover(url, "playlist");
      setPlaylistPicker(data);
      setPickedIds(new Set(data.videos.map((v) => v.videoId)));
    } catch (err) {
      setError(err.message);
    } finally {
      setDiscovering(false);
    }
  };

  const togglePickedVideo = (videoId) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  };

  const pickedStats = useMemo(() => {
    if (!playlistPicker) return { count: 0, sec: 0, estTokens: 0 };
    const selected = playlistPicker.videos.filter((v) => pickedIds.has(v.videoId));
    const sec = selected.reduce((sum, v) => sum + (v.duration || 0), 0);
    const estTokens = Math.round((sec / 60) * 200);
    return { count: selected.length, sec, estTokens };
  }, [playlistPicker, pickedIds]);

  const handleStartJob = async (e, overridePayload = null) => {
    if (e) e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const useAiOrganization = aiReady && aiMode !== "off";
      const outputStyle = useAiOrganization ? aiMode : "clean";

      const payload = overridePayload || {
        url,
        mode: "auto",
        languages: DEFAULT_SOURCE_LANGS,
        targetLanguage,
        outputStyle,
        useAiOrganization,
        ...(playlistPicker
          ? {
              discovered: playlistPicker,
              selectedVideoIds: [...pickedIds]
            }
          : {})
      };

      const job = await api.createJob(payload);
      setActiveJob(job);
      setSelectedVideoId(job.videos[0]?.videoId || null);
      setJumpStartSec(null);
      setPlaylistQuery("");
      setSidebarTab("active");
      if (!overridePayload) {
        setUrl("");
        setPlaylistPicker(null);
      }
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectJob = async (jobId) => {
    setError("");
    setJumpStartSec(null);
    setPlaylistQuery("");
    try {
      const full = await api.getJob(jobId);
      setActiveJob(full);
      const firstCompleted = full.videos.find((v) => v.status === "completed");
      setSelectedVideoId((firstCompleted || full.videos[0])?.videoId || null);
    } catch (err) {
      setError(err.message);
      if (err.status === 404) {
        setActiveJob(null);
        loadData();
      }
    }
  };

  const handleTogglePin = async () => {
    if (!activeJob?._id) return;
    if (!user) {
      setAuthModal({
        open: true,
        reason: "Log in with Google to save transcripts permanently on your account."
      });
      return;
    }
    try {
      const updated = await api.pinJob(activeJob._id, !activeJob.pinned);
      setActiveJob(updated);
      loadData();
    } catch (err) {
      if (err.status === 401) {
        setAuthModal({ open: true, reason: err.message });
      } else {
        setError(err.message);
      }
    }
  };

  const handleDownload = async (title, format, videoId = null) => {
    if (!activeJob?._id) return;
    if (!user) {
      setAuthModal({
        open: true,
        reason: `Log in with Google to download .${format} transcript files.`
      });
      return;
    }
    try {
      await api.downloadExport(activeJob._id, title, format, videoId);
    } catch (err) {
      if (err.status === 401) {
        setAuthModal({ open: true, reason: err.message });
      } else {
        setError(err.message);
      }
    }
  };

  const handleDeleteJob = async (jobId, e) => {
    e.stopPropagation();
    try {
      await api.deleteJob(jobId);
      setJobs((prev) => prev.filter((j) => j._id !== jobId));
      if (activeJob?._id === jobId) {
        setActiveJob(null);
        setSelectedVideoId(null);
      }
      api.listLogs().then(setLogs).catch(() => {});
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteLog = async (logId, e) => {
    e.stopPropagation();
    try {
      await api.deleteLog(logId);
      setLogs((prev) => prev.filter((l) => l._id !== logId));
    } catch (err) {
      setError(err.message);
    }
  };

  const crossVideoMatches = useMemo(() => {
    if (!playlistQuery.trim() || !activeJob?.videos?.length) return [];
    const q = playlistQuery.trim().toLowerCase();
    const matches = [];
    for (const v of activeJob.videos) {
      if (v.status !== "completed") continue;
      for (const sec of v.sections || []) {
        if (sec.heading.toLowerCase().includes(q) || sec.text.toLowerCase().includes(q)) {
          matches.push({
            videoId: v.videoId,
            videoTitle: v.title,
            heading: sec.heading,
            startTime: sec.startTime,
            startSec: sec.startSec || 0
          });
          if (matches.length >= 20) return matches;
        }
      }
    }
    return matches;
  }, [playlistQuery, activeJob]);

  const selectedVideo = useMemo(() => {
    if (!activeJob?.videos?.length) return null;
    return activeJob.videos.find((v) => v.videoId === selectedVideoId) || activeJob.videos[0];
  }, [activeJob, selectedVideoId]);

  const stats = useMemo(() => {
    const videos = activeJob?.videos || [];
    const completed = videos.filter((v) => v.status === "completed").length;
    const failed = videos.filter((v) => v.status === "failed").length;
    return { total: videos.length, completed, failed };
  }, [activeJob]);

  if (authChecking) {
    return (
      <div className="vanta-canvas">
        <div className="empty-state" style={{ minHeight: "100vh" }}>
          <div className="spinner" />
          <span className="mono-label">Initializing Studio</span>
        </div>
      </div>
    );
  }

  const authModalElement = (
    <AuthGate
      open={authModal.open}
      reason={authModal.reason}
      dbConnected={health.dbConnected}
      googleClientId={health.googleClientId}
      onClose={() => setAuthModal({ open: false, reason: "" })}
      onAuthenticated={async (u) => {
        setUser(u);
        setAuthModal({ open: false, reason: "" });
        setView("workspace");
        await loadData();
        if (activeJob?._id) {
          api.getJob(activeJob._id).then(setActiveJob).catch(() => {});
        }
      }}
    />
  );

  if (view === "landing") {
    return (
      <>
        <LandingPage
          dbConnected={health.dbConnected}
          onGetStarted={() => setView("workspace")}
          onOpenLogin={() =>
            setAuthModal({
              open: true,
              reason: "Sign in with Google to access saved transcripts and downloads."
            })
          }
        />
        {authModalElement}
      </>
    );
  }

  return (
    <div className="vanta-canvas workspace-mode">
      <div className="orb orb-violet" />
      <div className="orb orb-cyan" />

      {authModalElement}

      {/* Floating Glass Nav Pill */}
      <div className="nav-pill-wrap">
        <nav className="nav-pill">
          <button
            type="button"
            className="brand-lockup"
            onClick={() => setView("landing")}
            title="Back to Landing Page"
          >
            <span className="brand-dot" />
            <span className="wordmark">YouTranscriber</span>
          </button>

          <div className="nav-links">
            <button
              type="button"
              className={`nav-link ${sidebarTab === "active" ? "active" : ""}`}
              onClick={() => setSidebarTab("active")}
            >
              Workspace ({jobs.length})
            </button>
            <button
              type="button"
              className={`nav-link ${sidebarTab === "logs" ? "active" : ""}`}
              onClick={() => setSidebarTab("logs")}
            >
              History ({logs.length})
            </button>
          </div>

          <div className="nav-actions">
            {user ? (
              <span className="user-initial-pill" title={user.email}>
                <span className="user-avatar-dot">{userInitials}</span>
                <span>{user.name.split(" ")[0]}</span>
              </span>
            ) : (
              <button
                type="button"
                className="ghost-btn"
                style={{ padding: "7px 14px" }}
                onClick={() =>
                  setAuthModal({
                    open: true,
                    reason: "Log in with Google to save or download your transcripts."
                  })
                }
              >
                Log In
              </button>
            )}
            <button
              type="button"
              className="nav-cta-white"
              onClick={() => setShowByok(true)}
              title="Configure personal session API key"
            >
              {byokState.key && <span className="dot-emerald" />}
              <KeyRound size={13} />
              API Key
            </button>
            {user && (
              <button
                type="button"
                className="nav-icon-btn"
                onClick={handleLogout}
                title={`Logout (${user.name})`}
              >
                <LogOut size={14} />
              </button>
            )}
          </div>
        </nav>
      </div>

      {/* BYOK Modal */}
      {showByok && (
        <div className="modal-backdrop" onClick={() => setShowByok(false)}>
          <div className="glass-card auth-modal" onClick={(e) => e.stopPropagation()}>
            <div className="auth-modal-head">
              <div>
                <span className="mono-label">Session Only · Not Saved to DB</span>
                <h2>API Key</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowByok(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveByok} className="vanta-form">
              <label className="vanta-field">
                <span className="mono-label">Provider</span>
                <select
                  className="vanta-select"
                  value={byokState.provider}
                  onChange={(e) => setByokState((s) => ({ ...s, provider: e.target.value }))}
                >
                  <option value="gemini">Google Gemini (Free Tier)</option>
                  <option value="groq">Groq Whisper + Llama (Free Tier)</option>
                  <option value="openai">OpenAI</option>
                </select>
              </label>
              <label className="vanta-field">
                <span className="mono-label">Key</span>
                <input
                  type="password"
                  className="vanta-input"
                  placeholder="Paste your API key..."
                  value={byokState.key}
                  onChange={(e) => setByokState((s) => ({ ...s, key: e.target.value }))}
                />
              </label>
              <div className="job-actions-bar" style={{ justifyContent: "flex-end", marginTop: 6 }}>
                {byokState.key && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      setByokState({ provider: "gemini", key: "" });
                      setByok(null);
                      setShowByok(false);
                    }}
                  >
                    Clear Key
                  </button>
                )}
                <div className="shiny-btn-wrap shiny-btn-compact">
                  <button type="submit" className="shiny-btn-inner">
                    Save Session Key
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="workspace-shell">
        {!health.dbConnected && (
          <div className="error-banner">
            <AlertCircle size={16} />
            <span>Database disconnected. Check server configuration.</span>
          </div>
        )}

        {/* URL Input & Control Deck */}
        <section className="control-deck">
          <form onSubmit={(e) => handleStartJob(e)} className="deck-row">
            <input
              ref={urlInputRef}
              type="url"
              className="vanta-input deck-url"
              placeholder="Paste any YouTube video or playlist link..."
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setPlaylistPicker(null);
              }}
              required
            />

            {isPlaylistInput && (
              <button
                type="button"
                className="ghost-btn"
                disabled={discovering || !url.trim()}
                onClick={handlePickPlaylist}
              >
                {discovering ? <Loader2 size={14} className="spin" /> : <ListChecks size={14} />}
                Pick Videos
              </button>
            )}

            <div className="select-pill-wrap">
              <select
                className="select-pill"
                value={targetLanguage}
                onChange={(e) => setTargetLanguage(e.target.value)}
                aria-label="Output language"
              >
                {OUTPUT_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} className="select-pill-chevron" />
            </div>

            <div className={`shiny-btn-wrap shiny-btn-compact ${submitting || !url.trim() || !health.dbConnected ? "disabled" : ""}`}>
              <button
                type="submit"
                className="shiny-btn-inner"
                disabled={submitting || !url.trim() || !health.dbConnected}
              >
                {submitting ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                Start Transcription
              </button>
            </div>
          </form>

          {aiReady && (
            <div className="deck-subbar">
              <div className="style-pills">
                <span className="mono-label" style={{ alignSelf: "center", marginRight: 6 }}>
                  AI Style
                </span>
                {AI_STYLES.map((st) => (
                  <button
                    key={st.value}
                    type="button"
                    className={`pill-btn ${aiMode === st.value ? "active" : ""}`}
                    onClick={() => setAiMode(st.value)}
                  >
                    {st.value !== "off" && <Sparkles size={11} />}
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {playlistPicker && (
            <div className="picker-drawer">
              <div className="job-hero-top" style={{ alignItems: "center" }}>
                <div>
                  <strong>{playlistPicker.title}</strong>
                  <div className="mono-strip" style={{ marginTop: 6 }}>
                    <span className="mono-chip">
                      {pickedStats.count}/{playlistPicker.videos.length} SELECTED
                    </span>
                    <span className="mono-chip cyan">1.0x {formatRuntime(pickedStats.sec)}</span>
                    <span className="mono-chip">1.5x {formatRuntime(pickedStats.sec / 1.5)}</span>
                    <span className="mono-chip">2.0x {formatRuntime(pickedStats.sec / 2)}</span>
                    {aiMode !== "off" && (
                      <span className="mono-chip violet">
                        ~{pickedStats.estTokens.toLocaleString()} EST TOKENS
                      </span>
                    )}
                  </div>
                </div>
                <div className="job-actions-bar">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setPickedIds(new Set(playlistPicker.videos.map((v) => v.videoId)))}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setPickedIds(new Set())}
                  >
                    None
                  </button>
                </div>
              </div>

              <div className="picker-list-vanta">
                {playlistPicker.videos.map((v) => (
                  <label key={v.videoId} className="picker-row-vanta">
                    <input
                      type="checkbox"
                      checked={pickedIds.has(v.videoId)}
                      onChange={() => togglePickedVideo(v.videoId)}
                    />
                    <span className="mono-label">{v.order}.</span>
                    <span className="rail-title">{v.title}</span>
                    {v.duration > 0 && (
                      <span className="mono-label">{formatRuntime(v.duration)}</span>
                    )}
                  </label>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="error-banner">
              <AlertCircle size={15} /> {error}
            </div>
          )}
        </section>

        {/* Main Workspace Grid */}
        <main className="workspace-grid">
          <aside className="glass-card sidebar-drawer">
            <div className="mono-label" style={{ padding: "2px 4px" }}>
              {sidebarTab === "active"
                ? `ACTIVE JOBS · ${jobs.length}`
                : `LINK HISTORY · ${logs.length}`}
            </div>

            <div className="auth-tabs mobile-side-switch" style={{ marginBottom: 4 }}>
              <button
                type="button"
                className={sidebarTab === "active" ? "active" : ""}
                onClick={() => setSidebarTab("active")}
              >
                Active ({jobs.length})
              </button>
              <button
                type="button"
                className={sidebarTab === "logs" ? "active" : ""}
                onClick={() => setSidebarTab("logs")}
              >
                History ({logs.length})
              </button>
            </div>

            {sidebarTab === "active" ? (
              jobs.length === 0 ? (
                <p className="mono-label" style={{ padding: "12px 4px", lineHeight: 1.8 }}>
                  No active jobs. Transcripts stay cached for 1h unless pinned.
                </p>
              ) : (
                <ul className="job-cards-list">
                  {jobs.map((job) => {
                    const done = job.videos?.filter((v) => v.status === "completed").length || 0;
                    const total = job.videos?.length || 0;
                    const ttl = formatRemaining(job.expiresAt, nowMs, job.pinned);
                    return (
                      <li
                        key={job._id}
                        className={`job-mini-card ${activeJob?._id === job._id ? "selected" : ""}`}
                        onClick={() => handleSelectJob(job._id)}
                      >
                        <div className="job-mini-top">
                          <span className="status-badge">
                            <StatusDot status={job.status} />
                            {job.status}
                          </span>
                          <span className="mono-label">{ttl}</span>
                        </div>
                        <div className="job-mini-title">{job.title}</div>
                        <div className="job-mini-foot">
                          <span className="mono-label">
                            {job.sourceType} · {done}/{total}
                          </span>
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={(e) => handleDeleteJob(job._id, e)}
                            title="Delete job"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : logs.length === 0 ? (
              <p className="mono-label" style={{ padding: "12px 4px" }}>
                No link history yet.
              </p>
            ) : (
              <ul className="job-cards-list">
                {logs.map((log) => {
                  const expired =
                    !log.pinned &&
                    (log.transcriptExpired ||
                      (log.transcriptExpiresAt &&
                        new Date(log.transcriptExpiresAt).getTime() <= nowMs));
                  return (
                    <li
                      key={log._id}
                      className={`job-mini-card ${!expired && log.jobId && activeJob?._id === log.jobId ? "selected" : ""}`}
                      onClick={() => !expired && log.jobId && handleSelectJob(log.jobId)}
                    >
                      <div className="job-mini-top">
                        <span className="mono-label">{log.sourceType}</span>
                        <span className="mono-label">
                          {new Date(log.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="job-mini-title">{log.title}</div>
                      <div className="job-mini-foot">
                        <span
                          className="mono-label"
                          style={{ color: log.pinned ? "#c4b5fd" : expired ? "var(--text-muted)" : "var(--emerald)" }}
                        >
                          {log.pinned ? "PINNED" : expired ? "EXPIRED" : log.status}
                        </span>
                        <div className="job-actions-bar">
                          <a
                            href={log.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="icon-btn"
                            title="Open on YouTube"
                          >
                            <ExternalLink size={13} />
                          </a>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Re-transcribe"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStartJob(null, {
                                url: log.sourceUrl,
                                mode: log.sourceType,
                                languages: log.languages?.length ? log.languages : DEFAULT_SOURCE_LANGS,
                                targetLanguage: log.targetLanguage || targetLanguage,
                                outputStyle: log.outputStyle || "clean",
                                useAiOrganization: log.useAiOrganization
                              });
                            }}
                          >
                            <RotateCcw size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={(e) => handleDeleteLog(log._id, e)}
                            title="Remove from history"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          <section className="main-workspace-col">
            {!activeJob ? (
              <div className="glass-card empty-state">
                <span className="mono-label">Transcript Workspace</span>
                <h3>
                  Ready to transcribe <span className="text-shimmer">anything.</span>
                </h3>
                <div className="capability-chips">
                  <button
                    type="button"
                    className="capability-chip"
                    onClick={() => urlInputRef.current?.focus()}
                  >
                    Single Video → Chapters
                  </button>
                  <button
                    type="button"
                    className="capability-chip"
                    onClick={() => urlInputRef.current?.focus()}
                  >
                    Playlist → Selective Picker
                  </button>
                  <button
                    type="button"
                    className="capability-chip"
                    onClick={() => {
                      setTargetLanguage("en");
                      if (aiReady) setAiMode("notes");
                      urlInputRef.current?.focus();
                    }}
                  >
                    Hindi → English AI Notes
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="glass-card job-hero-card">
                  <div className="job-hero-top">
                    <div>
                      <div className="mono-strip">
                        <span className="status-badge">
                          <StatusDot status={activeJob.status} />
                          {activeJob.status}
                        </span>
                        <span className="mono-chip">{activeJob.videos.length} VIDEO(S)</span>
                        {(activeJob.expiresAt || activeJob.pinned) && (
                          <span className={`mono-chip ${activeJob.pinned ? "violet" : "cyan"}`}>
                            {formatRemaining(activeJob.expiresAt, nowMs, activeJob.pinned)}
                          </span>
                        )}
                        {activeJob.tokenUsage?.totalTokens > 0 && (
                          <span className="mono-chip emerald">
                            {activeJob.tokenUsage.totalTokens.toLocaleString()} TOKENS
                          </span>
                        )}
                      </div>
                      <h2 className="job-hero-title">{activeJob.title}</h2>
                    </div>

                    <div className="job-actions-bar">
                      <button
                        type="button"
                        className={`ghost-btn ${activeJob.pinned ? "pinned" : ""}`}
                        onClick={handleTogglePin}
                      >
                        <Bookmark size={14} /> {activeJob.pinned ? "Pinned" : "Pin"}
                      </button>

                      {activeJob.status === "processing" ? (
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => api.pauseJob(activeJob._id).then(() => handleSelectJob(activeJob._id))}
                        >
                          <Pause size={14} /> Pause
                        </button>
                      ) : (
                        activeJob.status !== "completed" && (
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => api.resumeJob(activeJob._id).then(() => handleSelectJob(activeJob._id))}
                          >
                            <Play size={14} /> Resume
                          </button>
                        )
                      )}

                      {stats.failed > 0 && (
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => api.retryJob(activeJob._id).then(() => handleSelectJob(activeJob._id))}
                        >
                          <RefreshCw size={14} /> Retry ({stats.failed})
                        </button>
                      )}

                      {stats.completed > 0 && (
                        <>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => handleDownload(activeJob.title, "md")}
                          >
                            <Download size={13} /> .md
                          </button>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => handleDownload(activeJob.title, "txt")}
                          >
                            <Download size={13} /> .txt
                          </button>
                          {activeJob.videos.length > 1 && (
                            <button
                              type="button"
                              className="ghost-btn"
                              onClick={() => handleDownload(activeJob.title, "zip")}
                            >
                              <Download size={13} /> .zip
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {stats.total > 1 && (
                    <div className="progress-track">
                      <div
                        className="progress-bar-fill"
                        style={{ width: `${stats.total ? (stats.completed / stats.total) * 100 : 0}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className={`viewer-split ${activeJob.videos.length === 1 ? "single" : ""}`}>
                  {activeJob.videos.length > 1 && (
                    <div className="glass-card playlist-rail">
                      <div className="mono-label" style={{ marginBottom: 10 }}>
                        Playlist ({activeJob.videos.length})
                      </div>

                      {stats.completed > 0 && (
                        <div className="glass-search" style={{ padding: "6px 12px" }}>
                          <Search size={13} />
                          <input
                            type="search"
                            placeholder="Search all videos..."
                            value={playlistQuery}
                            onChange={(e) => setPlaylistQuery(e.target.value)}
                          />
                        </div>
                      )}

                      {playlistQuery.trim() ? (
                        <ul className="rail-list">
                          {crossVideoMatches.length === 0 ? (
                            <li className="mono-label" style={{ padding: 8 }}>
                              No matches found.
                            </li>
                          ) : (
                            crossVideoMatches.map((m, i) => (
                              <li
                                key={`${m.videoId}-${i}`}
                                className="rail-item"
                                style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}
                                onClick={() => {
                                  setSelectedVideoId(m.videoId);
                                  setJumpStartSec(m.startSec);
                                }}
                              >
                                <div className="rail-title" style={{ width: "100%", fontWeight: 500 }}>
                                  {m.videoTitle}
                                </div>
                                <div className="mono-label" style={{ color: "#67e8f9" }}>
                                  [{m.startTime}] {m.heading}
                                </div>
                              </li>
                            ))
                          )}
                        </ul>
                      ) : (
                        <ul className="rail-list">
                          {activeJob.videos.map((v) => (
                            <li
                              key={v.videoId}
                              className={`rail-item ${selectedVideo?.videoId === v.videoId ? "selected" : ""}`}
                              onClick={() => {
                                setSelectedVideoId(v.videoId);
                                setJumpStartSec(null);
                              }}
                            >
                              <span className="mono-label">{v.order}.</span>
                              <span className="rail-title">{v.title}</span>
                              {v.status === "completed" && (
                                <CheckCircle2 size={14} style={{ color: "var(--emerald)" }} />
                              )}
                              {v.status === "processing" && (
                                <Loader2 size={14} className="spin" style={{ color: "var(--cyan)" }} />
                              )}
                              {v.status === "pending" && (
                                <Clock size={14} style={{ color: "var(--text-muted)" }} />
                              )}
                              {v.status === "failed" && (
                                <AlertCircle size={14} style={{ color: "var(--rose)" }} />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="glass-card viewer-shell">
                    <TranscriptViewer
                      jobId={activeJob._id}
                      video={selectedVideo}
                      aiConfigured={aiReady}
                      isPlaylist={activeJob.videos.length > 1}
                      jumpStartSec={jumpStartSec}
                      onDownload={handleDownload}
                    />
                  </div>
                </div>
              </>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
