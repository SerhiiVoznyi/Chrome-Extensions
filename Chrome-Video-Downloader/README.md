# Video Downloader (Local)

A Chrome extension for downloading videos and audio from YouTube and other websites in the quality you choose. Everything runs on your own PC: the extension shows the quality picker, and a small Python helper runs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and FFmpeg to do the download.

For personal use only. Respect creators' rights and each site's terms. DRM-protected services (Netflix, Disney+, Prime Video, Spotify and similar) can't be downloaded.

## Features

- **Works on almost any site**: YouTube, Vimeo, X, Reddit, TikTok, Twitch, Dailymotion, news sites and the [1,800+ sites yt-dlp supports](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md). On other pages, yt-dlp's generic extractor looks for embedded videos.
- **Detected streams**: when a site isn't supported directly, the extension lists the video streams the page loaded (HLS, DASH, MP4/WebM files), and you pick one.
- **Several ways to start a download**:
  - a Download button under every YouTube video (and on Shorts)
  - a Download pill that appears when you hover a video on any other site
  - "Download video" in the right-click menu, on pages, videos and links
  - the toolbar popup, which also accepts a pasted link
- **Quality picker**: choose Video + Audio, Video only or Audio only, then the exact video quality (resolution, frame rate, codec, HDR, size) and audio quality.
- **Output formats**: MP4, MKV or WebM for video; MP3 (with bitrate), M4A, Opus, WAV or the original audio.
- **Quick presets**: Best quality, 1080p, 720p and MP3 audio (shown when the video offers them).
- **Extras**: embed thumbnail, metadata, chapters and subtitles; download only part of a video.
- **Queue**: several downloads at once with live progress, speed and time left, plus Cancel and Retry. Downloads keep running after you close the popup.
- **History**: the last 50 downloads with the site they came from, plus Open, Show in folder and Download again.
- **Settings**: download folder, file name template, default quality, theme (system, light or dark), the page buttons and right-click menu, excluded sites, notifications, and a cookies file for sites that need sign-in.
- **Health check**: shows whether Python, yt-dlp, FFmpeg and Deno are installed, and updates yt-dlp with one click.

## Setup (one time)

### 1. Install the helper and tools

Open PowerShell in this project folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File host\install.ps1 -InstallTools
```

This installs any missing tools with `winget` (Python, yt-dlp, FFmpeg, Deno) and registers the helper with Chrome and Edge. Without `-InstallTools`, it only registers the helper and lists anything missing.

### 2. Install the extension in your browser

The extension isn't in the Chrome Web Store. You load it straight from this project folder ("unpacked"), which works in Google Chrome, Microsoft Edge and Brave.

**Google Chrome or Brave**

1. Type `chrome://extensions` in the address bar (in Brave, `brave://extensions` also works) and press Enter.
2. Turn on **Developer mode** with the switch in the top-right corner.
3. Click **Load unpacked**.
4. Select the `extension` folder inside this project (the folder that contains `manifest.json`, not the project folder itself) and click **Select Folder**.
5. **Video Downloader (Local)** now appears in the list. Make sure its switch is on.

**Microsoft Edge**

1. Type `edge://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** in the left sidebar (or at the bottom of the page on narrow windows).
3. Click **Load unpacked**, select the `extension` folder and click **Select Folder**.
4. Make sure **Video Downloader (Local)** is switched on.

**Pin the toolbar icon (recommended)**

Click the puzzle-piece icon (Extensions) next to the address bar, then click the pin next to **Video Downloader (Local)**. The icon shows download progress and opens the popup.

**Permissions**

Chrome asks you to allow the extension to "read and change all your data on all websites" and to "communicate with cooperating native applications". It needs these to find videos on any page, add the Download buttons and talk to the helper on your PC. Nothing is sent anywhere else.

**Good to know**

- **Stable extension ID:** the ID is always `djjgdjmancgjcgmopjeebfolmmangolk`, because `manifest.json` includes a fixed key. The helper only accepts requests from that ID, so don't remove the `key` field.
- **Keep the folder in place:** the browser loads the extension from that folder every time it starts. If you move or delete the folder, the extension stops working. Load it again from the new location, and run `host\install.ps1` again.
- **Developer mode warning:** Chrome may show a banner about developer-mode extensions on startup. That's normal for unpacked extensions; close it or click **Keep**.
- **After changing the code:** click the reload icon on the extension's card in `chrome://extensions`, then reload any open tabs.
- **Upgrading from the YouTube-only version:** click **Reload** on the extension's card and accept the new permissions, then reload any open tabs. The helper doesn't need to be installed again.
- **Other Chromium browsers** (Vivaldi, Opera and others) can load the extension the same way, but `install.ps1` only registers the helper for Chrome, Brave and Edge.

### 3. Check that everything works

The Settings page opens automatically after installing. Under **Health check**, every tool should show a green dot. If something is missing, install it, restart Chrome, and click **Check again**.

## Using it

