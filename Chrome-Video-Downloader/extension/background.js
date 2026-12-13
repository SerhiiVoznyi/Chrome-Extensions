/* Background service worker: talks to the native helper and manages the download queue. */
importScripts("ui/common.js");

const ACTIVE = new Set(["starting", "running", "processing"]);
const FINISHED = new Set(["done", "error", "canceled"]);
const HISTORY_LIMIT = 50;
const FORMAT_CACHE_MS = 10 * 60 * 1000;
const IDLE_DISCONNECT_MS = 60 * 1000;

let port = null;
let requestSeq = 0;
const pending = new Map();
const uiPorts = new Set();
const formatCache = new Map();
let jobs = [];
let hostStatus = { state: "unknown" };
let idleTimer = null;
let broadcastTimer = null;
let persistTimer = null;
let badgeDoneUntil = 0;
const tabMedia = new Map();
let mediaPersistTimer = null;

const ready = (async () => {
  const { jobs: saved = [], tabMedia: savedMedia = {} } = await chrome.storage.session.get(["jobs", "tabMedia"]);
  for (const [tabId, items] of Object.entries(savedMedia)) {
    const list = tabMedia.get(Number(tabId)) || new Map();
    for (const item of items) if (!list.has(item.url)) list.set(item.url, item);
    tabMedia.set(Number(tabId), list);
  }
  jobs = saved.map((j) =>
    ACTIVE.has(j.status)
      ? { ...j, status: "error", error: "Interrupted because the extension restarted. Click Retry." }
      : j
  );
  updateBadge();
  pump();
})();

// ---------------------------------------------------------------------------
// Native helper connection
// ---------------------------------------------------------------------------

function hostError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function connectHost() {
  if (port) return port;
  port = chrome.runtime.connectNative(YTDL.HOST_NAME);
  port.onMessage.addListener(onHostMessage);
  port.onDisconnect.addListener(() => {
    const message = chrome.runtime.lastError?.message || "The helper app stopped.";
    const code = /not found|forbidden|not registered/i.test(message) ? "NO_HOST" : "HOST_EXIT";
    port = null;
    hostStatus = { state: code === "NO_HOST" ? "missing" : "error", error: message, code };
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(hostError(message, code));
    }
    pending.clear();
    for (const job of jobs) {
      if (ACTIVE.has(job.status)) {
        Object.assign(job, { status: "error", error: YTDL.friendlyError(message, code), finishedAt: Date.now() });
      }
    }
    changed();
  });
  return port;
}

function hostRequest(type, payload = {}, timeoutMs = 150000) {
  return new Promise((resolve, reject) => {
    let p;
    try {
      p = connectHost();
    } catch (e) {
      reject(hostError(e.message, "NO_HOST"));
      return;
    }
    const id = ++requestSeq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(hostError("The helper did not respond in time.", "TIMEOUT"));
      scheduleIdleDisconnect();
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    clearTimeout(idleTimer);
    try {
      p.postMessage({ id, type, ...payload });
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(hostError(e.message, "HOST_EXIT"));
    }
  });
}

function scheduleIdleDisconnect() {
  clearTimeout(idleTimer);
  if (!port || pending.size || jobs.some((j) => ACTIVE.has(j.status))) return;
  idleTimer = setTimeout(() => {
    if (port && !pending.size && !jobs.some((j) => ACTIVE.has(j.status))) {
      port.disconnect();
      port = null;
    }
  }, IDLE_DISCONNECT_MS);
}

