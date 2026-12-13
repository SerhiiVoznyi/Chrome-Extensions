/* Quality picker shared by the toolbar popup and the in-page download modal. */
(function (global) {
  "use strict";

  const { escapeHtml: esc, formatBytes, formatDuration, formatSpeed, parseTime, MP3_BITRATES, ICONS } = global.YTDL;

  const MODES = [
    { id: "av", label: "Video + Audio", icon: ICONS.video },
    { id: "video", label: "Video only", icon: ICONS.video },
    { id: "audio", label: "Audio only", icon: ICONS.music },
  ];
  const PRESETS = [
    { id: "best", label: "Best quality" },
    { id: "1080", label: "1080p" },
    { id: "720", label: "720p" },
    { id: "mp3", label: "MP3 audio" },
  ];
  const VIDEO_CONTAINERS = [
    { value: "mp4", label: "MP4" },
    { value: "mkv", label: "MKV" },
    { value: "webm", label: "WebM" },
  ];
  const AUDIO_FORMATS = [
    { value: "mp3", label: "MP3" },
    { value: "m4a", label: "M4A (AAC)" },
    { value: "opus", label: "Opus" },
    { value: "wav", label: "WAV (lossless, large)" },
    { value: "original", label: "Original (no conversion)" },
  ];
  const CODEC_PREF = { h264: "H.264", vp9: "VP9", av1: "AV1" };
  const RES_TAGS = { 4320: "8K", 2160: "4K", 1440: "QHD", 1080: "Full HD", 720: "HD" };
  const WAV_BYTES_PER_SEC = 176400;

  let languageNames = null;
  try {
    languageNames = new Intl.DisplayNames(["en"], { type: "language" });
  } catch {
    languageNames = null;
  }

  function languageLabel(code) {
    if (!code) return "";
    try {
      return languageNames ? languageNames.of(code) : code;
    } catch {
      return code;
    }
  }

  function resolutionLabel(v) {
    if (!v.height) return v.note && !/^\d+$/.test(String(v.note)) ? String(v.note) : "Original quality";
    return `${v.height}p${v.fps && v.fps > 30 ? v.fps : ""}`;
  }

  function knownCodec(codec) {
    return codec && codec !== "?" ? codec : "";
  }

  function videoOptionLabel(v, index, markAudio) {
    const parts = [resolutionLabel(v) + (v.hdr ? " HDR" : "")];
    if (RES_TAGS[v.height]) parts[0] += ` (${RES_TAGS[v.height]})`;
    if (knownCodec(v.codec)) parts.push(v.codec);
    if (markAudio && v.hasAudio) parts.push("includes audio");
    const size = formatBytes(v.size, v.approx);
    if (size) parts.push(size);
    return parts.join("  \u00b7  ") + (index === 0 ? "  \u2605" : "");
  }

  const MEDIA_KIND_LABELS = { hls: "HLS", dash: "DASH" };

  function mediaBadge(item) {
    return MEDIA_KIND_LABELS[item.kind] || (item.ext || "file").toUpperCase().slice(0, 4);
  }

  function mediaTitle(item) {
    if (item.kind === "hls") return "Adaptive stream (HLS)";
    if (item.kind === "dash") return "Adaptive stream (DASH)";
    return `${item.audio ? "Audio" : "Video"} file (${(item.ext || "media").toUpperCase()})`;
  }

  function shortUrl(href) {
    try {
      const u = new URL(href);
      const file = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
      return `${u.hostname.replace(/^www\./, "")}${file ? ` / ${file}` : ""}`;
    } catch {
      return href;
    }
  }

  function siteChip(site, pageUrl) {
    if (!site) return "";
    const host = global.YTDL.hostnameOf(pageUrl);
    const icon = host ? `<img src="https://${esc(host)}/favicon.ico" alt="" data-hide-on-error>` : ICONS.globe;
    return `<span class="ytdl-site-chip" title="${esc(site)}">${icon}<span>${esc(site)}</span></span>`;
  }

  function audioOptionLabel(a, multiLanguage) {
    const parts = [`${a.abr} kbps`, a.codec];
    if (multiLanguage && a.language) parts.push(languageLabel(a.language) + (a.original ? " (original)" : ""));
    if (a.drc) parts.push("DRC");
    const size = formatBytes(a.size, a.approx);
    if (size) parts.push(size);
    return parts.join("  \u00b7  ");
  }

  function options(list, selected) {
    return list
      .map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(selected) ? " selected" : ""}>${esc(o.label)}</option>`)
      .join("");
  }

  function basename(path) {
    return String(path || "").split(/[\\/]/).pop();
  }

  // -------------------------------------------------------------------------
  // Job card (shared with the popup's Queue tab)
  // -------------------------------------------------------------------------

  function jobStatusText(job) {
    switch (job.status) {
      case "queued":
        return "Waiting in queue";
      case "starting":
        return "Starting\u2026";
      case "running": {
        if (job.stageLabel === "Canceling") return "Canceling\u2026";
        const parts = [];
        if (job.percent != null) parts.push(`${Math.floor(job.percent)}%`);
        if (job.totalBytes) parts.push(`${formatBytes(job.downloadedBytes) || "0 B"} of ${formatBytes(job.totalBytes)}`);
        if (job.speed) parts.push(formatSpeed(job.speed));
        if (job.eta != null && job.eta > 0) parts.push(`${formatDuration(job.eta)} left`);
        return parts.length ? parts.join("  \u00b7  ") : "Downloading\u2026";
      }
      case "processing":
        return `${job.stageLabel || "Processing"}\u2026`;
      case "done":
        return job.filepath ? `Saved as ${basename(job.filepath)}` : "Finished";
      case "error":
        return job.error || "Download failed";
      case "canceled":
        return "Canceled";
      default:
        return "";
    }
  }

  function actionButton(action, jobId, icon, label, extraClass = "") {
    return `<button type="button" class="ytdl-btn ytdl-btn-small ${extraClass}" data-action="${action}" data-job-id="${esc(jobId)}" title="${esc(label)}">${icon}<span>${esc(label)}</span></button>`;
  }

  function renderJobCard(job, { showMeta = true, removable = false } = {}) {
    const active = ["starting", "running", "processing"].includes(job.status);
    const indeterminate = job.status === "processing" || job.status === "starting" || (job.status === "running" && job.percent == null);
    const percent = job.status === "done" ? 100 : Math.max(0, Math.min(100, job.percent || 0));
    let actions = "";
    if (active || job.status === "queued") actions += actionButton("cancel", job.id, ICONS.stop, "Cancel");
    if (job.status === "done") {
      actions += actionButton("open", job.id, ICONS.play, "Open", "ytdl-btn-accent");
      actions += actionButton("folder", job.id, ICONS.folder, "Show in folder");
    }
    if (job.status === "error" || job.status === "canceled") actions += actionButton("retry", job.id, ICONS.retry, "Retry", "ytdl-btn-accent");
    if (removable && !active) actions += actionButton("remove", job.id, ICONS.trash, "Remove", "ytdl-btn-icon-only");
    const thumb = showMeta && job.thumbnail
      ? `<img class="ytdl-job-thumb" src="${esc(job.thumbnail)}" alt="" loading="lazy">`
      : "";
    return `
      <div class="ytdl-job" data-status="${esc(job.status)}" data-job-id="${esc(job.id)}">
        ${thumb}
        <div class="ytdl-job-body">
          ${showMeta ? `<div class="ytdl-job-title" title="${esc(job.title)}">${esc(job.title)}</div>` : ""}
          <div class="ytdl-job-label">${esc(job.label)}</div>
          ${job.status === "error" || job.status === "canceled"
            ? ""
            : `<div class="ytdl-progress${indeterminate ? " ytdl-indeterminate" : ""}"><div style="width:${percent}%"></div></div>`}
          <div class="ytdl-job-status">${job.status === "done" ? ICONS.check : ""}<span>${esc(jobStatusText(job))}</span></div>
          ${actions ? `<div class="ytdl-job-actions">${actions}</div>` : ""}
        </div>
      </div>`;
  }

  // -------------------------------------------------------------------------
  // Setup instructions (shown when the helper is missing)
  // -------------------------------------------------------------------------

  const SETUP_STEPS = [
    {
      title: "Install the helper and tools",
      text: "Open PowerShell in the project folder and run:",
      code: "powershell -ExecutionPolicy Bypass -File host\\install.ps1 -InstallTools",
    },
    {
      title: "Reload",
      text: "Reload the extension in chrome://extensions, then try again.",
    },
  ];

  function renderSetup(message) {
    return `
      <div class="ytdl-setup">
        <div class="ytdl-state-icon ytdl-state-warn">${ICONS.gear}</div>
        <h3>One-time setup needed</h3>
        <p class="ytdl-muted">${esc(message || "The extension needs a small helper app on your PC to download videos.")}</p>
        <ol class="ytdl-steps">
          ${SETUP_STEPS.map((s) => `
            <li>
              <strong>${esc(s.title)}</strong>
              <span class="ytdl-muted">${esc(s.text)}</span>
              ${s.code ? `<div class="ytdl-code"><code>${esc(s.code)}</code><button type="button" class="ytdl-btn ytdl-btn-small ytdl-btn-icon-only" data-action="copy" data-copy="${esc(s.code)}" title="Copy">${ICONS.copy}</button></div>` : ""}
            </li>`).join("")}
        </ol>
        <div class="ytdl-actions-row">
          <button type="button" class="ytdl-btn ytdl-btn-primary" data-action="reload">${ICONS.retry}<span>Check again</span></button>
          <button type="button" class="ytdl-btn" data-action="settings">${ICONS.gear}<span>Open settings</span></button>
        </div>
      </div>`;
  }

  async function copyText(button) {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
    } catch {
      const area = document.createElement("textarea");
      area.value = button.dataset.copy;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    button.classList.add("ytdl-copied");
    button.innerHTML = ICONS.check;
    setTimeout(() => {
      button.classList.remove("ytdl-copied");
      button.innerHTML = ICONS.copy;
    }, 1500);
  }

  // -------------------------------------------------------------------------
  // Picker
  // -------------------------------------------------------------------------

  class Picker {
    /**
     * @param {HTMLElement} root
     * @param {{settings: object, onDownload: Function, onReload?: Function,
     *          onOpenSettings?: Function, onJobAction?: Function,
     *          onPickMedia?: Function, onRefreshMedia?: Function, onOpenUrl?: Function}} opts
     */
    constructor(root, opts) {
      this.root = root;
      this.opts = opts;
      this.settings = opts.settings;
      this.info = null;
      this.state = null;
      this.ctx = {};
      this.media = null;
      this.job = null;
      this.message = "";
      root.classList.add("ytdl-picker");
      root.addEventListener("click", (e) => this.onClick(e));
      root.addEventListener("change", (e) => this.onChange(e));
      root.addEventListener("input", (e) => this.onInput(e));
      root.addEventListener("submit", (e) => this.onSubmit(e));
      root.addEventListener("error", (e) => this.onImageError(e), true);
    }

    setSettings(settings) {
      this.settings = settings;
    }

    setLoading(text = "Reading available qualities\u2026") {
      this.info = null;
      this.root.innerHTML = `
        <div class="ytdl-skeleton" aria-busy="true" aria-label="Loading formats">
          <div class="ytdl-head">
            <div class="ytdl-thumb ytdl-shimmer"></div>
            <div class="ytdl-meta"><div class="ytdl-line ytdl-shimmer"></div><div class="ytdl-line ytdl-line-short ytdl-shimmer"></div></div>
          </div>
          <div class="ytdl-line ytdl-line-tall ytdl-shimmer"></div>
          <div class="ytdl-line ytdl-line-tall ytdl-shimmer"></div>
          <div class="ytdl-line ytdl-line-tall ytdl-shimmer"></div>
          <p class="ytdl-muted ytdl-center">${esc(text)}</p>
        </div>`;
    }

    /** Shows the streams the page loaded, for sites yt-dlp can't read directly. */
    setMedia(list, { pageUrl = "", reason = "" } = {}) {
      this.media = { list: list || [], pageUrl, reason };
      this.renderMedia();
    }

    renderMedia() {
      if (!this.media) return;
      this.info = null;
      const { list, pageUrl, reason } = this.media;
      const host = global.YTDL.hostnameOf(pageUrl);
      if (!list.length) {
        this.root.innerHTML = `
          <div class="ytdl-state">
            <div class="ytdl-state-icon">${ICONS.stream}</div>
            <h3>No video found yet</h3>
            <p class="ytdl-muted">Start playing the video on the page, then click <strong>Refresh</strong>. Many sites only load the video once it plays.</p>
            <div class="ytdl-actions-row">
              <button type="button" class="ytdl-btn ytdl-btn-primary" data-action="refresh-media">${ICONS.retry}<span>Refresh</span></button>
              <button type="button" class="ytdl-btn" data-action="settings">${ICONS.gear}<span>Settings</span></button>
            </div>
            ${this.opts.onOpenUrl ? `
            <div class="ytdl-divider">or paste a video link</div>
            <form class="ytdl-url-form" data-form="open-url">
              <input type="url" class="ytdl-input" name="url" placeholder="https://\u2026" autocomplete="off" required>
              <button type="submit" class="ytdl-btn">Next</button>
            </form>` : ""}
          </div>`;
        return;
      }
      this.root.innerHTML = `
        <div class="ytdl-media">
          <div class="ytdl-media-head">
            <div class="ytdl-media-title">
              <strong>Videos found on this page</strong>
              <span class="ytdl-muted">${esc(host)}${host ? " \u00b7 " : ""}${list.length} found</span>
            </div>
            <button type="button" class="ytdl-btn ytdl-btn-small" data-action="refresh-media" title="Look again">${ICONS.retry}<span>Refresh</span></button>
          </div>
          ${reason ? `<p class="ytdl-muted ytdl-media-reason">This site isn't directly supported, so these are the video streams the page loaded. Pick one to choose its quality.</p>` : ""}
          <div class="ytdl-media-list">
            ${list.map((item, i) => `
              <button type="button" class="ytdl-media-item" data-action="media" data-index="${i}" title="${esc(item.url)}">
                <span class="ytdl-badge ytdl-badge-${esc(item.kind)}">${esc(mediaBadge(item))}</span>
                <span class="ytdl-media-text">
                  <span class="ytdl-media-name">${esc(mediaTitle(item))}${i === 0 ? ' <span class="ytdl-tag">Best guess</span>' : ""}</span>
                  <span class="ytdl-muted ytdl-media-sub">${esc([formatBytes(item.size) || (item.kind === "file" ? "" : "Stream"), shortUrl(item.url)].filter(Boolean).join("  \u00b7  "))}</span>
                </span>
                <span class="ytdl-chevron" aria-hidden="true"></span>
              </button>`).join("")}
          </div>
        </div>`;
    }

    setError(message, { code } = {}) {
      this.info = null;
      if (code === "NO_HOST" || code === "HOST_EXIT") {
        this.root.innerHTML = renderSetup(message);
        return;
      }
      const needsTool = code === "NO_YTDLP" || code === "NO_FFMPEG";
      this.root.innerHTML = `
        ${this.media ? `<button type="button" class="ytdl-back" data-action="back-to-media">${ICONS.back}<span>All videos on this page</span></button>` : ""}
        <div class="ytdl-state">
          <div class="ytdl-state-icon ytdl-state-error">!</div>
          <h3>${needsTool ? "A tool is missing" : "Couldn't load this video"}</h3>
          <p class="ytdl-muted">${esc(message)}</p>
          <div class="ytdl-actions-row">
            <button type="button" class="ytdl-btn ytdl-btn-primary" data-action="reload">${ICONS.retry}<span>Try again</span></button>
            <button type="button" class="ytdl-btn" data-action="settings">${ICONS.gear}<span>Settings</span></button>
          </div>
        </div>`;
    }

    /**
     * @param {object} info  Formats from the helper.
     * @param {{pageUrl?: string, referer?: string, pageTitle?: string, fromMedia?: boolean}} ctx
     */
    setInfo(info, ctx = {}) {
      if (ctx.fromMedia) {
        const host = global.YTDL.hostnameOf(ctx.pageUrl);
        info = {
          ...info,
          title: ctx.pageTitle || info.title,
          channel: host || info.channel,
          site: host || info.site,
        };
      }
      this.info = info;
      this.ctx = ctx;
      if (!ctx.fromMedia) this.media = null;
      const s = this.settings;
      this.state = {
        mode: s.defaultMode,
        videoId: null,
        audioId: null,
        container: s.defaultContainer,
        audioFormat: s.defaultAudioFormat,
        audioBitrate: s.defaultAudioBitrate,
        embedThumbnail: s.embedThumbnail,
        embedMetadata: s.embedMetadata,
        embedSubs: s.embedSubs,
        trimStart: "",
        trimEnd: "",
        preset: null,
        moreOpen: false,
      };
      const caps = this.capabilities();
      if (!caps[this.state.mode]) this.state.mode = ["av", "video", "audio"].find((m) => caps[m]) || "av";
      this.applyQuality(s.defaultQuality);
      this.pickAudio();
      this.render();
    }

    showJob(job) {
      this.job = job;
      const slot = this.root.querySelector('[data-ref="job"]');
      if (slot) slot.innerHTML = job ? renderJobCard(job, { showMeta: false }) : "";
    }

    // --- selection helpers -------------------------------------------------

    /** Which download modes the formats allow. Combined (video+sound) formats can still give audio. */
    capabilities() {
      const { video, audio } = this.info;
      const anyMuxed = video.some((v) => v.hasAudio);
      const allMuxed = video.length > 0 && video.every((v) => v.hasAudio);
      return {
        av: video.length > 0 && (audio.length > 0 || anyMuxed),
        video: video.length > 0 && !allMuxed,
        audio: audio.length > 0 || anyMuxed,
      };
    }

    videosFor() {
      let list = this.info.video;
      if (this.state.mode === "video") {
        const separate = list.filter((v) => !v.hasAudio);
        if (separate.length) list = separate;
      }
      if (this.state.mode === "av" && this.state.container === "webm") {
        const filtered = list.filter((v) => v.codec === "VP9" || v.codec === "AV1");
        return filtered.length ? filtered : list;
      }
      return list;
    }

    audiosFor() {
      const list = this.info.audio;
      if (this.state.mode === "av" && this.state.container === "webm") {
        const filtered = list.filter((a) => a.codec === "Opus");
        return filtered.length ? filtered : list;
      }
      return list;
    }

    applyQuality(target) {
      let videos = this.videosFor();
      if (!videos.length) {
        this.state.videoId = null;
        return;
      }
      const pref = CODEC_PREF[this.settings.preferredCodec];
      if (pref && videos.some((v) => v.codec === pref)) videos = videos.filter((v) => v.codec === pref);
      const limit = target === "best" || !target ? Infinity : Number(target);
      const candidates = videos.filter((v) => !v.height || v.height <= limit);
      this.state.videoId = (candidates[0] || videos[videos.length - 1]).id;
    }

    pickAudio() {
      const audios = this.audiosFor();
      this.state.audioId = audios.length ? audios[0].id : null;
    }

    ensureValid() {
      const videos = this.videosFor();
      if (this.state.mode !== "audio" && !videos.some((v) => v.id === this.state.videoId)) {
        const current = this.info.video.find((v) => v.id === this.state.videoId);
        this.applyQuality(current ? current.height : "best");
      }
      if (this.state.mode !== "video" && !this.audiosFor().some((a) => a.id === this.state.audioId)) this.pickAudio();
    }

    selectedVideo() {
      return this.info.video.find((v) => v.id === this.state.videoId) || null;
    }

    selectedAudio() {
      return this.info.audio.find((a) => a.id === this.state.audioId) || null;
    }

    /** True when the AV download uses a separate audio stream (not one built into the video). */
    usesSeparateAudio() {
      const v = this.selectedVideo();
      return this.state.mode === "av" && !(v && v.hasAudio) && this.info.audio.length > 0;
    }

    trimRange() {
      const start = parseTime(this.state.trimStart);
      const end = parseTime(this.state.trimEnd);
      return { start, end, valid: !Number.isNaN(start) && !Number.isNaN(end) && (start == null || end == null || end > start) };
    }

    estimate() {
      const { mode, audioFormat, audioBitrate } = this.state;
      const v = this.selectedVideo();
      const a = this.selectedAudio();
      const duration = this.info.duration || 0;
      let size = 0;
      let approx = false;
      if (mode !== "audio" && v) {
        size += v.size || 0;
        approx = approx || v.approx || !v.size;
      }
      if (mode === "audio" && audioFormat === "mp3") {
        const kbps = (MP3_BITRATES.find((b) => b.value === audioBitrate) || MP3_BITRATES[0]).kbps;
        size += duration * kbps * 125;
        approx = true;
      } else if (mode === "audio" && audioFormat === "wav") {
        size += duration * WAV_BYTES_PER_SEC;
        approx = true;
      } else if ((mode === "audio" || this.usesSeparateAudio()) && a) {
        size += a.size || 0;
        approx = approx || a.approx || !a.size;
      }
      const trim = this.trimRange();
      if (trim.valid && duration && (trim.start != null || trim.end != null)) {
        const start = trim.start || 0;
        const end = Math.min(trim.end ?? duration, duration);
        size *= Math.max(0, end - start) / duration;
        approx = true;
      }
      return formatBytes(size, approx) || "Unknown";
    }

    notes() {
      const notes = [];
      const { mode, container, audioFormat } = this.state;
      const v = this.selectedVideo();
      if (mode !== "audio" && v && container === "mp4" && (v.codec === "AV1" || v.codec === "VP9")) {
        notes.push(`${v.codec} in MP4 plays in modern players (VLC, browsers). For old TVs or editors, pick an H.264 quality.`);
      }
      if (mode !== "audio" && container === "webm") notes.push("WebM only supports VP9/AV1 video with Opus audio.");
      if (mode === "audio" && audioFormat === "wav") notes.push("WAV is uncompressed, so files are large.");
      if (mode === "video") notes.push("The file will have no sound.");
      if (mode === "audio" && !this.info.audio.length) notes.push("The sound will be extracted from the video after it downloads.");
      return notes;
    }

    buildRequest() {
      const s = this.state;
      const v = this.selectedVideo();
      const a = this.selectedAudio();
      const trim = this.trimRange();
      const trimming = trim.start != null || trim.end != null;
      const separateAudio = this.usesSeparateAudio();
      const videoText = v ? [resolutionLabel(v) + (v.hdr ? " HDR" : ""), knownCodec(v.codec)].filter(Boolean).join(" ") : "Best video";
      let label;
      if (s.mode === "audio") {
        const fmt = s.audioFormat === "original" ? (a ? `${a.codec} ${a.abr}k` : "Original") : s.audioFormat.toUpperCase();
        const br = s.audioFormat === "mp3" ? (s.audioBitrate === "best" ? " VBR" : ` ${s.audioBitrate}k`) : "";
        label = `Audio \u00b7 ${fmt}${br}`;
      } else if (s.mode === "video") {
        label = `Video only \u00b7 ${videoText} \u00b7 ${s.container.toUpperCase()}`;
      } else {
        const audioText = separateAudio ? ` + ${a ? knownCodec(a.codec) || "audio" : "best audio"}` : "";
        label = `${videoText}${audioText} \u00b7 ${s.container.toUpperCase()}`;
      }
      if (trimming) label += ` \u00b7 ${s.trimStart || "0:00"}\u2013${s.trimEnd || "end"}`;

      const sendAudio = s.mode === "audio" || separateAudio;
      const expectedSizes = {};
      if (!trimming) {
        if (s.mode !== "audio" && v?.size) expectedSizes[v.id] = v.size;
        if (sendAudio && a?.size) expectedSizes[a.id] = a.size;
      }
      const info = this.info;
      const pageUrl = this.ctx.pageUrl || info.url;
      return {
        url: info.url,
        pageUrl,
        referer: this.ctx.referer || undefined,
        label,
        info: {
          id: info.id,
          title: info.title,
          channel: info.channel,
          site: info.site || global.YTDL.hostnameOf(pageUrl),
          thumbnail: info.thumbnail,
          duration: info.duration,
        },
        host: {
          mode: s.mode,
          videoId: s.mode === "audio" ? null : v?.id,
          audioId: sendAudio ? a?.id : null,
          container: s.container,
          audioFormat: s.audioFormat,
          audioBitrate: s.audioBitrate,
          embedThumbnail: s.embedThumbnail,
          embedMetadata: s.embedMetadata,
          embedSubs: s.mode !== "audio" && s.embedSubs,
          trimStart: s.trimStart.trim(),
          trimEnd: s.trimEnd.trim(),
          expectedSizes,
        },
      };
    }

    // --- rendering ---------------------------------------------------------

    render() {
      const info = this.info;
      const s = this.state;
      const focused = this.root.querySelector(":focus")?.dataset?.field;
      const moreEl = this.root.querySelector("details");
      if (moreEl) s.moreOpen = moreEl.open;

      const videos = this.videosFor();
      const audios = this.audiosFor();
      const languages = new Set(audios.map((a) => a.language).filter(Boolean));
      const multiLanguage = languages.size > 1;
      const trim = this.trimRange();
      const startInvalid = Number.isNaN(trim.start) || !trim.valid;
      const endInvalid = Number.isNaN(trim.end) || !trim.valid;

      const caps = this.capabilities();
      const markAudio = info.audio.length > 0 && info.video.some((v) => !v.hasAudio);
      const showAudioField = audios.length > 0 && (s.mode === "audio" || this.usesSeparateAudio());
      const presets = PRESETS.filter((p) => {
        if (p.id === "mp3") return caps.audio;
        if (p.id === "best") return true;
        return info.video.some((v) => v.height === Number(p.id));
      });

      const videoField = s.mode === "audio" ? "" : `
        <label class="ytdl-field">
          <span class="ytdl-label">Video quality</span>
          <span class="ytdl-select"><select data-field="videoId">
            ${options(videos.map((v, i) => ({ value: v.id, label: videoOptionLabel(v, i, markAudio) })), s.videoId)}
          </select></span>
        </label>`;
      const audioField = !showAudioField ? "" : `
        <label class="ytdl-field">
          <span class="ytdl-label">Audio quality</span>
          <span class="ytdl-select"><select data-field="audioId">
            ${options(audios.map((a) => ({ value: a.id, label: audioOptionLabel(a, multiLanguage) })), s.audioId)}
          </select></span>
        </label>`;
      const formatField = s.mode === "audio"
        ? `<label class="ytdl-field">
             <span class="ytdl-label">Save as</span>
             <span class="ytdl-select"><select data-field="audioFormat">${options(AUDIO_FORMATS, s.audioFormat)}</select></span>
           </label>
           ${s.audioFormat === "mp3" ? `
           <label class="ytdl-field">
             <span class="ytdl-label">MP3 bitrate</span>
             <span class="ytdl-select"><select data-field="audioBitrate">${options(MP3_BITRATES, s.audioBitrate)}</select></span>
           </label>` : ""}`
        : `<label class="ytdl-field">
             <span class="ytdl-label">File format</span>
             <span class="ytdl-select"><select data-field="container">${options(VIDEO_CONTAINERS, s.container)}</select></span>
           </label>`;

      const check = (field, label, hint) => `
        <label class="ytdl-check">
          <input type="checkbox" data-field="${field}"${s[field] ? " checked" : ""}>
          <span class="ytdl-switch" aria-hidden="true"></span>
          <span><span class="ytdl-check-label">${esc(label)}</span>${hint ? `<span class="ytdl-muted ytdl-check-hint">${esc(hint)}</span>` : ""}</span>
        </label>`;

      const noteHtml = this.notes().map((n) => `<p class="ytdl-note">${esc(n)}</p>`).join("");

      const pageUrl = this.ctx.pageUrl || info.url;
      const showChannel = info.channel && info.channel !== global.YTDL.hostnameOf(pageUrl) && info.channel !== info.site;
      const backLink = this.ctx.fromMedia && this.media
        ? `<button type="button" class="ytdl-back" data-action="back-to-media">${ICONS.back}<span>All videos on this page</span></button>`
        : "";

      this.root.innerHTML = `
        ${backLink}
        <div class="ytdl-head">
          <div class="ytdl-thumb${info.thumbnail ? "" : " ytdl-thumb-empty"}">
            ${info.thumbnail ? `<img src="${esc(info.thumbnail)}" alt="" data-thumb>` : ""}
            <span class="ytdl-thumb-placeholder" aria-hidden="true">${ICONS.video}</span>
            ${info.duration ? `<span class="ytdl-duration">${esc(formatDuration(info.duration))}</span>` : ""}
          </div>
          <div class="ytdl-meta">
            <div class="ytdl-title" title="${esc(info.title)}">${esc(info.title)}</div>
            <div class="ytdl-byline">
              ${siteChip(info.site, pageUrl)}
              ${showChannel ? `<span class="ytdl-muted ytdl-channel">${esc(info.channel)}</span>` : ""}
            </div>
          </div>
        </div>

        <div class="ytdl-segment" role="tablist" aria-label="What to download">
          ${MODES.map((m) => `
            <button type="button" role="tab" aria-selected="${s.mode === m.id}" class="${s.mode === m.id ? "ytdl-active" : ""}"
              data-mode="${m.id}"${caps[m.id] ? "" : " disabled"}>
              ${m.icon}<span>${esc(m.label)}</span>
            </button>`).join("")}
        </div>

        <div class="ytdl-chips" aria-label="Quick presets">
          ${presets.map((p) => `<button type="button" class="ytdl-chip${s.preset === p.id ? " ytdl-active" : ""}" data-preset="${p.id}">${esc(p.label)}</button>`).join("")}
        </div>

        <div class="ytdl-fields">
          ${videoField}
          ${audioField}
          <div class="ytdl-row">${formatField}</div>
        </div>

        <details class="ytdl-more"${s.moreOpen ? " open" : ""}>
          <summary>More options</summary>
          <div class="ytdl-more-body">
            ${check("embedThumbnail", "Embed thumbnail", "Shows as cover art")}
            ${check("embedMetadata", "Embed title, chapters and metadata")}
            ${s.mode !== "audio" ? check("embedSubs", "Embed subtitles", "All available languages") : ""}
            <div class="ytdl-label ytdl-trim-title">Download only part of the video</div>
            <div class="ytdl-row">
              <label class="ytdl-field"><span class="ytdl-label">From</span>
                <input type="text" class="ytdl-input${startInvalid ? " ytdl-invalid" : ""}" data-field="trimStart" placeholder="0:00" value="${esc(s.trimStart)}" inputmode="numeric" autocomplete="off"></label>
              <label class="ytdl-field"><span class="ytdl-label">To</span>
                <input type="text" class="ytdl-input${endInvalid ? " ytdl-invalid" : ""}" data-field="trimEnd" placeholder="${esc(formatDuration(info.duration) || "end")}" value="${esc(s.trimEnd)}" inputmode="numeric" autocomplete="off"></label>
            </div>
            <p class="ytdl-muted ytdl-small">Use m:ss or h:mm:ss. Cuts happen at the nearest keyframe, so they can be a second or two off.</p>
          </div>
        </details>

        <div data-ref="notes">${noteHtml}</div>

        <div class="ytdl-summary">
          <span class="ytdl-muted">Estimated size</span>
          <strong data-ref="size">${esc(this.estimate())}</strong>
        </div>

        <button type="button" class="ytdl-btn ytdl-btn-primary ytdl-btn-block ytdl-btn-large" data-action="download">
          ${ICONS.download}<span>Download</span>
        </button>
        <div class="ytdl-inline-message" data-ref="message">${esc(this.message)}</div>
        <div data-ref="job">${this.job ? renderJobCard(this.job, { showMeta: false }) : ""}</div>`;

      if (focused) this.root.querySelector(`[data-field="${focused}"]`)?.focus();
    }

    flash(message) {
      this.message = message;
      const el = this.root.querySelector('[data-ref="message"]');
      if (el) el.textContent = message;
      clearTimeout(this.flashTimer);
      this.flashTimer = setTimeout(() => {
        this.message = "";
        const node = this.root.querySelector('[data-ref="message"]');
        if (node) node.textContent = "";
      }, 4000);
    }

    // --- events --------------------------------------------------------------

    onClick(e) {
      const target = e.target.closest("button");
      if (!target || !this.root.contains(target) || target.disabled) return;
      const { action, mode, preset } = target.dataset;

      if (action === "copy") return copyText(target);
      if (action === "reload") return this.opts.onReload?.();
      if (action === "refresh-media") return (this.opts.onRefreshMedia || this.opts.onReload)?.();
      if (action === "back-to-media") return this.renderMedia();
      if (action === "media") {
        const item = this.media?.list[Number(target.dataset.index)];
        if (item) this.opts.onPickMedia?.(item, this.media.pageUrl);
        return;
      }
      if (action === "settings") return this.opts.onOpenSettings?.();
      if (action === "download") return this.download(target);
      if (action && target.dataset.jobId) return this.opts.onJobAction?.(action, target.dataset.jobId);

      if (mode && this.info) {
        this.state.mode = mode;
        this.state.preset = null;
        this.ensureValid();
        this.render();
      } else if (preset && this.info) {
        this.applyPreset(preset);
        this.render();
      }
    }

    applyPreset(id) {
      const s = this.state;
      s.preset = id;
      if (id === "mp3") {
        s.mode = "audio";
        s.audioFormat = "mp3";
        s.audioBitrate = "best";
        this.pickAudio();
        return;
      }
      const caps = this.capabilities();
      s.mode = caps.av ? "av" : caps.video ? "video" : "audio";
      if (s.container === "webm") s.container = this.settings.defaultContainer === "webm" ? "mp4" : this.settings.defaultContainer;
      this.applyQuality(id === "best" ? "best" : id);
      this.pickAudio();
    }

    onChange(e) {
      const field = e.target.dataset.field;
      if (!field || !this.info) return;
      if (e.target.type === "text") return;
      this.state[field] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
      if (["videoId", "audioId", "container", "audioFormat", "audioBitrate"].includes(field)) this.state.preset = null;
      if (field === "container") this.ensureValid();
      this.render();
    }

    onSubmit(e) {
      const form = e.target.closest("form[data-form='open-url']");
      if (!form) return;
      e.preventDefault();
      const url = form.elements.url.value.trim();
      if (url) this.opts.onOpenUrl?.(url);
    }

    onImageError(e) {
      const img = e.target;
      if (img?.tagName !== "IMG" || !this.root.contains(img)) return;
      if (img.hasAttribute("data-thumb")) img.parentElement?.classList.add("ytdl-thumb-empty");
      img.remove();
    }

    onInput(e) {
      const field = e.target.dataset.field;
      if (field !== "trimStart" && field !== "trimEnd") return;
      this.state[field] = e.target.value;
      const trim = this.trimRange();
      const startEl = this.root.querySelector('[data-field="trimStart"]');
      const endEl = this.root.querySelector('[data-field="trimEnd"]');
      startEl.classList.toggle("ytdl-invalid", Number.isNaN(trim.start) || !trim.valid);
      endEl.classList.toggle("ytdl-invalid", Number.isNaN(trim.end) || !trim.valid);
      const sizeEl = this.root.querySelector('[data-ref="size"]');
      if (sizeEl) sizeEl.textContent = this.estimate();
    }

    async download(button) {
      if (!this.trimRange().valid) {
        this.flash("Check the start and end times. Use m:ss, and make sure the end is after the start.");
        return;
      }
      const request = this.buildRequest();
      button.disabled = true;
      try {
        await this.opts.onDownload(request);
      } catch (err) {
        this.flash(err.message || String(err));
      } finally {
        setTimeout(() => {
          button.disabled = false;
        }, 600);
      }
    }
  }

  global.YTDL.Picker = Picker;
  global.YTDL.renderJobCard = renderJobCard;
  global.YTDL.renderSetup = renderSetup;
  global.YTDL.copyText = copyText;
})(typeof self !== "undefined" ? self : globalThis);
