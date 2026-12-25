const BASE = "/api";
const TOKEN_KEY = "transcriber_token";
const GUEST_KEY = "transcriber_guest_id";
const BYOK_KEY = "transcriber_byok";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getGuestId() {
  let id = localStorage.getItem(GUEST_KEY);
  if (!id) {
    id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `guest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(GUEST_KEY, id);
  }
  return id;
}

export function getByok() {
  try {
    const raw = sessionStorage.getItem(BYOK_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setByok(byok) {
  if (byok?.key?.trim()) {
    sessionStorage.setItem(
      BYOK_KEY,
      JSON.stringify({ provider: byok.provider || "gemini", key: byok.key.trim() })
    );
  } else {
    sessionStorage.removeItem(BYOK_KEY);
  }
}

function authHeaders(extra = {}) {
  const token = getToken();
  const byok = getByok();
  return {
    "x-guest-id": getGuestId(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(byok?.key ? { "x-ai-key": byok.key, "x-ai-provider": byok.provider || "gemini" } : {}),
    ...extra
  };
}

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: authHeaders({ "Content-Type": "application/json", ...options.headers })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request("/health"),
  googleLogin: (credential) =>
    request("/auth/google", { method: "POST", body: JSON.stringify({ credential }) }),
  me: () => request("/auth/me"),

  discover: (url, mode) =>
    request("/discover", {
      method: "POST",
      body: JSON.stringify({ url, mode })
    }),
  listJobs: () => request("/jobs"),
  listLogs: () => request("/logs"),
  deleteLog: (id) => request(`/logs/${id}`, { method: "DELETE" }),
  createJob: (payload) =>
    request("/jobs", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getJob: (id) => request(`/jobs/${id}`),
  pinJob: (id, pinned) =>
    request(`/jobs/${id}/pin`, {
      method: "POST",
      body: JSON.stringify({ pinned })
    }),
  askJob: (id, question, videoId) =>
    request(`/jobs/${id}/ask`, {
      method: "POST",
      body: JSON.stringify({ question, videoId })
    }),
  pauseJob: (id) => request(`/jobs/${id}/pause`, { method: "POST" }),
  resumeJob: (id) => request(`/jobs/${id}/resume`, { method: "POST" }),
  retryJob: (id, videoIds) =>
    request(`/jobs/${id}/retry`, {
      method: "POST",
      body: JSON.stringify({ videoIds })
    }),
  deleteJob: (id) => request(`/jobs/${id}`, { method: "DELETE" }),

  getSseTicket: (id) => request(`/jobs/${id}/sse-ticket`, { method: "POST" }),
  eventsUrl: (id, ticket) => `${BASE}/jobs/${id}/events?ticket=${encodeURIComponent(ticket)}`,

  async downloadExport(id, title, format = "md", videoId = null) {
    const qs = new URLSearchParams({ format });
    if (videoId) qs.set("videoId", videoId);
    const res = await fetch(`${BASE}/jobs/${id}/export?${qs.toString()}`, {
      headers: authHeaders()
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(data.error || "Export failed.");
      err.status = res.status;
      throw err;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "transcript").replace(/[<>:"/\\|?*]+/g, "_")}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }
};
