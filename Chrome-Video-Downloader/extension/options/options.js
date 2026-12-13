"use strict";

const $ = (selector) => document.querySelector(selector);
const { ICONS, escapeHtml: esc } = YTDL;

const CHOICES = {
  maxConcurrent: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })),
  defaultMode: [
    { value: "av", label: "Video + Audio" },
    { value: "video", label: "Video only" },
    { value: "audio", label: "Audio only" },
  ],
  defaultQuality: [
    { value: "best", label: "Best available" },
    { value: "2160", label: "Up to 2160p (4K)" },
    { value: "1440", label: "Up to 1440p" },
    { value: "1080", label: "Up to 1080p" },
    { value: "720", label: "Up to 720p" },
    { value: "480", label: "Up to 480p" },
    { value: "360", label: "Up to 360p" },
  ],
  preferredCodec: [
    { value: "any", label: "Any (best quality)" },
    { value: "h264", label: "H.264 (most compatible)" },
    { value: "vp9", label: "VP9" },
    { value: "av1", label: "AV1 (smallest files)" },
  ],
  defaultContainer: [
    { value: "mp4", label: "MP4" },
    { value: "mkv", label: "MKV" },
    { value: "webm", label: "WebM" },
  ],
  defaultAudioFormat: [
    { value: "mp3", label: "MP3" },
    { value: "m4a", label: "M4A (AAC)" },
    { value: "opus", label: "Opus" },
    { value: "wav", label: "WAV" },
    { value: "original", label: "Original (no conversion)" },
  ],
  defaultAudioBitrate: YTDL.MP3_BITRATES.map(({ value, label }) => ({ value, label })),
};

const TOOLS = [
  { key: "python", name: "Python", winget: "Python.Python.3.14", why: "Runs the helper" },
  { key: "ytdlp", name: "yt-dlp", winget: "yt-dlp.yt-dlp", why: "Downloads videos from YouTube and other sites" },
  { key: "ffmpeg", name: "FFmpeg", winget: "Gyan.FFmpeg", why: "Merges and converts files" },
  { key: "deno", name: "Deno", winget: "DenoLand.Deno", why: "Needed by yt-dlp for YouTube" },
];

const SAMPLE = {
  title: "Never Gonna Give You Up",
  id: "dQw4w9WgXcQ",
  ext: "mp4",
  uploader: "Rick Astley",
  channel: "Rick Astley",
  upload_date: "2009-10-25",
};

let settings = null;
let toastTimer = null;
let saveTimer = null;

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
  el.classList.add("op-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("op-show"), 2200);
}

async function save(patch, quiet) {
  settings = await YTDL.saveSettings(patch);
  applyTheme();
  if (!quiet) toast("Saved");
}

function applyTheme() {
  document.body.dataset.theme = YTDL.resolveTheme(settings.theme);
  for (const btn of document.querySelectorAll("#theme button")) {
    btn.classList.toggle("ytdl-active", btn.dataset.value === settings.theme);
  }
}

// ---------------------------------------------------------------------------
// Form binding
// ---------------------------------------------------------------------------

function fillSelect(select, list, value) {
  select.innerHTML = list
    .map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? " selected" : ""}>${esc(o.label)}</option>`)
    .join("");
}

function renderTemplateExample() {
  const template = settings.template || YTDL.DEFAULT_SETTINGS.template;
  const example = template.replace(/%\(([\w.]+)(?:>[^)]*)?\)s/g, (_, key) => SAMPLE[key] ?? key);
  $("#template-example").textContent = `Example: ${example}`;
  const preset = YTDL.FILENAME_TEMPLATES.find((t) => t.value === template);
  $("#template-preset").value = preset ? preset.value : "custom";
}

function bindSettings() {
  for (const [key, list] of Object.entries(CHOICES)) fillSelect($(`#${key}`), list, settings[key]);
  fillSelect(
    $("#template-preset"),
    [...YTDL.FILENAME_TEMPLATES, { value: "custom", label: "Custom\u2026" }],
    settings.template
  );

  for (const el of document.querySelectorAll("[data-setting]")) {
    const key = el.dataset.setting;
    if (el.type === "checkbox") el.checked = Boolean(settings[key]);
    else el.value = settings[key] ?? "";

    if (el.type === "checkbox" || el.tagName === "SELECT") {
      el.addEventListener("change", () => {
        const value = el.type === "checkbox" ? el.checked : el.dataset.type === "number" ? Number(el.value) : el.value;
        save({ [key]: value });
      });
    } else {
      el.addEventListener("input", () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => save({ [key]: el.value.trim() }).then(renderTemplateExample), 600);
      });
    }
  }

  $("#template-preset").addEventListener("change", (e) => {
    if (e.target.value === "custom") {
      $("#template").focus();
      return;
    }
    $("#template").value = e.target.value;
    save({ template: e.target.value }).then(renderTemplateExample);
  });
  renderTemplateExample();

  for (const btn of document.querySelectorAll("#theme button")) {
    btn.addEventListener("click", () => save({ theme: btn.dataset.value }));
  }

  $("#browse-folder").addEventListener("click", async () => {
    try {
      const { path } = await send("pickFolder", { initial: settings.folder });
      if (path) {
        $("#folder").value = path;
        await save({ folder: path });
      }
    } catch (err) {
      toast(err.message);
    }
  });
  $("#open-folder").innerHTML = ICONS.folder;
  $("#open-folder").addEventListener("click", () =>
    send("openFolder", { path: settings.folder || undefined }).catch((err) => toast(err.message))
  );

  $("#browse-cookies").addEventListener("click", async () => {
    try {
      const { path } = await send("pickFile", { initial: settings.cookies });
      if (path) {
        $("#cookies").value = path;
        await save({ cookies: path });
      }
    } catch (err) {
      toast(err.message);
    }
  });
  $("#clear-cookies").addEventListener("click", async () => {
    $("#cookies").value = "";
    await save({ cookies: "" });
  });
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