function onHostMessage(msg) {
  if (msg.id != null && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (hostStatus.state !== "ok") hostStatus = { ...hostStatus, state: "ok", error: null, code: null };
    if (msg.ok) p.resolve(msg.result);
    else p.reject(hostError(msg.error, msg.code));
    scheduleIdleDisconnect();
    return;
  }
  const job = jobs.find((j) => j.id === msg.jobId);
  if (!job) return;
  switch (msg.type) {
    case "progress":
      if (FINISHED.has(job.status)) return;
      Object.assign(job, {
        status: msg.stage === "processing" ? "processing" : "running",
        stageLabel: msg.label,
        percent: msg.percent ?? (msg.stage === "processing" ? 100 : job.percent),
        speed: msg.speed ?? null,
        eta: msg.eta ?? null,
        downloadedBytes: msg.downloadedBytes ?? job.downloadedBytes,
        totalBytes: msg.totalBytes ?? job.totalBytes,
      });
      changed();
      break;
    case "done":
      Object.assign(job, { status: "done", percent: 100, filepath: msg.filepath, finishedAt: Date.now(), speed: null, eta: null });
      onJobDone(job);
      break;
    case "error":
      Object.assign(job, { status: "error", error: YTDL.friendlyError(msg.error, msg.code), rawError: msg.error, finishedAt: Date.now() });
      onJobFailed(job);
      break;
    case "canceled":
      Object.assign(job, { status: "canceled", finishedAt: Date.now(), speed: null, eta: null });
      changed();
      pump();
      break;
  }
}

// ---------------------------------------------------------------------------
// Media detection: remembers video streams each tab loads, as a fallback for
// pages yt-dlp has no extractor for.
// ---------------------------------------------------------------------------

const MEDIA_EXT = /\.(m3u8|mpd|mp4|m4v|webm|mov|mkv|flv|mp3|m4a)$/i;
const SEGMENT_EXT = /\.(ts|m4s|aac|vtt|srt|key|jpg|jpeg|png|gif|webp)$/i;
const MEDIA_TYPE = /^(video\/|audio\/|application\/(x-mpegurl|vnd\.apple\.mpegurl|dash\+xml))/i;
const MIN_FILE_BYTES = 300 * 1000;
const MAX_MEDIA_PER_TAB = 40;
const KIND_RANK = { hls: 0, dash: 1, file: 2 };
const FALLBACK_CODES = new Set(["UNSUPPORTED", "YTDLP", "PLAYLIST"]);

function persistMedia() {
  clearTimeout(mediaPersistTimer);
  mediaPersistTimer = setTimeout(() => {
    const data = {};
    for (const [tabId, list] of tabMedia) data[tabId] = [...list.values()];
    chrome.storage.session.set({ tabMedia: data });
  }, 500);
}

function onMediaResponse(d) {
  if (d.tabId < 0 || !/^https?:/.test(d.url) || d.statusCode >= 400) return;
  let path;
  try {
    path = new URL(d.url).pathname;
  } catch {
    return;
  }
  if (SEGMENT_EXT.test(path)) return;
  const header = (name) => d.responseHeaders?.find((h) => h.name.toLowerCase() === name)?.value || "";
  const type = header("content-type").split(";")[0].trim();
  if (!MEDIA_TYPE.test(type) && !MEDIA_EXT.test(path)) return;
  if (/^video\/mp2t/i.test(type)) return;
  const probe = `${path} ${type}`;
  const kind = /m3u8|mpegurl/i.test(probe) ? "hls" : /\.mpd|dash/i.test(probe) ? "dash" : "file";
  const size = Number(header("content-range").split("/")[1]) || Number(header("content-length")) || null;
  if (kind === "file" && size && size < MIN_FILE_BYTES) return;

  const list = tabMedia.get(d.tabId) || new Map();
  const existing = list.get(d.url);
  if (existing) {
    if (size && !existing.size) existing.size = size;
    return;
  }
  const ext = (path.match(/\.(\w+)$/) || [])[1]?.toLowerCase() || "";
  list.set(d.url, {
    url: d.url,
    kind,
    type,
    ext: kind === "file" ? ext || type.split("/")[1] || "" : kind,
    audio: /^audio\//i.test(type) || /^(mp3|m4a)$/.test(ext),
    size,
    seenAt: Date.now(),
  });
  while (list.size > MAX_MEDIA_PER_TAB) list.delete(list.keys().next().value);
  tabMedia.set(d.tabId, list);
  persistMedia();
}

function mediaFor(tabId) {
  return [...(tabMedia.get(tabId)?.values() || [])].sort(
    (a, b) =>
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      Number(a.audio) - Number(b.audio) ||
      (b.size || 0) - (a.size || 0) ||
      a.seenAt - b.seenAt
  );
}

function clearTabMedia(tabId) {
  if (tabMedia.delete(tabId)) persistMedia();
}