- **On YouTube**: click **Download** next to Like and Share. On Shorts, the button is in the side action bar.
- **On other sites**: hover the video and click the **Download** pill in its top-right corner. You can also right-click the page, the video or a link to a video and choose **Download video**.
- **From the toolbar**: click the extension icon on any page with a video. On other pages, paste a link instead.
- **If the site isn't supported directly**: you'll see **Videos found on this page**. The first entry (marked "Best guess") is usually the main video. If the list is empty, start playing the video, then click **Refresh**.
- **Progress**: the toolbar icon shows the percentage. The **Queue** tab shows every download. A notification appears when a download finishes, with buttons to open the file or its folder.

Files are saved to your Downloads folder unless you choose another one in Settings.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "One-time setup needed" | Run `host\install.ps1`, then reload the extension in `chrome://extensions`. |
| A tool shows "Not found" after installing it | Restart Chrome completely, so it picks up the new PATH. |
| Downloads suddenly fail or show HTTP 403 | Click **Update yt-dlp** in Settings. Sites change often, and yt-dlp releases fixes quickly. |
| "No video found yet" | Start playing the video on the page, then click **Refresh**. Many sites only load the video when it plays. |
| A detected stream fails with HTTP 403 | Stream links often expire. Reload the page, play the video again and pick the new entry. |
| "Age-restricted", "sign in" or "confirm you're not a bot" | Export the cookies of that site to a `cookies.txt` file and choose it in Settings. |
| A site shows a Cloudflare or "unsupported browser" error | Install yt-dlp's browser impersonation support: `pip install -U "yt-dlp[default,curl-cffi]"` (or use the yt-dlp `.exe` release, which includes it). |
| "This video is DRM-protected" | DRM-protected video can't be downloaded. |
| The hover pill doesn't appear | Check the hover option and the **Excluded sites** list in Settings. Reload the tab if it was open before the extension was installed or updated. Videos inside embedded frames don't get the pill; use the toolbar icon instead. |
| The Download button doesn't appear on YouTube | Reload the page. If YouTube changed its layout, a floating Download button appears in the bottom-right corner instead. |
| The video plays without picture in some players | Choose an **H.264** quality, or set **Preferred video codec** to H.264 in Settings. |
| Anything else | Check the helper log at `%LOCALAPPDATA%\YTDownloader\host.log`. |

If you moved the project folder, run `host\install.ps1` again so the helper points to the new location.

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File host\uninstall.ps1
```

Then remove the extension in `chrome://extensions`. Downloaded files are not touched.

## How it works

```mermaid
flowchart LR
    subgraph browser [Chrome]
        YtButton["content.js - YouTube button"]
        HoverPill["content-generic.js - hover pill"]
        Modal["ui/modal.js - in-page picker"]
        Popup["popup - picker, queue, history"]
        Options["options - settings, health check"]
        Background["background.js - jobs, stream detection, right-click menu"]
    end
    subgraph local [Your PC]
        Host["host/ytdl_host.py"]
        YtDlp[yt-dlp]
        Ffmpeg[FFmpeg]
    end
    YtButton --> Modal
    HoverPill --> Modal
    Modal <--> Background
    Popup <--> Background
    Options <--> Background
    Background <-->|"native messaging (JSON over stdio)"| Host
    Host --> YtDlp --> Ffmpeg
```

1. The picker asks the background worker for the page's formats. The worker sends a `getFormats` request to the helper, which runs `yt-dlp -J` on the page URL and returns a trimmed list of video and audio formats (including formats that already contain sound, which most non-YouTube sites use).
2. If yt-dlp can't read the page, the worker answers with the streams it saw the tab load. It watches responses with `chrome.webRequest` and keeps HLS/DASH manifests and media files, skipping small files and stream segments. Picking one runs `getFormats` on the stream URL, with the page as the Referer.
3. When you click Download, the worker queues a job and sends `download` to the helper with the chosen format IDs (and the Referer, if any).
4. The helper runs yt-dlp in a per-job temporary folder, streams progress back, and moves the finished file into your download folder. Canceled or failed downloads leave nothing behind.

## Project structure

```
extension/
  manifest.json         Manifest V3 with a fixed key (stable extension ID)
  background.js         Native messaging, queue, badge, notifications, history,
                        stream detection and the right-click menu
  content.js / .css     Download button on YouTube pages
  content-generic.js    Hover Download pill on other sites
  ui/common.js          Shared settings, URL parsing, formatting and error messages
  ui/picker.js / .css   Quality picker, detected-streams list, job cards, setup screen, design tokens
  ui/modal.js           In-page download modal used by both content scripts
  popup/                Toolbar popup (Download, Queue, History)
  options/              Settings page and health check
  icons/                Generated PNG icons
host/
  ytdl_host.py          Native messaging helper (runs yt-dlp and FFmpeg)
  ytdl_host.bat         Launcher template (install.ps1 writes the real one)
  com.local.ytdl.json   Host manifest template
  install.ps1           Registers the helper, optionally installs tools
  uninstall.ps1         Removes the registration and helper data
tools/
  make_icons.py         Regenerates the icons (python tools/make_icons.py)
```
