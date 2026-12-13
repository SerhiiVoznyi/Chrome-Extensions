"""Native messaging host for the Video Downloader (Local) Chrome extension.

Chrome starts this script (through ytdl_host.bat) and talks to it over
stdin/stdout. Every message is a 4-byte little-endian length followed by
UTF-8 JSON. The host runs yt-dlp and ffmpeg and reports progress back.
"""

import json
import os
import shutil
import struct
import subprocess
import sys
import threading
import time
import traceback

IS_WINDOWS = os.name == "nt"
CREATE_NO_WINDOW = 0x08000000 if IS_WINDOWS else 0
APP_DIR = os.path.join(
    os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.local/share"), "YTDownloader"
)
TEMP_ROOT = os.path.join(APP_DIR, "tmp")
LOG_PATH = os.path.join(APP_DIR, "host.log")
PROGRESS_INTERVAL = 0.25

if IS_WINDOWS:
    import msvcrt

    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)


class HostError(Exception):
    def __init__(self, message, code="ERROR"):
        super().__init__(message)
        self.code = code


# --------------------------------------------------------------------------
# Logging and messaging
# --------------------------------------------------------------------------

_log_lock = threading.Lock()
_send_lock = threading.Lock()


def log(*parts):
    try:
        os.makedirs(APP_DIR, exist_ok=True)
        with _log_lock:
            if os.path.exists(LOG_PATH) and os.path.getsize(LOG_PATH) > 1_000_000:
                os.replace(LOG_PATH, LOG_PATH + ".old")
            with open(LOG_PATH, "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(p) for p in parts) + "\n")
    except OSError:
        pass


def send(message):
    data = json.dumps(message, ensure_ascii=False).encode("utf-8")
    with _send_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def read_message():
    header = sys.stdin.buffer.read(4)
    if len(header) < 4:
        return None
    (length,) = struct.unpack("<I", header)
    body = sys.stdin.buffer.read(length)
    return json.loads(body.decode("utf-8"))


# --------------------------------------------------------------------------
# Tool discovery
# --------------------------------------------------------------------------


def _registry_path_dirs():
    """Read PATH from the registry, because Chrome may have been started before
    the tools were installed and so carries an outdated PATH."""
    if not IS_WINDOWS:
        return []
    import winreg

    dirs = []
    keys = [
        (winreg.HKEY_CURRENT_USER, r"Environment"),
        (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
    ]
    for root, sub in keys:
        try:
            with winreg.OpenKey(root, sub) as key:
                value, _ = winreg.QueryValueEx(key, "Path")
                dirs += [os.path.expandvars(p) for p in value.split(";") if p.strip()]
        except OSError:
            pass
    return dirs


def _build_env():
    env = dict(os.environ)
    home = os.path.expanduser("~")
    local = os.environ.get("LOCALAPPDATA", "")
    extra = [
        os.path.join(local, "Microsoft", "WinGet", "Links"),
        os.path.join(home, ".deno", "bin"),
        os.path.join(os.environ.get("ProgramFiles", ""), "ffmpeg", "bin"),
        r"C:\ffmpeg\bin",
    ]
    dirs = []
    for d in env.get("PATH", "").split(os.pathsep) + _registry_path_dirs() + extra:
        if d and d not in dirs and os.path.isdir(d):
            dirs.append(d)
    env["PATH"] = os.pathsep.join(dirs)
    env["NO_COLOR"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    return env


ENV = _build_env()


def which(name):
    return shutil.which(name, path=ENV["PATH"])


def ytdlp_command():
    exe = which("yt-dlp")
    if exe:
        return [exe]
    try:
        import importlib.util

        if importlib.util.find_spec("yt_dlp"):
            return [sys.executable, "-m", "yt_dlp"]
    except (ImportError, ValueError):
        pass
    raise HostError(
        "yt-dlp was not found. Install it with: winget install yt-dlp.yt-dlp", "NO_YTDLP"
    )


def ytdlp_base():
    cmd = ytdlp_command() + ["--encoding", "utf-8", "--no-playlist"]
    ffmpeg = which("ffmpeg")
    if ffmpeg:
        cmd += ["--ffmpeg-location", os.path.dirname(ffmpeg)]
    return cmd


def request_args(msg):
    args = []
    if msg.get("cookies") and os.path.isfile(msg["cookies"]):
        args += ["--cookies", msg["cookies"]]
    if msg.get("referer"):
        args += ["--referer", msg["referer"]]
    if msg.get("userAgent"):
        args += ["--user-agent", msg["userAgent"]]
    return args


def run(cmd, timeout=120):
    log("run:", subprocess.list2cmdline(cmd))
    proc = subprocess.run(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=ENV,
        timeout=timeout,
        creationflags=CREATE_NO_WINDOW,
    )
    out = proc.stdout.decode("utf-8", "replace")
    err = proc.stderr.decode("utf-8", "replace")
    return proc.returncode, out, err


def first_error(stderr):
    lines = [l.strip() for l in stderr.splitlines() if l.strip()]
    for line in lines:
        if line.startswith("ERROR:"):
            return line[len("ERROR:"):].strip()
    return lines[-1] if lines else "Unknown error"


def tool_version(cmd):
    try:
        code, out, err = run(cmd, timeout=20)
        text = (out or err).strip().splitlines()
        return text[0].strip() if code == 0 and text else None
    except (OSError, subprocess.SubprocessError):
        return None


def default_download_dir():
    return os.path.join(os.path.expanduser("~"), "Downloads")


# --------------------------------------------------------------------------
# Format listing
# --------------------------------------------------------------------------

CODEC_NAMES = [
    (("avc1", "avc3", "h264"), "H.264"),
    (("av01",), "AV1"),
    (("vp09", "vp9"), "VP9"),
    (("hev1", "hvc1", "h265"), "H.265"),
    (("opus",), "Opus"),
    (("mp4a", "aac"), "AAC"),
    (("ac-3", "ac3"), "AC-3"),
    (("ec-3", "eac3"), "E-AC-3"),
    (("vorbis",), "Vorbis"),
]
VIDEO_CODEC_RANK = {"AV1": 0, "VP9": 1, "H.265": 2, "H.264": 3}
AUDIO_EXTS = {"mp3", "m4a", "aac", "opus", "ogg", "oga", "wav", "flac"}


def codec_name(codec):
    c = (codec or "").lower()
    for prefixes, name in CODEC_NAMES:
        if c.startswith(prefixes):
            return name
    return c.split(".")[0].upper() or "?"


def estimate_size(f, duration):
    if f.get("filesize"):
        return int(f["filesize"]), False
    if f.get("filesize_approx"):
        return int(f["filesize_approx"]), True
    if f.get("tbr") and duration:
        return int(f["tbr"] * duration * 125), True
    return None, True


def _better(new, old):
    """Prefer direct https downloads over HLS, then entries with a known size."""
    rank = lambda e: (e["protocol"].startswith("http") and "m3u8" not in e["protocol"], e["size"] is not None, e.get("tbr") or 0)
    return rank(new) > rank(old)


def trim_formats(info):
    duration = info.get("duration") or 0
    videos, audios = {}, {}
    for f in info.get("formats") or []:
        # yt-dlp uses None for "unknown" and "none" for "not present".
        vcodec, acodec = f.get("vcodec"), f.get("acodec")
        if f.get("ext") in ("mhtml", "html") or (vcodec == "none" and acodec == "none"):
            continue
        size, approx = estimate_size(f, duration)
        protocol = f.get("protocol") or ""
        audio_only = vcodec == "none" or (vcodec is None and f.get("ext") in AUDIO_EXTS and not f.get("height"))
        if not audio_only:
            entry = {
                "id": f["format_id"],
                "height": f.get("height"),
                "width": f.get("width"),
                "fps": round(f["fps"]) if f.get("fps") else None,
                "codec": codec_name(vcodec),
                "ext": f.get("ext"),
                "hdr": (f.get("dynamic_range") or "SDR") != "SDR",
                "hasAudio": acodec != "none",
                "note": f.get("format_note") or f.get("format_id"),
                "size": size,
                "approx": approx,
                "tbr": f.get("tbr"),
                "protocol": protocol,
            }
            if entry["height"]:
                key = (entry["height"], entry["fps"], entry["codec"], entry["hdr"], entry["hasAudio"])
            else:
                key = ("id", entry["id"])
            if key not in videos or _better(entry, videos[key]):
                videos[key] = entry
        elif acodec != "none":
            note = f.get("format_note") or ""
            entry = {
                "id": f["format_id"],
                "abr": round(f.get("abr") or f.get("tbr") or 0),
                "codec": codec_name(acodec),
                "ext": f.get("ext"),
                "size": size,
                "approx": approx,
                "language": f.get("language"),
                "original": "original" in note.lower() or (f.get("language_preference") or -1) >= 10,
                "drc": "drc" in str(f["format_id"]).lower() or "drc" in note.lower(),
                "note": note,
                "tbr": f.get("tbr"),
                "protocol": protocol,
            }
            key = (entry["codec"], entry["abr"] // 8, entry["language"], entry["drc"])
            if key not in audios or _better(entry, audios[key]):
                audios[key] = entry

    separate = {v["height"] for v in videos.values() if not v["hasAudio"] and v["height"]}
    video = sorted(
        (v for v in videos.values() if not (v["hasAudio"] and v["height"] in separate)),
        key=lambda v: (
            -(v["height"] or 0), -(v["fps"] or 0), v["hdr"], VIDEO_CODEC_RANK.get(v["codec"], 9), -(v["tbr"] or 0),
        ),
    )
    has_original = any(a["original"] for a in audios.values())
    audio = sorted(
        audios.values(),
        key=lambda a: (has_original and not a["original"], a["drc"], -a["abr"], a["codec"] != "Opus"),
    )
    for entry in video + audio:
        entry.pop("tbr", None)
        entry.pop("protocol", None)
    return video, audio


def handle_get_formats(msg):
    url = msg.get("url")
    if not url:
        raise HostError("No video URL was given.", "BAD_REQUEST")
    cmd = ytdlp_base() + ["-J", "--no-warnings"] + request_args(msg)
    code, out, err = run(cmd + ["--", url], timeout=120)
    if code != 0 or not out.strip():
        message = first_error(err)
        raise HostError(message, "UNSUPPORTED" if "unsupported url" in message.lower() else "YTDLP")
    info = json.loads(out)
    if info.get("_type") == "playlist":
        entries = [e for e in info.get("entries") or [] if e]
        if len(entries) != 1:
            raise HostError(
                "This page has several videos. Open the one you want, or play it and try again.", "PLAYLIST"
            )
        info = entries[0]
    if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
        raise HostError("Live streams and upcoming premieres can't be downloaded.", "LIVE")
    video, audio = trim_formats(info)
    if not video and not audio:
        raise HostError("No downloadable formats were found for this video.", "UNSUPPORTED")
    vid = info.get("id")
    is_youtube = (info.get("extractor_key") or "").lower() == "youtube"
    domain = info.get("webpage_url_domain") or ""
    extractor = info.get("extractor_key") or ""
    return {
        "id": vid,
        "title": info.get("title") or vid,
        "channel": info.get("channel") or info.get("uploader") or domain,
        "site": domain if extractor.lower() == "generic" else (extractor or domain),
        "duration": info.get("duration"),
        "thumbnail": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg" if is_youtube and vid else info.get("thumbnail"),
        "url": info.get("webpage_url") or url,
        "video": video,
        "audio": audio,
    }


# --------------------------------------------------------------------------
# Downloads
# --------------------------------------------------------------------------

POSTPROCESSOR_LABELS = {
    "Merger": "Merging video and audio",
    "ExtractAudio": "Converting audio",
    "VideoRemuxer": "Converting container",
    "VideoConvertor": "Converting video",
    "EmbedThumbnail": "Embedding thumbnail",
    "EmbedSubtitle": "Embedding subtitles",
    "Metadata": "Writing metadata",
    "FFmpegMetadata": "Writing metadata",
    "ThumbnailsConvertor": "Preparing thumbnail",
    "FixupM4a": "Fixing up file",
    "FixupM3u8": "Fixing up file",
    "FixupDuplicateMoov": "Fixing up file",
    "MoveFiles": "Finishing",
}

PROGRESS_TEMPLATE = (
    "download:@@P %(info.format_id)s|%(progress.status)s|%(progress.downloaded_bytes)s|"
    "%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s"
)
POSTPROCESS_TEMPLATE = "postprocess:@@PP %(progress.postprocessor)s|%(progress.status)s"

_jobs = {}
_jobs_lock = threading.Lock()


def _num(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def build_download_command(msg, temp_dir):
    mode = msg.get("mode", "av")
    video_id = msg.get("videoId")
    audio_id = msg.get("audioId")
    container = msg.get("container") or "mp4"
    audio_format = msg.get("audioFormat") or "mp3"
    folder = msg.get("folder") or default_download_dir()
    template = msg.get("template") or "%(title)s [%(id)s].%(ext)s"
    os.makedirs(folder, exist_ok=True)

    cmd = ytdlp_base() + [
        "--newline",
        "--progress",
        "--quiet",
        "--no-simulate",
        "--progress-template", PROGRESS_TEMPLATE,
        "--progress-template", POSTPROCESS_TEMPLATE,
        "--print", "after_move:@@FILE %(filepath)s",
        "-P", folder,
        "-P", f"temp:{temp_dir}",
        "-o", template,
    ]

    if mode == "audio":
        cmd += ["-f", audio_id or "ba/b"]
        if audio_format != "original":
            cmd += ["-x", "--audio-format", audio_format]
            bitrate = str(msg.get("audioBitrate") or "best")
            cmd += ["--audio-quality", "0" if bitrate == "best" or audio_format != "mp3" else f"{bitrate}K"]
    elif mode == "video":
        cmd += ["-f", video_id or "bv", "--remux-video", container]
    else:
        if video_id and audio_id:
            cmd += ["-f", f"{video_id}+{audio_id}", "--merge-output-format", container]
        elif video_id:
            cmd += ["-f", video_id, "--remux-video", container]
        else:
            cmd += ["-f", "bv*+ba/b", "--merge-output-format", container]

    if msg.get("embedSubs") and mode != "audio":
        cmd += ["--embed-subs", "--sub-langs", "all,-live_chat"]
    thumb_ok = not (mode != "audio" and container == "webm") and not (mode == "audio" and audio_format == "wav")
    if msg.get("embedThumbnail") and thumb_ok:
        cmd += ["--embed-thumbnail"]
    if msg.get("embedMetadata"):
        cmd += ["--embed-metadata", "--embed-chapters"]
    start, end = (msg.get("trimStart") or "").strip(), (msg.get("trimEnd") or "").strip()
    if start or end:
        cmd += ["--download-sections", f"*{start or '0'}-{end or 'inf'}"]
    return cmd + request_args(msg) + ["--", msg["url"]]


class Job:
    def __init__(self, msg):
        self.id = msg["jobId"]
        self.msg = msg
        self.proc = None
        self.canceled = False
        self.temp_dir = os.path.join(TEMP_ROOT, "".join(c for c in self.id if c.isalnum() or c in "-_"))
        expected = msg.get("expectedSizes") or {}
        self.sizes = {str(k): _num(v) or 0 for k, v in expected.items()}
        self.done = {}
        self.last_sent = 0.0
        self.stage = "downloading"
        self.stage_label = "Downloading"

    def overall_percent(self):
        total = sum(self.sizes.values())
        if total <= 0:
            return None
        got = sum(min(self.done.get(k, 0), size) for k, size in self.sizes.items())
        return max(0.0, min(100.0, got * 100.0 / total))

    def report(self, force=False, **extra):
        now = time.monotonic()
        if not force and now - self.last_sent < PROGRESS_INTERVAL:
            return
        self.last_sent = now
        send({
            "type": "progress",
            "jobId": self.id,
            "stage": self.stage,
            "label": self.stage_label,
            "percent": self.overall_percent() if self.stage == "downloading" else None,
            **extra,
        })

    def on_progress(self, payload):
        parts = payload.split("|")
        if len(parts) < 7:
            return
        fid, status, downloaded, total, estimate, speed, eta = parts[:7]
        downloaded = _num(downloaded) or 0
        total = _num(total) or _num(estimate)
        if fid not in self.sizes or (total and total > 0):
            self.sizes[fid] = total or self.sizes.get(fid, 0)
        if status == "finished":
            downloaded = self.sizes.get(fid) or downloaded
        self.done[fid] = downloaded
        stage_changed = self.stage != "downloading"
        self.stage, self.stage_label = "downloading", "Downloading"
        self.report(
            force=stage_changed or status == "finished",
            speed=_num(speed),
            eta=_num(eta),
            downloadedBytes=sum(self.done.values()),
            totalBytes=sum(self.sizes.values()) or None,
        )

    def on_postprocess(self, payload):
        name, _, status = payload.partition("|")
        if status not in ("started", "processing"):
            return
        label = POSTPROCESSOR_LABELS.get(name.strip(), "Processing")
        if self.stage == "processing" and self.stage_label == label:
            return
        self.stage, self.stage_label = "processing", label
        self.report(force=True)

    def run(self):
        stderr_lines = []
        filepath = None
        try:
            shutil.rmtree(self.temp_dir, ignore_errors=True)
            os.makedirs(self.temp_dir, exist_ok=True)
            cmd = build_download_command(self.msg, self.temp_dir)
            log("download:", subprocess.list2cmdline(cmd))
            self.proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=ENV,
                creationflags=CREATE_NO_WINDOW,
            )

            def pump_stderr():
                for raw in self.proc.stderr:
                    line = raw.decode("utf-8", "replace").rstrip()
                    if line:
                        stderr_lines.append(line)
                        del stderr_lines[:-80]

            err_thread = threading.Thread(target=pump_stderr, daemon=True)
            err_thread.start()
            self.report(force=True)

            for raw in self.proc.stdout:
                line = raw.decode("utf-8", "replace").strip()
                if line.startswith("@@PP "):
                    self.on_postprocess(line[5:])
                elif line.startswith("@@P "):
                    self.on_progress(line[4:])
                elif line.startswith("@@FILE "):
                    filepath = line[7:].strip()
                elif line:
                    log("yt-dlp:", line)

            code = self.proc.wait()
            err_thread.join(timeout=5)
            for line in stderr_lines:
                log("yt-dlp stderr:", line)

            if self.canceled:
                send({"type": "canceled", "jobId": self.id})
            elif code == 0:
                send({"type": "done", "jobId": self.id, "filepath": filepath})
            else:
                send({"type": "error", "jobId": self.id, "error": first_error("\n".join(stderr_lines))})
        except HostError as e:
            send({"type": "error", "jobId": self.id, "error": str(e), "code": e.code})
        except Exception as e:  # noqa: BLE001 - report anything back to the UI
            log("job crash:", traceback.format_exc())
            send({"type": "error", "jobId": self.id, "error": f"Helper error: {e}"})
        finally:
            with _jobs_lock:
                _jobs.pop(self.id, None)
            self.cleanup()

    def cancel(self):
        self.canceled = True
        if self.proc and self.proc.poll() is None:
            kill_tree(self.proc)

    def cleanup(self):
        for _ in range(10):
            shutil.rmtree(self.temp_dir, ignore_errors=True)
            if not os.path.exists(self.temp_dir):
                return
            time.sleep(0.5)


def kill_tree(proc):
    if IS_WINDOWS:
        subprocess.run(
            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
        )
    else:
        proc.kill()


def handle_download(msg):
    if not msg.get("jobId") or not msg.get("url"):
        raise HostError("Missing jobId or url.", "BAD_REQUEST")
    ytdlp_command()
    if not which("ffmpeg"):
        raise HostError("ffmpeg was not found. Install it with: winget install Gyan.FFmpeg", "NO_FFMPEG")
    job = Job(msg)
    with _jobs_lock:
        if job.id in _jobs:
            raise HostError("This download is already running.", "BAD_REQUEST")
        _jobs[job.id] = job
    threading.Thread(target=job.run, daemon=True).start()
    return {"started": True}


def handle_cancel(msg):
    with _jobs_lock:
        job = _jobs.get(msg.get("jobId"))
    if job:
        job.cancel()
    return {"canceled": bool(job)}


# --------------------------------------------------------------------------
# Other commands
# --------------------------------------------------------------------------


def handle_ping(_msg):
    try:
        ytdlp = tool_version(ytdlp_command() + ["--version"])
    except HostError:
        ytdlp = None
    ffmpeg = which("ffmpeg")
    deno = which("deno")
    ffmpeg_version = tool_version([ffmpeg, "-version"]) if ffmpeg else None
    deno_version = tool_version([deno, "--version"]) if deno else None
    return {
        "python": sys.version.split()[0],
        "ytdlp": ytdlp,
        "ffmpeg": ffmpeg_version.replace("ffmpeg version ", "").split(" ")[0] if ffmpeg_version else None,
        "deno": deno_version.replace("deno ", "").split(" ")[0] if deno_version else None,
        "downloadsDir": default_download_dir(),
    }


def handle_update_ytdlp(_msg):
    cmd = ytdlp_command()
    if cmd[0] == sys.executable:
        cmd = [sys.executable, "-m", "pip", "install", "-U", "yt-dlp"]
    else:
        cmd = cmd + ["-U"]
    code, out, err = run(cmd, timeout=300)
    text = (out + "\n" + err).strip()
    if code != 0:
        raise HostError(text.splitlines()[-1] if text else "Update failed", "UPDATE_FAILED")
    return {"output": text, "version": tool_version(ytdlp_command() + ["--version"])}


def handle_open_file(msg):
    path = msg.get("path") or ""
    if not os.path.exists(path):
        raise HostError("The file no longer exists. It may have been moved or deleted.", "NOT_FOUND")
    if IS_WINDOWS:
        os.startfile(path)  # noqa: S606 - opening a user's own downloaded file
    else:
        subprocess.Popen(["xdg-open", path])
    return {}


def handle_open_folder(msg):
    path = msg.get("path") or msg.get("folder") or default_download_dir()
    if IS_WINDOWS:
        if os.path.isfile(path):
            subprocess.Popen(f'explorer /select,"{os.path.normpath(path)}"')
        else:
            folder = path if os.path.isdir(path) else os.path.dirname(path)
            if not os.path.isdir(folder):
                folder = default_download_dir()
            os.startfile(folder)  # noqa: S606
    else:
        subprocess.Popen(["xdg-open", path if os.path.isdir(path) else os.path.dirname(path)])
    return {}


PICKER_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
kind, title, initial = sys.argv[1], sys.argv[2], sys.argv[3]
if kind == "folder":
    path = filedialog.askdirectory(parent=root, title=title, initialdir=initial or None)
else:
    path = filedialog.askopenfilename(parent=root, title=title, initialdir=initial or None,
        filetypes=[("Cookies file", "*.txt"), ("All files", "*.*")])
sys.stdout.write(path or "")
"""


def _pick(kind, title, initial):
    code, out, err = run([sys.executable, "-c", PICKER_SCRIPT, kind, title, initial or ""], timeout=600)
    if code != 0:
        raise HostError("Could not open the file picker: " + first_error(err), "PICKER")
    path = out.strip()
    return {"path": os.path.normpath(path) if path else None}


def handle_pick_folder(msg):
    return _pick("folder", "Choose download folder", msg.get("initial") or default_download_dir())


def handle_pick_file(msg):
    return _pick("file", "Choose cookies.txt file", msg.get("initial") or os.path.expanduser("~"))


HANDLERS = {
    "ping": handle_ping,
    "getFormats": handle_get_formats,
    "download": handle_download,
    "cancel": handle_cancel,
    "updateYtDlp": handle_update_ytdlp,
    "openFile": handle_open_file,
    "openFolder": handle_open_folder,
    "pickFolder": handle_pick_folder,
    "pickFile": handle_pick_file,
}


def dispatch(msg):
    req_id = msg.get("id")
    handler = HANDLERS.get(msg.get("type"))
    try:
        if not handler:
            raise HostError(f"Unknown command: {msg.get('type')}", "BAD_REQUEST")
        result = handler(msg)
        send({"id": req_id, "ok": True, "result": result})
    except HostError as e:
        send({"id": req_id, "ok": False, "error": str(e), "code": e.code})
    except subprocess.TimeoutExpired:
        send({"id": req_id, "ok": False, "error": "yt-dlp took too long to respond.", "code": "TIMEOUT"})
    except Exception as e:  # noqa: BLE001
        log("handler crash:", traceback.format_exc())
        send({"id": req_id, "ok": False, "error": f"Helper error: {e}", "code": "ERROR"})


def main():
    log("host started, python", sys.version.split()[0])
    os.makedirs(TEMP_ROOT, exist_ok=True)
    while True:
        try:
            msg = read_message()
        except (OSError, ValueError) as e:
            log("read error:", e)
            break
        if msg is None:
            break
        threading.Thread(target=dispatch, args=(msg,), daemon=True).start()

    log("extension disconnected, stopping", len(_jobs), "job(s)")
    with _jobs_lock:
        jobs = list(_jobs.values())
    for job in jobs:
        job.cancel()
        job.cleanup()


if __name__ == "__main__":
    main()
