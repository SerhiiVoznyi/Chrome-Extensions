"""Validate and package every extension in the repository.

An extension is any top-level folder that contains extension/manifest.json.

Usage:
    python .github/scripts/extensions.py validate
    python .github/scripts/extensions.py package [--out dist]
"""

from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REQUIRED_FIELDS = ("manifest_version", "name", "version", "description")
PACKAGE_EXCLUDE_DIRS = {"__pycache__", ".git", "node_modules", ".venv", "venv", "dist"}
PACKAGE_EXCLUDE_SUFFIXES = {".pyc", ".pyo", ".log", ".pem", ".zip", ".crx"}


def find_manifests() -> list[Path]:
    return sorted(ROOT.glob("*/extension/manifest.json"))


def referenced_files(manifest: dict) -> list[str]:
    files: list[str] = []
    files += list((manifest.get("icons") or {}).values())
    action = manifest.get("action") or {}
    icon = action.get("default_icon")
    if isinstance(icon, dict):
        files += list(icon.values())
    elif isinstance(icon, str):
        files.append(icon)
    if action.get("default_popup"):
        files.append(action["default_popup"])
    worker = (manifest.get("background") or {}).get("service_worker")
    if worker:
        files.append(worker)
    for key in ("options_page", "devtools_page"):
        if manifest.get(key):
            files.append(manifest[key])
    options_ui = (manifest.get("options_ui") or {}).get("page")
    if options_ui:
        files.append(options_ui)
    for script in manifest.get("content_scripts") or []:
        files += script.get("js", []) + script.get("css", [])
    return files


def validate_manifest(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return [f"invalid JSON: {exc}"]

    for field in REQUIRED_FIELDS:
        if field not in manifest:
            errors.append(f"missing required field '{field}'")
    if manifest.get("manifest_version") != 3:
        errors.append(f"manifest_version must be 3, got {manifest.get('manifest_version')!r}")

    base = path.parent
    for rel in referenced_files(manifest):
        if not (base / rel).is_file():
            errors.append(f"referenced file not found: {rel}")
    return errors


def cmd_validate() -> int:
    manifests = find_manifests()
    if not manifests:
        print("No extensions found (expected */extension/manifest.json).")
        return 1

    failed = False
    for path in manifests:
        rel = path.relative_to(ROOT).as_posix()
        errors = validate_manifest(path)
        if errors:
            failed = True
            print(f"FAIL {rel}")
            for error in errors:
                print(f"  - {error}")
                print(f"::error file={rel}::{error}")
        else:
            print(f"OK   {rel}")
    return 1 if failed else 0


def should_package(rel: Path) -> bool:
    if any(part in PACKAGE_EXCLUDE_DIRS for part in rel.parts):
        return False
    return rel.suffix.lower() not in PACKAGE_EXCLUDE_SUFFIXES


def cmd_package(out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    for path in find_manifests():
        project = path.parent.parent
        version = json.loads(path.read_text(encoding="utf-8")).get("version", "0.0.0")
        archive = out_dir / f"{project.name}-v{version}.zip"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
            for file in sorted(project.rglob("*")):
                rel = file.relative_to(project)
                if should_package(rel) and file.is_file():
                    zf.write(file, Path(project.name) / rel)
        print(f"Built {archive.relative_to(ROOT).as_posix()}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("validate", help="validate every manifest.json")
    package = sub.add_parser("package", help="zip every extension project")
    package.add_argument("--out", default="dist", help="output folder (default: dist)")
    args = parser.parse_args()

    if args.command == "validate":
        return cmd_validate()
    return cmd_package(ROOT / args.out)


if __name__ == "__main__":
    sys.exit(main())
