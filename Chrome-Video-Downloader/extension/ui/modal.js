/* In-page download modal, shared by the YouTube and generic content scripts. */
(function (global) {
  "use strict";

  if (global.YTDL.openModal) return;

  const { ICONS } = global.YTDL;

  const MODAL_CSS = `
    .backdrop {
      position: fixed; inset: 0; z-index: 2147483647;
      display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, 0.55);
      opacity: 0; transition: opacity 0.15s;
    }
    .backdrop.ready { opacity: 1; }
    .dialog {
      width: min(440px, calc(100vw - 32px));
      max-height: calc(100vh - 48px);
      display: flex; flex-direction: column;
      background: var(--ytdl-bg);
      border-radius: 16px;
      box-shadow: var(--ytdl-shadow);
      overflow: hidden;
      transform: translateY(10px) scale(0.98);
      transition: transform 0.18s ease;
    }
    .ready .dialog { transform: none; }
    .header { display: flex; align-items: center; gap: 8px; padding: 14px 16px 6px; }
    .header img { width: 24px; height: 24px; }
    .header .title { flex: 1; font-weight: 700; font-size: 16px; }
    .header .ytdl-btn { border-color: transparent; background: transparent; width: 32px; height: 32px; border-radius: 16px; }
    .header .ytdl-btn:hover { background: var(--ytdl-surface); }
    .body { padding: 10px 16px 16px; overflow-y: auto; overscroll-behavior: contain; }
    .footer { padding: 10px 16px; border-top: 1px solid var(--ytdl-border); font-size: 12px; text-align: center; }
  `;

  let settings = { ...global.YTDL.DEFAULT_SETTINGS };
  let modal = null;
  let initialized = false;

  function alive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }

  async function send(type, payload = {}) {
    if (!alive()) throw new Error("The extension was updated or reloaded. Refresh this page to keep using it.");
    const res = await chrome.runtime.sendMessage({ type, ...payload });
    if (!res) throw new Error("No response from the extension.");
    if (!res.ok) {
      const err = new Error(res.error);
      err.code = res.code;
      throw err;
    }
    return res;
  }

  function isYouTube() {
    return /(^|\.)youtube\.com$/.test(location.hostname);
  }

  function pageTheme() {
    if (settings.theme === "light" || settings.theme === "dark") return settings.theme;
    if (isYouTube()) return document.documentElement.hasAttribute("dark") ? "dark" : "light";
    return global.YTDL.resolveTheme("system");
  }

  async function init() {
    if (initialized) return;
    initialized = true;
    settings = await global.YTDL.getSettings();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      settings = { ...global.YTDL.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      modal?.setTheme(pageTheme());
      modal?.setSettings(settings);
    });
    // Keep the site's keyboard shortcuts from firing while typing in the modal.
    window.addEventListener(
      "keydown",
      (e) => {
        if (modal && e.composedPath().includes(modal.host) && e.key !== "Escape") e.stopImmediatePropagation();
      },
      true
    );
  }

  function createModal(video) {
    const host = document.createElement("ytdl-modal-root");
    host.style.setProperty("all", "initial", "important");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <link rel="stylesheet" href="${chrome.runtime.getURL("ui/picker.css")}">
      <style>${MODAL_CSS}</style>
      <div class="ytdl-root backdrop" data-theme="${pageTheme()}">
        <div class="dialog" role="dialog" aria-modal="true" aria-label="Download video">
          <div class="header">
            <img src="${chrome.runtime.getURL("icons/icon32.png")}" alt="">
            <div class="title">Download</div>
            <button type="button" class="ytdl-btn ytdl-btn-icon-only" data-modal="settings" title="Settings">${ICONS.gear}</button>
            <button type="button" class="ytdl-btn ytdl-btn-icon-only" data-modal="close" title="Close (Esc)">${ICONS.close}</button>
          </div>
          <div class="body"></div>
          <div class="footer ytdl-muted">Downloads keep running in the background. Check progress anytime from the toolbar icon.</div>
        </div>
      </div>`;
    document.documentElement.appendChild(host);

    const backdrop = root.querySelector(".backdrop");
    const body = root.querySelector(".body");
    let myJobId = null;
    let port = null;
    let mediaContext = null;

    const showReady = () => backdrop.classList.add("ready");
    root.querySelector("link").addEventListener("load", showReady);
    setTimeout(showReady, 400);

    const picker = new global.YTDL.Picker(body, {
      settings,
      onDownload: async (request) => {
        const { job } = await send("startDownload", { request });
        myJobId = job.id;
        picker.showJob(job);
      },
      onReload: () => (mediaContext ? pickMedia(mediaContext.item, mediaContext.pageUrl, true) : load(true)),
      onOpenSettings: () => send("openOptions").catch((e) => picker.flash(e.message)),
      onJobAction: async (action, jobId) => {
        try {
          if (action === "cancel") await send("cancel", { jobId });
          else if (action === "retry") {
            const { job } = await send("retry", { jobId });
            if (job) myJobId = job.id;
          } else if (action === "open") await send("openFile", { jobId });
          else if (action === "folder") await send("openFolder", { jobId });
        } catch (err) {
          picker.flash(err.message);
        }
      },
      onPickMedia: (item, pageUrl) => pickMedia(item, pageUrl, false),
      onRefreshMedia: refreshMedia,
    });

    async function load(force) {
      mediaContext = null;
      picker.setLoading(video.generic ? `Looking for videos on ${global.YTDL.hostnameOf(video.url)}\u2026` : undefined);
      try {
        const res = await send("getFormats", { url: video.url, force });
        if (res.info) picker.setInfo(res.info, { pageUrl: video.url });
        else picker.setMedia(res.media, { pageUrl: res.pageUrl || video.url, reason: res.reason });
      } catch (err) {
        picker.setError(err.message, { code: err.code });
      }
    }

    async function pickMedia(item, pageUrl, force) {
      mediaContext = { item, pageUrl };
      picker.setLoading("Reading stream qualities\u2026");
      try {
        const { info } = await send("getFormats", { url: item.url, referer: pageUrl, force });
        picker.setInfo(info, { pageUrl, referer: pageUrl, pageTitle: document.title, fromMedia: true });
      } catch (err) {
        picker.setError(err.message, { code: err.code });
      }
    }

    async function refreshMedia() {
      try {
        const { media } = await send("getPageMedia");
        picker.setMedia(media, { pageUrl: video.url, reason: picker.media?.reason });
        if (!media.length) picker.flash("Still nothing. Play the video on the page, then try again.");
      } catch (err) {
        picker.flash(err.message);
      }
    }

    function connect() {
      if (!alive()) return;
      port = chrome.runtime.connect({ name: "ui" });
      port.onMessage.addListener((msg) => {
        if (msg.type !== "state" || !myJobId) return;
        const job = msg.jobs.find((j) => j.id === myJobId);
        if (job) picker.showJob(job);
      });
      port.onDisconnect.addListener(() => {
        port = null;
        if (modal?.host === host) setTimeout(connect, 500);
      });
    }

    function stopKeys(e) {
      if (e.type === "keydown" && e.key === "Escape") {
        e.preventDefault();
        close();
      }
      e.stopPropagation();
    }

    function close() {
      for (const type of ["keydown", "keyup", "keypress"]) host.removeEventListener(type, stopKeys);
      if (modal?.host === host) modal = null;
      try {
        port?.disconnect();
      } catch {
        /* already disconnected */
      }
      port = null;
      backdrop.classList.remove("ready");
      setTimeout(() => host.remove(), 160);
    }

    for (const type of ["keydown", "keyup", "keypress"]) host.addEventListener(type, stopKeys);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) close();
    });
    root.querySelector('[data-modal="close"]').addEventListener("click", close);
    root.querySelector('[data-modal="settings"]').addEventListener("click", () => {
      send("openOptions").catch((e) => picker.flash(e.message));
    });

    connect();
    load(false);
    setTimeout(() => root.querySelector('[data-modal="close"]').focus(), 50);

    return {
      host,
      videoId: video.id,
      close,
      setTheme: (theme) => (backdrop.dataset.theme = theme),
      setSettings: (s) => picker.setSettings(s),
    };
  }

  /** Opens the download modal for a page or video URL. */
  async function openModal(video) {
    if (!video?.url) return null;
    await init();
    modal?.close();
    modal = createModal(video);
    return modal;
  }

  global.YTDL.openModal = openModal;
  global.YTDL.currentModal = () => modal;
  global.YTDL.extensionAlive = alive;
})(typeof self !== "undefined" ? self : globalThis);
