"use strict";

const $ = (selector) => document.querySelector(selector);
const { ICONS, escapeHtml: esc } = YTDL;

let settings = null;
let picker = null;
let currentVideo = null;
let currentTab = null;
let mediaContext = null;
let myJobId = null;
let jobs = [];
let historyItems = [];
let toastTimer = null;

async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error("No response from the extension.");
  if (!res.ok) {
    const err = new Error(res.error);
    err.code = res.code;
    throw err;
  }
  return res;
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("pp-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("pp-show"), 3000);
}

function applyTheme() {
  document.body.dataset.theme = YTDL.resolveTheme(settings.theme);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function showTab(name) {
  for (const btn of document.querySelectorAll(".pp-tabs button")) {
    const active = btn.dataset.tab === name;
    btn.classList.toggle("pp-active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const panel of document.querySelectorAll(".pp-panel")) {
    panel.hidden = panel.id !== `tab-${name}`;
  }
}

// ---------------------------------------------------------------------------
// Download tab
// ---------------------------------------------------------------------------

function renderNoPage() {
  const panel = $("#tab-download");
  panel.innerHTML = `
    <div class="pp-empty">
      <div class="ytdl-state-icon">${ICONS.globe}</div>
      <h3>Open a page with a video</h3>
      <p class="ytdl-muted">Go to any page with a video and click this icon to choose a quality. You can also hover a video and click <strong>Download</strong>, or right-click the page.</p>
      <div class="pp-divider">or paste a link</div>
      <form class="pp-url-form" id="url-form">
        <input type="url" class="ytdl-input" id="url-input" placeholder="https://\u2026" autocomplete="off">
        <button type="submit" class="ytdl-btn">Next</button>
      </form>
      <p class="ytdl-muted pp-sites">Works with YouTube, Vimeo, X, Reddit, TikTok, Twitch, Dailymotion and many more sites.</p>
    </div>`;
  $("#url-form").addEventListener("submit", (e) => {
    e.preventDefault();
    openUrl($("#url-input").value.trim());
  });
}

function openUrl(url) {
  const video = YTDL.parsePageUrl(url);
  if (!video) {
    toast("That doesn't look like a web link. It should start with https://");
    return;
  }
  openPicker(video, null);
}

function openPicker(video, tab) {
  currentVideo = video;
  currentTab = tab;
  mediaContext = null;
  const panel = $("#tab-download");
  panel.innerHTML = "";
  picker = new YTDL.Picker(panel, {
    settings,
    onDownload: startDownload,
    onReload: () => (mediaContext ? pickMedia(mediaContext.item, mediaContext.pageUrl, true) : loadFormats(true)),
    onOpenSettings: () => chrome.runtime.openOptionsPage(),
    onJobAction: jobAction,
    onPickMedia: (item, pageUrl) => pickMedia(item, pageUrl, false),
    onRefreshMedia: refreshMedia,
    onOpenUrl: openUrl,
  });
  loadFormats(false);
}

function showMyJob() {
  const mine = jobs.find((j) => j.id === myJobId);
  if (mine) picker.showJob(mine);
}

async function loadFormats(force) {
  mediaContext = null;
  const host = YTDL.hostnameOf(currentVideo.url);
  picker.setLoading(currentVideo.generic ? `Looking for videos on ${host}\u2026` : undefined);
  try {
    const res = await send("getFormats", { url: currentVideo.url, force, tabId: currentTab?.id });
    if (res.info) {
      picker.setInfo(res.info, { pageUrl: currentVideo.url });
      showMyJob();
    } else {
      picker.setMedia(res.media, { pageUrl: res.pageUrl || currentVideo.url, reason: res.reason });
    }
  } catch (err) {
    picker.setError(err.message, { code: err.code });
  }
}

async function pickMedia(item, pageUrl, force) {
  mediaContext = { item, pageUrl };
  picker.setLoading("Reading stream qualities\u2026");
  try {
    const { info } = await send("getFormats", { url: item.url, referer: pageUrl, force });
    picker.setInfo(info, { pageUrl, referer: pageUrl, pageTitle: currentTab?.title, fromMedia: true });
    showMyJob();
  } catch (err) {
    picker.setError(err.message, { code: err.code });
  }
}

async function refreshMedia() {
  if (currentTab?.id == null) return loadFormats(true);
  try {
    const { media } = await send("getPageMedia", { tabId: currentTab.id });
    picker.setMedia(media, { pageUrl: currentVideo.url, reason: picker.media?.reason });
    if (!media.length) toast("Still nothing. Play the video on the page, then try again.");
  } catch (err) {
    toast(err.message);
  }
}

async function startDownload(request) {
  const { job } = await send("startDownload", { request });
  myJobId = job.id;
  picker.showJob(job);
  const busy = jobs.filter((j) => ["starting", "running", "processing"].includes(j.status)).length;
  toast(busy >= settings.maxConcurrent ? "Added to the queue." : "Download started.");
}

async function jobAction(action, jobId) {
  try {
    if (action === "cancel") await send("cancel", { jobId });
    else if (action === "retry") {
      const { job } = await send("retry", { jobId });
      if (job && myJobId === jobId) myJobId = job.id;
    } else if (action === "open") await send("openFile", { jobId });
    else if (action === "folder") await send("openFolder", { jobId });
    else if (action === "remove") await send("removeJob", { jobId });
  } catch (err) {
    toast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Queue tab
// ---------------------------------------------------------------------------

function renderQueue() {
  const list = $("#queue-list");
  const active = jobs.filter((j) => ["queued", "starting", "running", "processing"].includes(j.status));
  const finished = jobs.length - active.length;

  const count = $("#queue-count");
  count.hidden = active.length === 0;
  count.textContent = String(active.length);

  $("#queue-toolbar").hidden = jobs.length === 0;
  $("#clear-finished").hidden = finished === 0;
  $("#queue-summary").textContent = active.length
    ? `${active.length} active${finished ? `, ${finished} finished` : ""}`
    : `${finished} finished`;

  if (!jobs.length) {
    list.innerHTML = `
      <div class="pp-empty">
        <div class="ytdl-state-icon">${ICONS.download}</div>
        <h3>No downloads yet</h3>
        <p class="ytdl-muted">Downloads you start appear here with live progress. They keep going even if you close this popup.</p>
      </div>`;
    return;
  }
  list.innerHTML = jobs.map((job) => YTDL.renderJobCard(job, { removable: true })).join("");
}

// ---------------------------------------------------------------------------
// History tab
// ---------------------------------------------------------------------------

function renderHistory() {
  const list = $("#history-list");
  const query = $("#history-search").value.trim().toLowerCase();
  $("#history-toolbar").hidden = historyItems.length === 0;
  const items = query
    ? historyItems.filter((h) => `${h.title} ${h.channel} ${h.site || ""} ${h.label}`.toLowerCase().includes(query))
    : historyItems;

  if (!historyItems.length) {
    list.innerHTML = `
      <div class="pp-empty">
        <div class="ytdl-state-icon">${ICONS.folder}</div>
        <h3>History is empty</h3>
        <p class="ytdl-muted">Finished downloads are listed here so you can open them or download them again.</p>
      </div>`;
    return;
  }
  if (!items.length) {
    list.innerHTML = `<p class="ytdl-muted ytdl-center">Nothing matches "${esc(query)}".</p>`;
    return;
  }
  list.innerHTML = items.map((h) => `
    <div class="pp-history-item" data-history-id="${esc(h.id)}">
      ${h.thumbnail
        ? `<img src="${esc(h.thumbnail)}" alt="" loading="lazy">`
        : `<span class="pp-history-thumb-empty" aria-hidden="true">${ICONS.video}</span>`}
      <div class="pp-history-body">
        <button type="button" class="pp-history-title" data-haction="watch" title="Open page: ${esc(h.title)}">${esc(h.title)}</button>
        <div class="pp-history-meta">${h.site ? `<span class="pp-site">${esc(h.site)}</span>` : ""}${esc(h.label)} \u00b7 ${esc(YTDL.timeAgo(h.finishedAt))}</div>
        <div class="ytdl-job-actions">
          <button type="button" class="ytdl-btn ytdl-btn-small ytdl-btn-accent" data-haction="open">${ICONS.play}<span>Open</span></button>
          <button type="button" class="ytdl-btn ytdl-btn-small" data-haction="folder">${ICONS.folder}<span>Folder</span></button>
          <button type="button" class="ytdl-btn ytdl-btn-small" data-haction="again">${ICONS.retry}<span>Again</span></button>
          <button type="button" class="ytdl-btn ytdl-btn-small ytdl-btn-icon-only" data-haction="remove" title="Remove from history">${ICONS.trash}<span>Remove</span></button>
        </div>
      </div>
    </div>`).join("");
}

async function historyAction(action, id) {
  const item = historyItems.find((h) => h.id === id);
  if (!item) return;
  try {
    if (action === "watch") chrome.tabs.create({ url: item.url });
    else if (action === "open") await send("openFile", { path: item.filepath });
    else if (action === "folder") await send("openFolder", { path: item.filepath });
    else if (action === "again") {
      await send("redownload", { historyId: id });
      showTab("queue");
      toast("Downloading again.");
    } else if (action === "remove") await send("removeHistory", { historyId: id });
  } catch (err) {
    toast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function onState(state) {
  jobs = state.jobs || [];
  renderQueue();
  if (picker && myJobId) {
    const mine = jobs.find((j) => j.id === myJobId);
    if (mine) picker.showJob(mine);
  }
}

async function init() {
  settings = await YTDL.getSettings();
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

  $("#open-settings").innerHTML = ICONS.gear;
  $("#open-folder").innerHTML = ICONS.folder;
  $("#open-settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("#open-folder").addEventListener("click", () => send("openFolder", {}).catch((e) => toast(e.message)));

  for (const btn of document.querySelectorAll(".pp-tabs button")) {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  }

  $("#queue-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (btn) jobAction(btn.dataset.action, btn.dataset.jobId);
  });
  $("#clear-finished").addEventListener("click", () => send("clearFinished").catch((e) => toast(e.message)));

  $("#history-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-haction]");
    const item = e.target.closest("[data-history-id]");
    if (btn && item) historyAction(btn.dataset.haction, item.dataset.historyId);
  });
  $("#history-search").addEventListener("input", renderHistory);
  $("#clear-history").addEventListener("click", async () => {
    if (confirm("Clear the download history? Your files are not deleted.")) await send("clearHistory");
  });

  ({ history: historyItems = [] } = await chrome.storage.local.get("history"));
  renderHistory();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.history) {
      historyItems = changes.history.newValue || [];
      renderHistory();
    }
    if (changes.settings) {
      settings = { ...YTDL.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      applyTheme();
      picker?.setSettings(settings);
    }
  });

  const port = chrome.runtime.connect({ name: "ui" });
  port.onMessage.addListener((msg) => {
    if (msg.type === "state") onState(msg);
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { popupRequest } = await chrome.storage.session.get("popupRequest").catch(() => ({}));
  if (popupRequest) chrome.storage.session.remove("popupRequest");
  const fromMenu = popupRequest && popupRequest.tabId === tab?.id && Date.now() - popupRequest.at < 30000;
  const video = YTDL.parsePageUrl(fromMenu ? popupRequest.url : tab?.url || "");
  if (video) {
    const onTabPage = video.url === YTDL.parsePageUrl(tab?.url || "")?.url;
    openPicker(video, onTabPage ? tab : null);
  } else {
    renderNoPage();
    const { jobs: current = [] } = await send("getState").catch(() => ({}));
    if (current.some((j) => ["queued", "starting", "running", "processing"].includes(j.status))) showTab("queue");
  }
}

init();