chrome.webRequest.onResponseStarted.addListener(
  onMediaResponse,
  { urls: ["http://*/*", "https://*/*"], types: ["media", "xmlhttprequest", "other"] },
  ["responseHeaders"]
);

const tabPages = new Map();

function pageKey(href) {
  try {
    const u = new URL(href);
    return u.origin + u.pathname;
  } catch {
    return href;
  }
}

// Query or hash changes (timestamps, player state) keep the list; a new page clears it.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  const key = pageKey(change.url);
  const previous = tabPages.get(tabId);
  tabPages.set(tabId, key);
  if (previous === undefined ? change.status === "loading" : previous !== key) clearTabMedia(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  tabPages.delete(tabId);
  clearTabMedia(tabId);
});

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

function publicJob(job) {
  return { ...job };
}

async function createJob(request) {
  const settings = await YTDL.getSettings();
  const job = {
    id: YTDL.uid(),
    url: request.pageUrl || request.url,
    videoId: request.info?.id,
    title: request.info?.title || request.url,
    channel: request.info?.channel || "",
    site: request.info?.site || YTDL.hostnameOf(request.pageUrl || request.url),
    thumbnail: request.info?.thumbnail || "",
    duration: request.info?.duration || null,
    label: request.label || "",
    mode: request.host?.mode || "av",
    request,
    host: {
      ...request.host,
      url: request.url,
      referer: request.referer || undefined,
      folder: settings.folder,
      template: settings.template,
      cookies: settings.cookies,
    },
    status: "queued",
    percent: null,
    createdAt: Date.now(),
  };
  jobs.unshift(job);
  changed();
  pump();
  return job;
}

async function pump() {
  const settings = await YTDL.getSettings();
  const limit = Math.max(1, Number(settings.maxConcurrent) || 1);
  let active = jobs.filter((j) => ACTIVE.has(j.status)).length;
  const queued = jobs.filter((j) => j.status === "queued").reverse();
  for (const job of queued) {
    if (active >= limit) break;
    active++;
    startJob(job);
  }
  scheduleIdleDisconnect();
}

async function startJob(job) {
  Object.assign(job, { status: "starting", stageLabel: "Starting", error: null, percent: null });
  changed();
  const settings = await YTDL.getSettings();
  Object.assign(job.host, { folder: settings.folder, template: settings.template, cookies: settings.cookies });
  hostRequest("download", { jobId: job.id, ...job.host }, 30000)
    .then(() => {
      if (job.status === "starting") {
        job.status = "running";
        changed();
      }
    })
    .catch((err) => {
      if (FINISHED.has(job.status)) return;
      Object.assign(job, { status: "error", error: YTDL.friendlyError(err.message, err.code), finishedAt: Date.now() });
      onJobFailed(job);
    });
}

async function cancelJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  if (job.status === "queued") {
    Object.assign(job, { status: "canceled", finishedAt: Date.now() });
    changed();
    return;
  }
  if (ACTIVE.has(job.status)) {
    job.stageLabel = "Canceling";
    changed();
    try {
      await hostRequest("cancel", { jobId: id }, 15000);
    } catch {
      Object.assign(job, { status: "canceled", finishedAt: Date.now() });
      changed();
    }
  }
}

function retryJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job || !FINISHED.has(job.status)) return null;
  Object.assign(job, {
    id: YTDL.uid(),
    status: "queued",
    percent: null,
    error: null,
    rawError: null,
    filepath: null,
    finishedAt: null,
    createdAt: Date.now(),
  });
  changed();
  pump();
  return job;
}

