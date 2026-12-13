/* Adds a Download button to YouTube video and Shorts pages, and opens the quality picker in a modal. */
(() => {
  "use strict";

  if (window.top !== window || window.__ytdlContentLoaded) return;
  window.__ytdlContentLoaded = true;

  const { ICONS } = YTDL;
  const FLOATING_DELAY_MS = 3000;

  const WATCH_ANCHORS = [
    ["ytd-watch-metadata #top-level-buttons-computed", "append"],
    ["ytd-watch-metadata #actions-inner #menu", "before"],
    ["ytd-watch-metadata #actions", "prepend"],
    ["ytd-video-primary-info-renderer #top-level-buttons-computed", "append"],
  ];
  const SHORTS_ANCHORS = [
    ["ytd-reel-video-renderer[is-active] #actions", "prepend"],
    ["ytd-shorts [is-active] #actions", "prepend"],
    ["ytd-reel-video-renderer[is-active] reel-action-bar-view-model", "prepend"],
  ];

  const BUTTON_CSS = `
    :host { all: initial; }
    button {
      display: inline-flex; align-items: center; gap: 6px;
      height: 36px; padding: 0 16px; border: 0; border-radius: 18px;
      background: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.05));
      color: var(--yt-spec-text-primary, #0f0f0f);
      font: 500 14px/36px Roboto, Arial, sans-serif;
      cursor: pointer; white-space: nowrap;
      transition: background 0.15s;
    }
    button:hover { background: var(--yt-spec-button-chip-background-hover, rgba(0, 0, 0, 0.1)); }
    button:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
    svg { width: 20px; height: 20px; fill: currentColor; }
    button.shorts {
      flex-direction: column; gap: 4px; height: auto; padding: 0;
      background: none; color: var(--yt-spec-text-primary, #fff);
      font-size: 12px; line-height: 16px;
    }
    button.shorts svg {
      width: 24px; height: 24px; padding: 12px; box-sizing: content-box; border-radius: 50%;
      background: var(--yt-spec-badge-chip-background, rgba(255, 255, 255, 0.12));
    }
    button.shorts:hover svg { background: var(--yt-spec-button-chip-background-hover, rgba(255, 255, 255, 0.2)); }
    button.floating {
      position: fixed; right: 24px; bottom: 24px; z-index: 2147483646;
      height: 44px; padding: 0 18px; border-radius: 22px;
      background: #4f46e5; color: #fff;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
    }
    button.floating:hover { background: #4338ca; }
  `;

  let settings = { ...YTDL.DEFAULT_SETTINGS };
  let buttonHost = null;
  let floatingHost = null;
  let checkTimer = null;
  let floatingTimer = null;
  let navigatedAt = Date.now();

  // -------------------------------------------------------------------------
  // Download button
  // -------------------------------------------------------------------------

  function createButton(kind) {
    const host = document.createElement("ytdl-download-button");
    host.className = `ytdl-host-${kind}`;
    host.dataset.kind = kind;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${BUTTON_CSS}</style>
      <button type="button" class="${kind}" title="Download video or audio" aria-label="Download video or audio">
        ${ICONS.download}<span>Download</span>
      </button>`;
    root.querySelector("button").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openModal();
    });
    return host;
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  function removeButtons() {
    buttonHost?.remove();
    floatingHost?.remove();
    buttonHost = null;
    floatingHost = null;
  }

  function isPlaced(host, anchor, where) {
    if (!host?.isConnected) return false;
    return where === "before" ? host.nextElementSibling === anchor : host.parentElement === anchor;
  }

  function ensureButton() {
    if (!YTDL.extensionAlive()) {
      removeButtons();
      observer.disconnect();
      return;
    }
    const video = YTDL.parseVideoUrl(location.href);
    if (!settings.showPageButton || !video) {
      removeButtons();
      return;
    }
    const kind = video.shorts ? "shorts" : "inline";
    const anchors = location.hostname.startsWith("m.") ? [] : video.shorts ? SHORTS_ANCHORS : WATCH_ANCHORS;
    for (const [selector, where] of anchors) {
      const anchor = document.querySelector(selector);
      if (!anchor || !isVisible(anchor)) continue;
      if (!(buttonHost?.dataset.kind === kind && isPlaced(buttonHost, anchor, where))) {
        buttonHost?.remove();
        buttonHost = createButton(kind);
        if (where === "append") anchor.appendChild(buttonHost);
        else if (where === "before") anchor.parentElement.insertBefore(buttonHost, anchor);
        else anchor.prepend(buttonHost);
      }
      floatingHost?.remove();
      floatingHost = null;
      return;
    }
    buttonHost?.remove();
    buttonHost = null;
    if (Date.now() - navigatedAt < FLOATING_DELAY_MS) {
      if (!floatingTimer) {
        floatingTimer = setTimeout(() => {
          floatingTimer = null;
          scheduleCheck();
        }, FLOATING_DELAY_MS);
      }
      return;
    }
    if (!floatingHost?.isConnected) {
      floatingHost = createButton("floating");
      document.body.appendChild(floatingHost);
    }
  }

  function scheduleCheck() {
    if (checkTimer) return;
    checkTimer = setTimeout(() => {
      checkTimer = null;
      ensureButton();
    }, 400);
  }

  const observer = new MutationObserver(scheduleCheck);

  // -------------------------------------------------------------------------
  // Modal
  // -------------------------------------------------------------------------

  function openModal(url = location.href) {
    const video = YTDL.parsePageUrl(url);
    if (video) YTDL.openModal(video);
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------

  function onNavigate() {
    navigatedAt = Date.now();
    const video = YTDL.parseVideoUrl(location.href);
    const modal = YTDL.currentModal();
    if (modal && (!video || video.id !== modal.videoId)) modal.close();
    scheduleCheck();
  }

  async function init() {
    settings = await YTDL.getSettings();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      settings = { ...YTDL.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      scheduleCheck();
    });
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type !== "openDownloader") return false;
      openModal(msg.url || location.href);
      sendResponse({ ok: true });
      return false;
    });
    document.addEventListener("yt-navigate-finish", onNavigate);
    window.addEventListener("popstate", onNavigate);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    ensureButton();
  }

  init();
})();
