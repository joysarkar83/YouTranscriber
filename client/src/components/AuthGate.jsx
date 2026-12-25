import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import { api, setToken } from "../api/client.js";

export default function AuthGate({
  open,
  reason,
  dbConnected,
  googleClientId,
  onClose,
  onAuthenticated
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const googleBtnRef = useRef(null);
  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  useEffect(() => {
    if (!open || !googleClientId || !dbConnected) return;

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
        width: 350,
        text: "continue_with"
      });
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
    } else {
      const existingScript = document.querySelector(
        'script[src="https://accounts.google.com/gsi/client"]'
      );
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
  }, [open, googleClientId, dbConnected]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-card auth-modal" onClick={(e) => e.stopPropagation()}>
        <div className="auth-modal-head">
          <div>
            <span className="mono-label">Google Sign-In</span>
            <h2>Save & Download</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <p className="feature-desc" style={{ marginBottom: 18 }}>
          {reason ||
            "Sign in with Google to save transcripts permanently or download .md, .txt, .srt, .vtt, and .zip files. Your current transcripts will be kept."}
        </p>

        {!dbConnected && (
          <div className="error-banner" style={{ marginBottom: 14 }}>
            <AlertCircle size={15} />
            <span>MongoDB is disconnected. Configure MONGODB_URI in server/.env.</span>
          </div>
        )}

        {!googleClientId ? (
          <div className="error-banner">
            <AlertCircle size={15} />
            <span>Google Sign-In is not configured on the server (GOOGLE_CLIENT_ID missing).</span>
          </div>
        ) : (
          <div className="google-btn-slot" ref={googleBtnRef} />
        )}

        {loading && (
          <div className="mono-label" style={{ textAlign: "center", marginTop: 14 }}>
            <Loader2 size={14} className="spin" style={{ marginRight: 6 }} />
            Signing in...
          </div>
        )}

        {error && (
          <div className="error-banner">
            <AlertCircle size={15} /> {error}
          </div>
        )}
      </div>
    </div>
  );
}
