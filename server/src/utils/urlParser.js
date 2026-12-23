const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be"
]);

/**
 * Parse and validate a YouTube video or playlist URL.
 * @param {string} rawUrl
 * @param {"auto" | "video" | "playlist"} [preferredMode]
 */
export function parseYouTubeUrl(rawUrl, preferredMode = "auto") {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("Please enter a YouTube video or playlist URL.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL format. Please enter a valid YouTube link.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("URL must use http or https.");
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    throw new Error("URL must be a valid YouTube link (youtube.com or youtu.be).");
  }

  const listId = parsed.searchParams.get("list");
  let videoId = parsed.searchParams.get("v");

  if (host === "youtu.be") {
    videoId = parsed.pathname.replace(/^\/+/, "").split("/")[0] || null;
  } else if (parsed.pathname.startsWith("/shorts/")) {
    videoId = parsed.pathname.split("/")[2] || null;
  } else if (parsed.pathname.startsWith("/live/")) {
    videoId = parsed.pathname.split("/")[2] || null;
  }

  if (preferredMode === "playlist") {
    if (!listId) {
      throw new Error("Playlist mode selected, but URL has no 'list' parameter.");
    }
    return {
      type: "playlist",
      listId,
      videoId,
      normalizedUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`
    };
  }

  if (preferredMode === "video") {
    if (!videoId) {
      throw new Error("Single video mode selected, but no video ID was found in the URL.");
    }
    return {
      type: "video",
      listId: null,
      videoId,
      normalizedUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    };
  }

  // Auto-detect: playlist if /playlist or list= is present without a specific watch video,
  // or if list= is present (user can override to single video in UI if desired).
  if (listId && (parsed.pathname === "/playlist" || !videoId)) {
    return {
      type: "playlist",
      listId,
      videoId: null,
      normalizedUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`
    };
  }

  if (listId && videoId) {
    return {
      type: "playlist",
      listId,
      videoId,
      normalizedUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`
    };
  }

  if (videoId) {
    return {
      type: "video",
      listId: null,
      videoId,
      normalizedUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    };
  }

  throw new Error("Could not find a YouTube video ID or playlist ID in that URL.");
}

export function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