function renderToolCards(versions) {
  const cards = TOOLS.map((tool) => {
    const version = versions?.[tool.key];
    const ok = Boolean(version);
    return `
      <div class="op-tool" data-ok="${versions ? ok : ""}">
        <div class="op-tool-name"><span class="op-dot"></span>${esc(tool.name)}</div>
        <div class="op-tool-version">${versions ? (ok ? esc(version) : "Not found") : "Checking\u2026"}</div>
        <div class="ytdl-muted ytdl-small" style="margin:0">${esc(tool.why)}</div>
        ${versions && !ok ? `<div class="ytdl-code"><code>winget install ${esc(tool.winget)}</code><button type="button" class="ytdl-btn ytdl-btn-small ytdl-btn-icon-only" data-action="copy" data-copy="winget install ${esc(tool.winget)}" title="Copy">${ICONS.copy}</button></div>` : ""}
      </div>`;
  }).join("");
  const missing = versions && TOOLS.some((t) => !versions[t.key]);
  return `<div class="op-health">${cards}</div>
    ${missing ? `<p class="ytdl-muted op-health-note">After installing, click <strong>Check again</strong>. If a tool still isn't found, restart Chrome so it picks up the new PATH.</p>` : ""}`;
}

async function runHealth() {
  const body = $("#health-body");
  body.innerHTML = renderToolCards(null);
  $("#update-ytdlp").disabled = true;
  try {
    const { versions } = await send("ping");
    body.innerHTML = renderToolCards(versions);
    $("#update-ytdlp").disabled = !versions.ytdlp;
  } catch (err) {
    body.innerHTML = YTDL.renderSetup(err.message);
  }
}

async function updateYtDlp() {
  const btn = $("#update-ytdlp");
  const out = $("#update-output");
  btn.disabled = true;
  btn.innerHTML = `<span class="op-spin">${ICONS.retry}</span><span>Updating\u2026</span>`;
  out.hidden = false;
  out.textContent = "Checking for a newer yt-dlp\u2026";
  try {
    const { output, version } = await send("updateYtDlp");
    out.textContent = output || "Done.";
    toast(version ? `yt-dlp is up to date (${version})` : "Update finished");
  } catch (err) {
    out.textContent = err.message;
    toast("Update failed");
  } finally {
    btn.innerHTML = `${ICONS.download}<span>Update yt-dlp</span>`;
    runHealth();
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  settings = await YTDL.getSettings();
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  $("#extension-id").textContent = chrome.runtime.id;

  $("#health-refresh").innerHTML = `${ICONS.retry}<span>Check again</span>`;
  $("#update-ytdlp").innerHTML = `${ICONS.download}<span>Update yt-dlp</span>`;
  $("#health-refresh").addEventListener("click", runHealth);
  $("#update-ytdlp").addEventListener("click", updateYtDlp);
  $("#health-body").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "copy") YTDL.copyText(btn);
    else if (btn.dataset.action === "reload") runHealth();
    else if (btn.dataset.action === "settings") window.scrollTo({ top: 0, behavior: "smooth" });
  });

  bindSettings();
  runHealth();
}

init();
