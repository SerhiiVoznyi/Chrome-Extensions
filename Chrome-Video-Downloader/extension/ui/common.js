/* Shared helpers for the background worker, popup, options page and content script. */
(function (global) {
  "use strict";

  const DEFAULT_SETTINGS = {
    folder: "",
    template: "%(title)s [%(id)s].%(ext)s",
    maxConcurrent: 2,
    defaultMode: "av",
    defaultQuality: "best",
    preferredCodec: "any",
    defaultContainer: "mp4",
    defaultAudioFormat: "mp3",
    defaultAudioBitrate: "best",
    embedThumbnail: true,
    embedMetadata: true,
    embedSubs: false,
    theme: "system",
    showPageButton: true,
    showHoverButton: true,
    contextMenu: true,
    excludedSites: "",
    notifications: true,
    cookies: "",
  };

  const FILENAME_TEMPLATES = [
    { value: "%(title)s [%(id)s].%(ext)s", label: "Title [video ID]" },
    { value: "%(title)s.%(ext)s", label: "Title" },
    { value: "%(uploader)s - %(title)s.%(ext)s", label: "Channel - Title" },
    { value: "%(upload_date>%Y-%m-%d)s - %(title)s.%(ext)s", label: "Upload date - Title" },
    { value: "%(uploader)s/%(title)s.%(ext)s", label: "Channel folder / Title" },
  ];

  const MP3_BITRATES = [
    { value: "best", label: "Best (VBR ~245 kbps)", kbps: 245 },
    { value: "320", label: "320 kbps", kbps: 320 },
    { value: "256", label: "256 kbps", kbps: 256 },
    { value: "192", label: "192 kbps", kbps: 192 },
    { value: "128", label: "128 kbps", kbps: 128 },
  ];

  async function getSettings() {
    const { settings } = await chrome.storage.local.get("settings");
    return { ...DEFAULT_SETTINGS, ...(settings || {}) };
  }

  async function saveSettings(patch) {
    const current = await getSettings();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ settings: next });
    return next;
  }

  /** Returns { id, url } for a YouTube video URL, or null. */
  function parseVideoUrl(href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    let id = null;
    let shorts = false;
    if (host === "youtu.be") {
      id = u.pathname.slice(1).split("/")[0];
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      const m = u.pathname.match(/^\/(shorts|live|embed|v)\/([^/?#]+)/);
      if (m) {
        id = m[2];
        shorts = m[1] === "shorts";
      }
    }
    if (!id || !/^[\w-]{6,}$/.test(id)) return null;
    return {
      id,
      shorts,
      url: shorts ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    };
  }

  /** Returns { id, url, generic } for any web page, preferring the YouTube parser. */
  function parsePageUrl(href) {
    const yt = parseVideoUrl(href);
    if (yt) return yt;
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    if (u.hostname === "chromewebstore.google.com" || u.hostname === "chrome.google.com") return null;
    u.hash = "";
    return { id: u.href, url: u.href, generic: true };
  }

  function hostnameOf(href) {
    try {
      return new URL(href).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  }

  /** True when the hostname (or a parent domain) is listed in the "excluded sites" setting. */
  function isExcludedSite(hostname, excludedSites) {
    const host = String(hostname || "").toLowerCase().replace(/^www\./, "");
    return String(excludedSites || "")
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase().replace(/^(\*\.|www\.)/, ""))
      .filter(Boolean)
      .some((entry) => host === entry || host.endsWith(`.${entry}`));
  }

  function formatBytes(bytes, approx) {
    if (bytes == null || !isFinite(bytes) || bytes <= 0) return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    let n = bytes;
    while (n >= 1000 && i < units.length - 1) {
      n /= 1000;
      i++;
    }
    const value = n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1);
    return `${approx ? "~" : ""}${value} ${units[i]}`;
  }

  function formatDuration(seconds) {
    if (seconds == null || !isFinite(seconds)) return "";
    seconds = Math.max(0, Math.round(seconds));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const pad = (x) => String(x).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function formatSpeed(bps) {
    return bps ? `${formatBytes(bps)}/s` : "";
  }

  /** Parses "90", "1:30" or "1:02:03" into seconds. Returns null if empty, NaN if invalid. */
  function parseTime(text) {
    const t = String(text || "").trim();
    if (!t) return null;
    if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return NaN;
    return t.split(":").reduce((acc, part) => acc * 60 + parseFloat(part), 0);
  }

  function timeAgo(ts) {
    const diff = (Date.now() - ts) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
    if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
    return new Date(ts).toLocaleDateString();
  }

  const ERROR_HINTS = [
    [/confirm your age|age[- ]restricted|inappropriate for some users/i,
      "This video is age-restricted. Add a cookies file in Settings to download it."],
    [/not a bot|sign in to confirm/i,
      "The site asked to confirm you're not a bot. Add a cookies file in Settings, or try again later."],
    [/unsupported url/i, "No video was found on this page. Play the video, then try again."],
    [/\bdrm\b/i, "This video is DRM-protected and can't be downloaded."],
    [/login required|requires (authentication|login)|logged[- ]in/i,
      "This site needs you to be signed in. Add a cookies file from this site in Settings."],
    [/private video/i, "This video is private."],
    [/members[- ]only|join this channel/i, "This video is for channel members only. A cookies file from a member account is needed."],
    [/video unavailable|has been removed|no longer available/i, "This video is unavailable. It may have been removed or blocked in your country."],
    [/premieres? in|live event will begin|is_upcoming/i, "This video hasn't been released yet."],
    [/requested format is not available/i, "That quality is no longer available. Reload the formats and pick another one."],
    [/ffmpeg.*not (found|installed)|ffprobe.*not found/i, "FFmpeg is missing. Install it with: winget install Gyan.FFmpeg"],
    [/no space left|disk.*full/i, "Your disk is full."],
    [/permission denied|access is denied/i, "Windows denied access to the download folder. Choose another folder in Settings."],
    [/http error 403|forbidden/i, "The site refused the download (HTTP 403). Update yt-dlp in Settings and try again."],
    [/http error 404/i, "The video could not be found (HTTP 404). Reload the page and try again."],
    [/unable to download webpage|getaddrinfo|timed out|connection/i, "Network problem. Check your internet connection and try again."],
  ];

  function friendlyError(message, code) {
    const text = String(message || "Something went wrong.");
    if (code === "NO_HOST") {
      return "The helper app isn't installed yet. Run host\\install.ps1, then reload the extension.";
    }
    if (code === "HOST_EXIT" || /native host has exited/i.test(text)) {
      return "The helper app stopped unexpectedly. Make sure Python is installed, then run host\\install.ps1 again.";
    }
    for (const [pattern, hint] of ERROR_HINTS) {
      if (pattern.test(text)) return hint;
    }
    return text.replace(/^ERROR:\s*/, "").replace(/^\[[\w:]+\]\s*[^:\s]+:\s*/, "");
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  function resolveTheme(theme, systemDark) {
    if (theme === "light" || theme === "dark") return theme;
    const dark = systemDark ?? (global.matchMedia && global.matchMedia("(prefers-color-scheme: dark)").matches);
    return dark ? "dark" : "light";
  }

  function uid() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  const ICONS = {
    download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v9.59l3.3-3.3a1 1 0 1 1 1.4 1.42l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.42l3.3 3.3V4a1 1 0 0 1 1-1zM5 19a1 1 0 1 0 0 2h14a1 1 0 1 0 0-2H5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.7 5.3a1 1 0 0 0-1.4 1.4L10.6 12l-5.3 5.3a1 1 0 1 0 1.4 1.4l5.3-5.3 5.3 5.3a1 1 0 0 0 1.4-1.4L13.4 12l5.3-5.3a1 1 0 0 0-1.4-1.4L12 10.6 6.7 5.3z"/></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6a.5.5 0 0 0 .1-.6l-1.9-3.3a.5.5 0 0 0-.6-.2l-2.4 1a7.3 7.3 0 0 0-1.7-1l-.4-2.6a.5.5 0 0 0-.5-.4h-3.8a.5.5 0 0 0-.5.4l-.4 2.6a7.3 7.3 0 0 0-1.7 1l-2.4-1a.5.5 0 0 0-.6.2L2.5 8.8a.5.5 0 0 0 .1.6l2 1.6a7.5 7.5 0 0 0 0 2l-2 1.6a.5.5 0 0 0-.1.6l1.9 3.3c.1.2.4.3.6.2l2.4-1c.5.4 1.1.7 1.7 1l.4 2.6c0 .2.3.4.5.4h3.8c.2 0 .5-.2.5-.4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.4 1c.2.1.5 0 .6-.2l1.9-3.3a.5.5 0 0 0-.1-.6l-2-1.6zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>',
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h3.6c.6 0 1.2.2 1.7.7L12.2 6h6.3A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11z"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.8l10-6.4a1 1 0 0 0 0-1.6l-10-6.4A1 1 0 0 0 8 5.6z"/></svg>',
    retry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a8 8 0 0 0-7.4 5H3a1 1 0 0 0-.7 1.7l2.5 2.5a1 1 0 0 0 1.4 0l2.5-2.5A1 1 0 0 0 8 9H6.8A6 6 0 1 1 6 13a1 1 0 1 0-2 .2A8 8 0 1 0 12 4z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3a1 1 0 0 0-1 1v1H4a1 1 0 0 0 0 2h1l1 12.2A2 2 0 0 0 8 21h8a2 2 0 0 0 2-1.8L19 7h1a1 1 0 1 0 0-2h-4V4a1 1 0 0 0-1-1H9z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    music: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 3.5v11.8a3.2 3.2 0 1 1-2-3V7.4l-8 1.8v8.1a3.2 3.2 0 1 1-2-3V5.6a1 1 0 0 1 .8-1l10-2.1a1 1 0 0 1 1.2 1z"/></svg>',
    video: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 5A2.5 2.5 0 0 0 2 7.5v9A2.5 2.5 0 0 0 4.5 19h10a2.5 2.5 0 0 0 2.5-2.5v-1.8l3.5 2.4a1 1 0 0 0 1.5-.8V7.7a1 1 0 0 0-1.5-.8L17 9.3V7.5A2.5 2.5 0 0 0 14.5 5h-10z"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 16.2 5.3 12a1 1 0 1 0-1.4 1.4l4.9 4.9a1 1 0 0 0 1.4 0L20.1 8.4A1 1 0 1 0 18.7 7L9.5 16.2z"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1V8a3 3 0 0 0-3-3H8V4zM4 9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9z"/></svg>',
    globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.9a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8 8 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4H4.3zm.8 2h2.9c.3 1.3.8 2.5 1.4 3.6A8 8 0 0 1 5.1 16zM8 8H5.1a8 8 0 0 1 4.3-3.6C8.8 5.5 8.3 6.7 8 8zm4 12c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8 8 0 0 1 0 4h-3.4z"/></svg>',
    stream: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v2a1 1 0 1 1-2 0V6H6v12h4.5a1 1 0 1 1 0 2h-5A1.5 1.5 0 0 1 4 18.5v-13zm9 7.6a1 1 0 0 1 1.5-.9l6 3.9a1 1 0 0 1 0 1.7l-6 3.9a1 1 0 0 1-1.5-.9v-7.7z"/></svg>',
    link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0zM7.8 18.4a3.2 3.2 0 0 1-4.5-4.5l3-3a1 1 0 0 1 1.4 1.4l-3 3a1.2 1.2 0 0 0 1.7 1.7l3-3a1 1 0 0 1 1.4 1.4l-3 3zm9.9-5.3a1 1 0 0 1-1.4-1.4l3-3a1.2 1.2 0 0 0-1.7-1.7l-3 3a1 1 0 0 1-1.4-1.4l3-3a3.2 3.2 0 0 1 4.5 4.5l-3 3z"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 5.3a1 1 0 0 1 0 1.4L9.4 12l5.3 5.3a1 1 0 0 1-1.4 1.4l-6-6a1 1 0 0 1 0-1.4l6-6a1 1 0 0 1 1.4 0z"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3L10 15z"/></svg>',
  };

  global.YTDL = {
    HOST_NAME: "com.local.ytdl",
    DEFAULT_SETTINGS,
    FILENAME_TEMPLATES,
    MP3_BITRATES,
    ICONS,
    getSettings,
    saveSettings,
    parseVideoUrl,
    parsePageUrl,
    hostnameOf,
    isExcludedSite,
    formatBytes,
    formatDuration,
    formatSpeed,
    parseTime,
    timeAgo,
    friendlyError,
    escapeHtml,
    resolveTheme,
    uid,
  };
})(typeof self !== "undefined" ? self : globalThis);
