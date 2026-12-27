#!/usr/bin/env python3
"""
macOS Apple Vision Local OCR & Dual-Layer Searchable PDF Bridge for DeepScribe.

Zero third-party pip dependencies. Uses macOS native Vision.framework + CoreText
to OCR Dedao (dedao.cn) book pages offline (~80ms/page) and generate compact
dual-layer searchable PDFs (original compressed JPEG + invisible Chinese/English
text layer) ready for NotebookLM.

Usage:
    python3 tools/macos_ocr_bridge.py
"""

import base64
import json
import os
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 18992  # Dedicated port for DeepScribe (avoids conflict with DeepRead's 18991)
TOOLS_DIR = Path(__file__).resolve().parent
SWIFT_SRC = TOOLS_DIR / "vision_ocr.swift"
BIN_PATH = TOOLS_DIR / ".vision_ocr_bin"


def ensure_compiled() -> Path:
    if not BIN_PATH.exists() or SWIFT_SRC.stat().st_mtime > BIN_PATH.stat().st_mtime:
        print("[DeepScribe Bridge] 首次编译 macOS Apple Vision 原生识字与双层 PDF 引擎 (-O)...")
        subprocess.run(
            ["swiftc", "-O", str(SWIFT_SRC), "-o", str(BIN_PATH)],
            check=True,
        )
    return BIN_PATH


def decode_data_url(data_url: str) -> bytes:
    if "," in data_url:
        data_url = data_url.split(",", 1)[1]
    return base64.b64decode(data_url)


class DeepScribeBridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_cors_headers(self, status=200, content_type="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_OPTIONS(self):
        self._send_cors_headers(204)

    def do_GET(self):
        if self.path.startswith("/health"):
            self._send_cors_headers(200)
            self.wfile.write(
                json.dumps(
                    {
                        "ok": True,
                        "engine": "macOS Apple Vision + CoreText PDF",
                        "port": PORT,
                        "capabilities": ["ocr", "searchable_pdf"],
                    }
                ).encode("utf-8")
            )
            return
        self._send_cors_headers(404)
        self.wfile.write(json.dumps({"ok": False, "error": "Not found"}).encode("utf-8"))

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_cors_headers(400)
            self.wfile.write(json.dumps({"ok": False, "error": f"Invalid JSON: {exc}"}).encode("utf-8"))
            return

        if self.path.startswith("/ocr"):
            self._handle_ocr(body)
            return

        if self.path.startswith("/build-searchable-pdf"):
            self._handle_build_pdf(body)
            return

        self._send_cors_headers(404)
        self.wfile.write(json.dumps({"ok": False, "error": "Not found"}).encode("utf-8"))

    def _handle_ocr(self, body):
        try:
            img_bytes = decode_data_url(body.get("image", ""))
        except Exception as exc:
            self._send_cors_headers(400)
            self.wfile.write(json.dumps({"ok": False, "error": f"Invalid image: {exc}"}).encode("utf-8"))
            return

        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
            tmp.write(img_bytes)
            tmp_path = tmp.name

        try:
            proc = subprocess.run(
                [str(BIN_PATH), "ocr", tmp_path],
                capture_output=True,
                text=True,
                timeout=30,
                check=True,
            )
            self._send_cors_headers(200)
            self.wfile.write(json.dumps({"ok": True, "text": proc.stdout.strip()}).encode("utf-8"))
        except Exception as exc:
            self._send_cors_headers(500)
            self.wfile.write(json.dumps({"ok": False, "error": str(exc)}).encode("utf-8"))
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    def _handle_build_pdf(self, body):
        title = body.get("title") or "DeepScribe Book"
        pages = body.get("pages") or []
        if not pages:
            self._send_cors_headers(400)
            self.wfile.write(json.dumps({"ok": False, "error": "No pages provided"}).encode("utf-8"))
            return

        with tempfile.TemporaryDirectory(prefix="deepscribe_pdf_") as tmpdir:
            tmp_root = Path(tmpdir)
            manifest_pages = []
            for idx, page in enumerate(pages, start=1):
                img_bytes = decode_data_url(page.get("image", ""))
                img_path = tmp_root / f"page_{idx:04d}.jpg"
                img_path.write_bytes(img_bytes)
                manifest_pages.append({"imagePath": str(img_path)})

            manifest_path = tmp_root / "manifest.json"
            manifest_path.write_text(
                json.dumps({"title": title, "pages": manifest_pages}, ensure_ascii=False),
                encoding="utf-8",
            )
            out_pdf = tmp_root / "output.pdf"

            try:
                subprocess.run(
                    [str(BIN_PATH), "build-pdf", str(manifest_path), str(out_pdf)],
                    capture_output=True,
                    text=True,
                    timeout=max(60, len(pages) * 5),
                    check=True,
                )
                pdf_bytes = out_pdf.read_bytes()
                self._send_cors_headers(200, content_type="application/pdf")
                self.wfile.write(pdf_bytes)
            except Exception as exc:
                self._send_cors_headers(500)
                self.wfile.write(json.dumps({"ok": False, "error": str(exc)}).encode("utf-8"))


def main():
    ensure_compiled()
    server = ThreadingHTTPServer((HOST, PORT), DeepScribeBridgeHandler)
    print(f"[DeepScribe Bridge] macOS Apple Vision 离线引擎已就绪: http://{HOST}:{PORT}")
    print("[DeepScribe Bridge] 按 Ctrl+C 停止服务。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[DeepScribe Bridge] 已停止。")


if __name__ == "__main__":
    main()
