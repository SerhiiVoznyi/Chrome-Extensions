# Security Policy

## Supported versions

Only the latest version of each extension on the `main` branch receives security fixes.

## Reporting a vulnerability

**Please don't report security problems in public issues.**

Report them privately through [GitHub Security Advisories](https://github.com/SerhiiVoznyi/Chrome-Extensions/security/advisories/new). Include:

- the affected extension and version
- a description of the issue and its impact
- steps to reproduce, or a proof of concept
- your browser and operating system

You should get an acknowledgment within 7 days. Once the issue is confirmed, a fix is prepared and released, and you are credited in the advisory unless you prefer to stay anonymous.

## Scope

In scope:

- extension code (background workers, content scripts, popups and options pages)
- native messaging helpers and their install scripts (for example `Chrome-Video-Downloader/host/`)
- excessive or unexplained permissions in a manifest

Out of scope:

- vulnerabilities in third-party tools such as yt-dlp, FFmpeg or the browser itself (report those upstream)
- problems that require an already compromised machine or browser profile
