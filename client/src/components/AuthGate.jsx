import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Layers,
  Loader2,
  LogIn,
  MessageSquare,
  Sparkles,
  UserPlus,
  X
} from "lucide-react";
import { api, setToken } from "../api/client.js";

const TICKER_ITEMS = [
  { label: "CACHE RETENTION", value: "1H TTL" },
  { label: "AI FORMATTER", value: "GEMINI 2.5 FLASH" },
  { label: "EXPORT FORMATS", value: "MD · TXT · SRT · VTT · ZIP" },
  { label: "LIVE STREAM", value: "SSE TICKETS" },
  { label: "TRANSCRIPTION", value: "WHISPER V3" },
  { label: "SECURITY", value: "BYOK SESSION" }
];

const SAMPLE_IDE = `# Lecture 04: Distributed Consensus

## Key Takeaways
- Raft separates leader election, log replication, and safety guarantees.
- Heartbeats prevent split votes during stable cluster operation.

## Leader Election [02:14 - 05:40]
Each node starts as a follower and waits for a randomized election timeout
before campaigning for leadership across the quorum.`;

export default function AuthGate({ dbConnected, googleClientId, onAuthenticated }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [otpStep, setOtpStep] = useState(null);
  const [otpCode, setOtpCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [copiedIde, setCopiedIde] = useState(false);
  const googleBtnRef = useRef(null);
  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (!modalOpen || !googleClientId || !dbConnected) return;

    let cancelled = false;
    const renderGoogleButton = () => {
      if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;
      if (!window.__gsiInitialized) {
        window.__gsiInitialized = true;
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (response) => {
            if (!response?.credential) return;
            setError("");
            setLoading(true);
            try {
              const data = await api.googleLogin(response.credential);
              setToken(data.token);
              onAuthRef.current(data.user);
            } catch (err) {
              setError(err.message);
            } finally {
              setLoading(false);
            }
          }
        });
      }
      googleBtnRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        width: 374,
        text: "continue_with"
      });
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
    } else {
      const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existingScript) {
        existingScript.addEventListener("load", renderGoogleButton);
      } else {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.onload = renderGoogleButton;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [modalOpen, googleClientId, dbConnected]);

  const openAuth = (nextMode) => {
    setMode(nextMode);
    setOtpStep(null);
    setOtpCode("");
    setError("");
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "register") {
        const data = await api.register({ name, email, password });
        if (data.requiresVerification) {
          setOtpStep({
            email: data.email,
            info: data.message,
            devOtp: data.devOtp || ""
          });
          setOtpCode("");
          setCooldown(30);
        } else if (data.token) {
          setToken(data.token);
          onAuthenticated(data.user);
        }
      } else {
        const data = await api.login({ email, password });
        setToken(data.token);
        onAuthenticated(data.user);
      }
    } catch (err) {
      if (err.data?.requiresVerification) {
        setOtpStep({
          email: err.data.email || email,
          info: err.message,
          devOtp: err.data.devOtp || ""
        });
        setOtpCode("");
        setCooldown(30);
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!otpStep?.email) return;
    setError("");
    setLoading(true);
    try {
      const data = await api.verifyOtp({ email: otpStep.email, otp: otpCode.trim() });
      setToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpStep?.email || cooldown > 0) return;
    setError("");
    try {
      const data = await api.resendOtp({ email: otpStep.email });
      setOtpStep((prev) => ({
        ...prev,
        info: data.message,
        devOtp: data.devOtp || ""
      }));
      setCooldown(30);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCopyIde = async () => {
    await navigator.clipboard.writeText(SAMPLE_IDE);
    setCopiedIde(true);
    setTimeout(() => setCopiedIde(false), 1800);
  };

  return (
    <div className="vanta-canvas">
      <div className="orb orb-violet" />
      <div className="orb orb-cyan" />

      {/* Floating Glass Nav Pill */}
      <div className="nav-pill-wrap">
        <nav className="nav-pill">
          <button type="button" className="brand-lockup" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
            <span className="brand-dot" />
            <span className="wordmark">YouTranscriber</span>
          </button>

          <div className="nav-links">
            <a href="#features" className="nav-link">
              Features
            </a>
            <a href="#preview" className="nav-link">
              Preview
            </a>
            <button type="button" className="nav-link" onClick={() => openAuth("login")}>
              Log In
            </button>
          </div>

          <div className="nav-actions">
            <button type="button" className="nav-cta-white" onClick={() => openAuth("register")}>
              Get Started
            </button>
          </div>
        </nav>
      </div>

      <main className="landing-main">
        {/* Hero */}
        <section className="hero-section">
          <div className="hero-kicker stagger-1">
            <span className="dot-emerald dot-pulse" />
            <span className="mono-label">Your Native Transcript Studio</span>
          </div>

          <h1 className="hero-title stagger-2">
            Turn any video into clean <span className="text-shimmer">notes.</span>
          </h1>

          <p className="hero-sub stagger-3">
            Extract structured chapters, translate non-English lectures, pick exact playlist videos,
            and export to Markdown, SRT, VTT, or batch ZIP in seconds.
          </p>

          <div className="hero-actions stagger-3">
            <div className="shiny-btn-wrap">
              <button
                type="button"
                className="shiny-btn-inner"
                onClick={() => openAuth("register")}
              >
                <Sparkles size={15} /> Get Started
              </button>
            </div>
            <button type="button" className="hero-link-btn" onClick={() => openAuth("login")}>
              Log In ➜
            </button>
          </div>
        </section>

        {/* Infinite Metrics Ticker */}
        <div className="ticker-strip" aria-hidden="true">
          <div className="ticker-track">
            {[...TICKER_ITEMS, ...TICKER_ITEMS, ...TICKER_ITEMS].map((item, idx) => (
              <div className="ticker-item" key={idx}>
                <span className="mono-label">{item.label}</span>
                <span className="ticker-val">{item.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 3-Column Feature Grid */}
        <section id="features" className="section-container">
          <div className="feature-grid">
            <article className="feature-card">
              <div className="feature-icon-box icon-violet">
                <Sparkles size={22} />
              </div>
              <h3 className="feature-title">Smart Chapters & Translation</h3>
              <p className="feature-desc">
                Auto-groups captions by YouTube chapters or timed segments, translates Hindi and
                global videos to English, and formats study notes with Gemini, Groq, or OpenAI.
              </p>
            </article>

            <article className="feature-card">
              <div className="feature-icon-box icon-cyan">
                <Layers size={22} />
              </div>
              <h3 className="feature-title">Playlist Picker & Batch ZIP</h3>
              <p className="feature-desc">
                Select specific videos from any playlist, preview total runtime at 1.5x/2x speeds,
                and export every lecture as individual Markdown files in a single ZIP.
              </p>
            </article>

            <article className="feature-card">
              <div className="feature-icon-box icon-emerald">
                <MessageSquare size={22} />
              </div>
              <h3 className="feature-title">AI Q&A & Synced Player</h3>
              <p className="feature-desc">
                Search across entire playlists, ask grounded questions over top-matching sections,
                and click any timestamp pill to jump the embedded YouTube player.
              </p>
            </article>
          </div>
        </section>

        {/* IDE-Style Preview Block */}
        <section id="preview" className="section-container" style={{ paddingTop: 0 }}>
          <div className="ide-window">
            <div className="ide-header">
              <div className="ide-dots">
                <span />
                <span />
                <span />
              </div>
              <span className="mono-label">lecture-04.md</span>
              <button type="button" className="ghost-btn" style={{ padding: "5px 12px" }} onClick={handleCopyIde}>
                {copiedIde ? <Check size={13} /> : <Copy size={13} />}
                {copiedIde ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="ide-body">
              <div className="ide-h1"># Lecture 04: Distributed Consensus</div>
              <div className="ide-takeaway">
                ## Key Takeaways
                <br />
                - Raft separates leader election, log replication, and safety guarantees.
                <br />
                - Heartbeats prevent split votes during stable cluster operation.
              </div>
              <div>
                <span className="ide-h1">## Leader Election</span>{" "}
                <span className="ide-ts">[02:14 - 05:40]</span>
                <br />
                Each node starts as a follower and waits for a randomized election timeout before
                campaigning for leadership across the quorum.
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="vanta-footer">
        <div className="footer-inner">
          <div className="footer-dev-row">
            <div>
              <div className="footer-wordmark">YouTranscriber</div>
              <p className="feature-desc">
                Turn any YouTube video or playlist into clean, organized study notes.
              </p>
            </div>

            <div className="footer-dev-info">
              <span className="mono-label">Developer</span>
              <div className="footer-dev-name">Joy Sarkar</div>
              <div className="footer-dev-links">
                <a
                  href="https://github.com/joysarkar83/YouTranscriber"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub
                </a>
                <span>·</span>
                <a
                  href="https://heyjoysarkar.vercel.app/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Portfolio
                </a>
                <span>·</span>
                <a
                  href="https://www.linkedin.com/in/joy-sarkar-169059306/"
                  target="_blank"
                  rel="noreferrer"
                >
                  LinkedIn
                </a>
                <span>·</span>
                <a
                  href="https://x.com/whotfizjay"
                  target="_blank"
                  rel="noreferrer"
                >
                  X
                </a>
                <span>·</span>
                <a href="mailto:joysarkar0538@gmail.com">Email</a>
              </div>
            </div>
          </div>

          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} YouTranscriber · Joy Sarkar</span>
            <span className="status-operational">
              <span
                className={`dot-emerald ${dbConnected ? "dot-pulse" : ""}`}
                style={dbConnected ? undefined : { background: "var(--amber)", boxShadow: "none" }}
              />
              {dbConnected ? "All Systems Operational" : "Database Disconnected"}
            </span>
          </div>
        </div>
      </footer>

      {/* Glass Auth Modal */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="glass-card auth-modal" onClick={(e) => e.stopPropagation()}>
            <div className="auth-modal-head">
              <div>
                <span className="mono-label">
                  {otpStep ? "Email Verification" : "Access Studio"}
                </span>
                <h2>
                  {otpStep
                    ? "Enter 6-Digit Code"
                    : mode === "register"
                      ? "Create Account"
                      : "Welcome Back"}
                </h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {!dbConnected && (
              <div className="error-banner" style={{ marginBottom: 14 }}>
                <AlertCircle size={15} />
                <span>MongoDB is disconnected. Configure MONGODB_URI in server/.env.</span>
              </div>
            )}

            {otpStep ? (
              <form onSubmit={handleVerifyOtp} className="vanta-form">
                <p className="feature-desc" style={{ marginBottom: 4 }}>
                  {otpStep.info} (<strong>{otpStep.email}</strong>)
                </p>
                {otpStep.devOtp && (
                  <div className="mono-chip violet" style={{ alignSelf: "flex-start" }}>
                    DEV CODE: {otpStep.devOtp}
                  </div>
                )}

                <label className="vanta-field">
                  <span className="mono-label">Verification Code</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    className="vanta-input otp-input"
                    placeholder="000000"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                    autoFocus
                  />
                </label>

                {error && (
                  <div className="error-banner">
                    <AlertCircle size={15} /> {error}
                  </div>
                )}

                <div className="shiny-btn-wrap" style={{ width: "100%", marginTop: 4 }}>
                  <button
                    type="submit"
                    className="shiny-btn-inner"
                    style={{ width: "100%", justifyContent: "center" }}
                    disabled={loading || otpCode.length !== 6}
                  >
                    {loading ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                    Verify & Continue
                  </button>
                </div>

                <div className="job-mini-foot" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="hero-link-btn"
                    style={{ padding: 0, fontSize: 12.5 }}
                    onClick={() => {
                      setOtpStep(null);
                      setError("");
                    }}
                  >
                    ← Back
                  </button>
                  <button
                    type="button"
                    className="hero-link-btn"
                    style={{ padding: 0, fontSize: 12.5 }}
                    disabled={cooldown > 0}
                    onClick={handleResendOtp}
                  >
                    {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend Code"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="auth-tabs">
                  <button
                    type="button"
                    className={mode === "login" ? "active" : ""}
                    onClick={() => {
                      setMode("login");
                      setError("");
                    }}
                  >
                    <LogIn size={14} /> Log In
                  </button>
                  <button
                    type="button"
                    className={mode === "register" ? "active" : ""}
                    onClick={() => {
                      setMode("register");
                      setError("");
                    }}
                  >
                    <UserPlus size={14} /> Create Account
                  </button>
                </div>

                {googleClientId && dbConnected && (
                  <>
                    <div className="google-btn-slot" ref={googleBtnRef} />
                    <div className="auth-divider">
                      <span className="mono-label">or continue with email</span>
                    </div>
                  </>
                )}

                <form onSubmit={handleSubmit} className="vanta-form">
                  {mode === "register" && (
                    <label className="vanta-field">
                      <span className="mono-label">Name</span>
                      <input
                        type="text"
                        className="vanta-input"
                        placeholder="Your name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </label>
                  )}

                  <label className="vanta-field">
                    <span className="mono-label">Email</span>
                    <input
                      type="email"
                      className="vanta-input"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>

                  <label className="vanta-field">
                    <span className="mono-label">Password</span>
                    <input
                      type="password"
                      className="vanta-input"
                      placeholder={mode === "register" ? "At least 6 characters" : "Your password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      minLength={mode === "register" ? 6 : 1}
                      required
                    />
                  </label>

                  {error && (
                    <div className="error-banner">
                      <AlertCircle size={15} /> {error}
                    </div>
                  )}

                  <div className="shiny-btn-wrap" style={{ width: "100%", marginTop: 6 }}>
                    <button
                      type="submit"
                      className="shiny-btn-inner"
                      style={{ width: "100%", justifyContent: "center" }}
                      disabled={loading || !dbConnected}
                    >
                      {loading ? (
                        <Loader2 size={15} className="spin" />
                      ) : mode === "register" ? (
                        <UserPlus size={15} />
                      ) : (
                        <LogIn size={15} />
                      )}
                      {mode === "register" ? "Create Account" : "Log In"}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
