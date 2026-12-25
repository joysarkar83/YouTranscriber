import { useState } from "react";
import { Check, Copy, Layers, MessageSquare, Sparkles } from "lucide-react";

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

export default function LandingPage({ dbConnected, onGetStarted, onOpenLogin }) {
  const [copiedIde, setCopiedIde] = useState(false);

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
          <button
            type="button"
            className="brand-lockup"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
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
            <button type="button" className="nav-link" onClick={onOpenLogin}>
              Log In
            </button>
          </div>

          <div className="nav-actions">
            <button type="button" className="nav-cta-white" onClick={onGetStarted}>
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
            <span className="mono-label">Vantablack Transcript Studio</span>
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
              <button type="button" className="shiny-btn-inner" onClick={onGetStarted}>
                <Sparkles size={15} /> Get Started
              </button>
            </div>
            <button type="button" className="hero-link-btn" onClick={onOpenLogin}>
              Log In →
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
              <button
                type="button"
                className="ghost-btn"
                style={{ padding: "5px 12px" }}
                onClick={handleCopyIde}
              >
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
                  GitHub Repo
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
    </div>
  );
}