async function onJobDone(job) {
  badgeDoneUntil = Date.now() + 8000;
  setTimeout(updateBadge, 8200);
  changed();
  pump();
  await addHistory(job);
  const settings = await YTDL.getSettings();
  if (settings.notifications) {
    chrome.notifications.create(`done:${job.id}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Download complete",
      message: job.title,
      contextMessage: job.label,
      buttons: [{ title: "Open file" }, { title: "Show in folder" }],
      priority: 0,
    });
  }
}

async function onJobFailed(job) {
  changed();
  pump();
  const settings = await YTDL.getSettings();
  if (settings.notifications) {
    chrome.notifications.create(`error:${job.id}`, {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Download failed",
      message: job.title,
      contextMessage: job.error || "",
      priority: 0,
    });
  }
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

async function getHistory() {
  const { history = [] } = await chrome.storage.local.get("history");
  return history;
}

async function addHistory(job) {
  const history = await getHistory();
  history.unshift({
    id: job.id,
    url: job.url,
    videoId: job.videoId,
    title: job.title,
    channel: job.channel,
    site: job.site,
    thumbnail: job.thumbnail,
    duration: job.duration,
    label: job.label,
    mode: job.mode,
    filepath: job.filepath,
    finishedAt: job.finishedAt || Date.now(),
    request: job.request,
  });
  await chrome.storage.local.set({ history: history.slice(0, HISTORY_LIMIT) });
}

async function findFilePath(id) {
  const job = jobs.find((j) => j.id === id);
  if (job?.filepath) return job.filepath;
  const entry = (await getHistory()).find((h) => h.id === id);
  return entry?.filepath || null;
}

// ---------------------------------------------------------------------------
// State broadcast, persistence and badge
// ---------------------------------------------------------------------------

function snapshot() {
  return { jobs: jobs.map(publicJob), hostStatus };
}

function changed() {
  updateBadge();
  if (!broadcastTimer) {
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      const state = { type: "state", ...snapshot() };
      for (const p of uiPorts) {
        try {
          p.postMessage(state);
        } catch {
          uiPorts.delete(p);
        }
      }
    }, 120);
  }
  if (!persistTimer) {
    persistTimer = setTimeout(() => {
      persistTimer = null;
      chrome.storage.session.set({ jobs: jobs.slice(0, 100) });
    }, 500);
  }
  scheduleIdleDisconnect();
}

function updateBadge() {
  const active = jobs.filter((j) => ACTIVE.has(j.status));
  const queued = jobs.filter((j) => j.status === "queued").length;
  let text = "";
  let color = "#4f46e5";
  if (active.length) {
    const withPercent = active.filter((j) => j.percent != null);
    if (withPercent.length) {
      const avg = withPercent.reduce((s, j) => s + j.percent, 0) / withPercent.length;
      text = `${Math.floor(avg)}%`;
    } else {
      text = "...";
    }
  } else if (queued) {
    text = String(queued);
    color = "#606060";
  } else if (Date.now() < badgeDoneUntil) {
    text = "\u2713";
    color = "#1e9e4a";
  }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: "#ffffff" });
  chrome.action.setTitle({
    title: active.length
      ? `Video Downloader - ${active.length} downloading${queued ? `, ${queued} queued` : ""}`
      : "Video Downloader",
  });
}

// ---------------------------------------------------------------------------
// Messages from the popup, options page and content script
// ---------------------------------------------------------------------------

async function getFormats(url, force, referer) {
  const key = `${url}|${referer || ""}`;
  const cached = formatCache.get(key);
  if (!force && cached && Date.now() - cached.at < FORMAT_CACHE_MS) return cached.info;
  const settings = await YTDL.getSettings();
  const info = await hostRequest("getFormats", { url, referer, cookies: settings.cookies }, 150000);
  formatCache.set(key, { info, at: Date.now() });
  if (formatCache.size > 30) formatCache.delete(formatCache.keys().next().value);
  return info;
}

const handlers = {
  async getState() {
    return snapshot();
  },
  async getFormats({ url, force, referer, tabId }, sender) {
    const tab = tabId ?? sender.tab?.id;
    try {
      return { info: await getFormats(url, force, referer) };
    } catch (err) {
      const media = !referer && tab != null ? mediaFor(tab) : [];
      if (!referer && tab != null && FALLBACK_CODES.has(err.code) && (media.length || err.code === "UNSUPPORTED")) {
        return { info: null, media, pageUrl: url, reason: YTDL.friendlyError(err.message, err.code) };
      }
      throw err;
    }
  },
  async getPageMedia({ tabId }, sender) {
    return { media: mediaFor(tabId ?? sender.tab?.id) };
  },
  async startDownload({ request }) {
    return { job: publicJob(await createJob(request)) };
  },
  async cancel({ jobId }) {
    await cancelJob(jobId);
    return {};
  },
  async retry({ jobId }) {
    const job = retryJob(jobId);
    return { job: job && publicJob(job) };
  },
  async removeJob({ jobId }) {
    jobs = jobs.filter((j) => j.id !== jobId || ACTIVE.has(j.status));
    changed();
    return {};
  },
  async clearFinished() {
    jobs = jobs.filter((j) => !FINISHED.has(j.status));
    changed();
    return {};
  },
  async redownload({ historyId }) {
    const entry = (await getHistory()).find((h) => h.id === historyId);
    if (!entry?.request) throw hostError("This history entry can't be downloaded again.", "BAD_REQUEST");
    return { job: publicJob(await createJob(entry.request)) };
  },
  async removeHistory({ historyId }) {
    const history = (await getHistory()).filter((h) => h.id !== historyId);
    await chrome.storage.local.set({ history });
    return {};
  },
  async clearHistory() {
    await chrome.storage.local.set({ history: [] });
    return {};
  },
  async openFile({ path, jobId }) {
    await hostRequest("openFile", { path: path || (await findFilePath(jobId)) }, 15000);
    return {};
  },
  async openFolder({ path, jobId }) {
    const settings = await YTDL.getSettings();
    const target = path || (jobId && (await findFilePath(jobId))) || settings.folder;
    await hostRequest("openFolder", { path: target }, 15000);
    return {};
  },
  async ping() {
    const result = await hostRequest("ping", {}, 30000);
    hostStatus = { state: "ok", versions: result };
    changed();
    return { versions: result };
  },
  async updateYtDlp() {
    formatCache.clear();
    return await hostRequest("updateYtDlp", {}, 320000);
  },
  async pickFolder({ initial }) {
    return await hostRequest("pickFolder", { initial }, 600000);
  },
  async pickFile({ initial }) {
    return await hostRequest("pickFile", { initial }, 600000);
  },
  async openOptions() {
    await chrome.runtime.openOptionsPage();
    return {};
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  ready
    .then(() => handler(msg, sender))
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) =>
      sendResponse({
        ok: false,
        code: err.code || "ERROR",
        error: YTDL.friendlyError(err.message, err.code),
        rawError: err.message,
      })
    );
  return true;
});

chrome.runtime.onConnect.addListener((p) => {
  if (p.name !== "ui") return;
  uiPorts.add(p);
  p.onDisconnect.addListener(() => uiPorts.delete(p));
  ready.then(() => p.postMessage({ type: "state", ...snapshot() }));
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  const [, id] = notificationId.split(":");
  const path = await findFilePath(id);
  if (!path) return;
  hostRequest(buttonIndex === 0 ? "openFile" : "openFolder", { path }, 15000).catch(() => {});
  chrome.notifications.clear(notificationId);
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const [kind, id] = notificationId.split(":");
  if (kind === "done") {
    const path = await findFilePath(id);
    if (path) hostRequest("openFolder", { path }, 15000).catch(() => {});
  }
  chrome.notifications.clear(notificationId);
});

// ---------------------------------------------------------------------------
// Right-click menu
// ---------------------------------------------------------------------------

const MENU_ID = "download-video";

async function syncContextMenu() {
  const settings = await YTDL.getSettings();
  await chrome.contextMenus.removeAll();
  if (!settings.contextMenu) return;
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "Download video",
    contexts: ["page", "video", "link"],
    documentUrlPatterns: ["http://*/*", "https://*/*"],
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id == null) return;
  const url = info.linkUrl && /^https?:/.test(info.linkUrl) ? info.linkUrl : info.pageUrl || tab.url;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "openDownloader", url }, { frameId: 0 });
  } catch {
    // No content script in this tab (opened before the extension loaded): use the popup instead.
    await chrome.storage.session.set({ popupRequest: { url, tabId: tab.id, at: Date.now() } });
    chrome.action.openPopup?.().catch(() => {});
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  const before = changes.settings.oldValue?.contextMenu;
  const after = changes.settings.newValue?.contextMenu;
  if (before !== after) syncContextMenu();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install") {
    const { settings } = await chrome.storage.local.get("settings");
    if (!settings) await chrome.storage.local.set({ settings: YTDL.DEFAULT_SETTINGS });
    chrome.runtime.openOptionsPage();
  }
  syncContextMenu();
});
