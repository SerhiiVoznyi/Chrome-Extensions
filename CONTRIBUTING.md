# Contributing

Thanks for your interest in improving these extensions. This guide explains how the repository is organized and how to get a change merged.

## Ground rules

- Be respectful. This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report security problems privately. See [SECURITY.md](SECURITY.md).
- Keep pull requests focused: one extension and one topic per PR when possible.

## Repository layout

Every extension is a top-level folder with the same shape:

```
<Extension-Name>/
  extension/        Browser-loadable source, contains manifest.json
  host/             (optional) Native messaging helper
  tools/            (optional) Developer scripts
  README.md         What it does, how to install and use it
```

CI discovers extensions by looking for `*/extension/manifest.json`, so keep that path.

## Development setup

1. Fork and clone the repository.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the `extension` folder you want to work on.
3. Follow any extra setup in that extension's README (for example, installing a native helper).
4. After editing code, click the reload icon on the extension's card and reload any open tabs.

## Adding a new extension

1. Create `<Extension-Name>/extension/manifest.json` with `"manifest_version": 3`, plus `name`, `version` and `description`.
2. Add icons (16, 32, 48 and 128 px) and reference them in the manifest.
3. Write `<Extension-Name>/README.md`.
4. Add a row to the extensions table in the root [README](README.md).
5. Add the extension to the dropdown in [`.github/ISSUE_TEMPLATE/bug_report.yml`](.github/ISSUE_TEMPLATE/bug_report.yml).

## Code style

- Use plain JavaScript (ES2022+) unless an extension already uses a build step.
- Indent with 2 spaces for JS, JSON, CSS and HTML, and 4 spaces for Python and PowerShell. [`.editorconfig`](.editorconfig) sets this for most editors.
- Python must pass `ruff check`.
- Request the fewest permissions an extension needs, and explain each permission in its README.
- Never send user data to remote servers without clear, documented consent.

## Commits and pull requests

1. Create a branch from `main`, for example `feat/video-downloader-playlists` or `fix/video-downloader-shorts-button`.
2. Write clear commit messages. [Conventional Commits](https://www.conventionalcommits.org/) are encouraged, for example `feat(video-downloader): add playlist support`.
3. Bump `version` in `manifest.json` when you change the behavior of an extension.
4. Open a pull request and fill in the template. CI must pass before merge.

## Releases

Pushing a tag such as `v1.0.0` or `video-downloader-v2.1.0` builds a `.zip` of every extension and attaches the files to a GitHub Release.
