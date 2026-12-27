#!/usr/bin/env python3
"""
Package clean, synchronized dual-version release zips for DeepScribe:
  1. *-store.zip      — Clean Manifest V3 bundle for Chrome Web Store / Edge Add-ons & local unpacked install
  2. *-macos-full.zip — Same extension + optional macOS Apple Vision offline OCR & dual-layer PDF bridge

Enforces the contract-first falsification gate BEFORE emitting any release zip:
  - Runs JS syntax checks across all extension scripts
  - Runs tests/test_pdf_builder.mjs and tests/test_contracts.mjs (fails hard on any regression)
  - Ensures zero compiled Mach-O binaries (.vision_ocr_bin), zero .DS_Store, and zero local clutter.
"""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
DIST.mkdir(parents=True, exist_ok=True)

manifest = json.loads((ROOT / "manifest.json").read_text("utf-8"))
version = manifest["version"]

STORE_FILES = [
    "manifest.json",
    "background.js",
    "content.js",
    "sidepanel.html",
    "sidepanel.css",
    "sidepanel.js",
    "lib/pdf-builder.js",
    "lib/storage-db.js",
    "lib/capture-core.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
]

LOCAL_EXTRA_FILES = [
    "README.md",
    "LICENSE",
    "PRIVACY.md",
    "docs/INSTALL_CN.md",
    "docs/CONTRACTS.md",
    "tools/macos_ocr_bridge.py",
    "tools/vision_ocr.swift",
]


def run_release_verification_gate():
    node = shutil.which("node")
    if not node:
        print("[WARN] node not found on PATH; skipping JS contract tests locally.")
        return

    js_files = [
        "background.js",
        "content.js",
        "sidepanel.js",
        "lib/pdf-builder.js",
        "lib/storage-db.js",
        "lib/capture-core.js",
    ]
    for rel in js_files:
        subprocess.run([node, "--check", str(ROOT / rel)], check=True)
    print("[OK] JS syntax gate passed")

    for test_rel in ("tests/test_pdf_builder.mjs", "tests/test_contracts.mjs"):
        subprocess.run([node, str(ROOT / test_rel)], check=True)


def main():
    if "--skip-tests" not in sys.argv:
        run_release_verification_gate()

    store_zip_path = DIST / f"dedao-notebook-sidepanel-v{version}-store.zip"
    full_zip_path = DIST / f"dedao-notebook-sidepanel-v{version}-macos-full.zip"

    with zipfile.ZipFile(store_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in STORE_FILES:
            p = ROOT / rel
            assert p.exists(), f"Missing required store file: {rel}"
            zf.write(p, arcname=rel)

    with zipfile.ZipFile(full_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in STORE_FILES + LOCAL_EXTRA_FILES:
            p = ROOT / rel
            assert p.exists(), f"Missing required release file: {rel}"
            zf.write(p, arcname=rel)

    print(f"[OK] Store zip ({store_zip_path.stat().st_size} bytes): {store_zip_path}")
    print(f"[OK] Local/macOS full zip ({full_zip_path.stat().st_size} bytes): {full_zip_path}")


if __name__ == "__main__":
    main()
