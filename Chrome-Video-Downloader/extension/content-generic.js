/* On sites other than YouTube: shows a Download pill over the video under the mouse, and opens the download modal. */
(() => {
  "use strict";

  if (window.top !== window || window.__ytdlGenericLoaded) return;
  window.__ytdlGenericLoaded = true;

  const { ICONS } = YTDL;
  const MIN_WIDTH = 200;
  const MIN_HEIGHT = 120;
  const HIDE_DELAY_MS = 1500;
  const INSET = 10;

  const PILL_CSS = `
    :host { all: initial; }
    button {
      position: fixed; z-index: 2147483646; top: 0; left: 0;
      display: inline-flex; align-items: center; gap: 6px;
      height: 32px; padding: 0 14px 0 11px; border: 0; border-radius: 16px;
      background: rgba(79, 70, 229, 0.94); color: #fff;
      font: 600 13px/32px "Segoe UI", Roboto, system-ui, -apple-system, Arial, sans-serif;
      letter-spacing: 0.1px; white-space: nowrap; cursor: pointer;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
      backdrop-filter: blur(4px);
      opacity: 0; pointer-events: none; transform: translateY(-4px);
      transition: opacity 0.15s ease, transform 0.15s ease, background 0.15s;
    }
    button.visible { opacity: 1; pointer-events: auto; transform: none; }
    button:hover { background: #4338ca; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    svg { width: 17px; height: 17px; fill: currentColor; flex: none; }
  `;

  let settings = { ...YTDL.DEFAULT_SETTINGS };
  let host = null;
  let pill = null;
  let current = null;
  let hideTimer = null;
  let frame = 0;
  let lastPointer = null;

  function enabled() {
    return settings.showHoverButton && !YTDL.isExcludedSite(location.hostname, settings.excludedSites);
  }

  function ensurePill() {
    if (host?.isConnected) return;
    host = document.createElement("ytdl-hover-button");
    host.style.setProperty("all", "initial", "important");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${PILL_CSS}</style>
      <button type="button" title="Download this video" aria-label="Download this video">${ICONS.download}<span>Download</span></button>`;
    pill = root.querySelector("button");
    pill.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hide(true);
      openModal(location.href);
    });
    pill.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    pill.addEventListener("mouseleave", () => scheduleHide());
    document.documentElement.appendChild(host);
  }

  function videoAt(x, y) {
    let best = null;
    for (const video of document.querySelectorAll("video")) {
      const r = video.getBoundingClientRect();
      if (r.width < MIN_WIDTH || r.height < MIN_HEIGHT) continue;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      if (!best || r.width * r.height > best.rect.width * best.rect.height) best = { video, rect: r };
    }
    return best;
  }

  function place(rect) {
    const width = pill.offsetWidth || 110;
    const top = Math.min(Math.max(rect.top + INSET, INSET), window.innerHeight - 32 - INSET);
    const left = Math.min(Math.max(rect.right - width - INSET, INSET), window.innerWidth - width - INSET);
    pill.style.top = `${Math.round(top)}px`;
    pill.style.left = `${Math.round(left)}px`;
  }

  function show(hit) {
    if (!YTDL.extensionAlive()) return teardown();
    ensurePill();
    clearTimeout(hideTimer);
    current = hit.video;
    place(hit.rect);
    pill.classList.add("visible");
  }

  function hide(now) {
    clearTimeout(hideTimer);
    if (now) {
      current = null;
      pill?.classList.remove("visible");
    }
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      current = null;
      pill?.classList.remove("visible");
    }, HIDE_DELAY_MS);
  }

  function update() {
    frame = 0;
    if (!lastPointer || !enabled() || document.fullscreenElement) {
      if (current) hide(true);
      return;
    }
    const hit = videoAt(lastPointer.x, lastPointer.y);
    if (hit) show(hit);
    else if (current) scheduleHide();
  }

  function onPointerMove(e) {
    if (host && e.composedPath().includes(host)) return;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (!frame) frame = requestAnimationFrame(update);
  }

  function onViewportChange() {
    if (!current || !pill) return;
    const r = current.getBoundingClientRect();
    if (!current.isConnected || r.width < MIN_WIDTH || r.bottom < 0 || r.top > window.innerHeight) hide(true);
    else place(r);
  }

  function teardown() {
    document.removeEventListener("mousemove", onPointerMove);
    window.removeEventListener("scroll", onViewportChange, true);
    window.removeEventListener("resize", onViewportChange);
    host?.remove();
    host = null;
    pill = null;
    current = null;
  }

  function openModal(url) {
    const video = YTDL.parsePageUrl(url);
    if (video) YTDL.openModal(video);
  }

  async function init() {
    settings = await YTDL.getSettings();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      settings = { ...YTDL.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      if (!enabled()) hide(true);
    });
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type !== "openDownloader") return false;
      openModal(msg.url || location.href);
      sendResponse({ ok: true });
      return false;
    });
    document.addEventListener("mousemove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onViewportChange, { passive: true, capture: true });
    window.addEventListener("resize", onViewportChange, { passive: true });
    document.addEventListener("fullscreenchange", () => hide(true));
  }

  init();
})();
