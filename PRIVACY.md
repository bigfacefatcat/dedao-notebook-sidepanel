# Privacy Policy — DeepScribe (`dedao-notebook-sidepanel`)

**Last updated:** 2026-12-27

DeepScribe is a local-first Chrome / Edge Side Panel extension designed exclusively for personal study workflows on `dedao.cn` (得到网页版).

## 1. Zero Telemetry & Zero Backend Servers
- DeepScribe does **not** operate any developer-owned backend server, analytics service, or tracking script.
- We do **not** collect, transmit, sell, or share any browsing history, account credentials, cookies, or book content.

## 2. Local Storage Only
- Captured page images and extracted text are stored exclusively inside your own browser's local **IndexedDB** (`DeepScribeDB`) to support breakpoint resume and local PDF/Markdown export. You can delete any page or clear any book at any time.
- User preferences (compression preset, theme, page-turn interval, and optional DeepSeek API key) are stored locally in `chrome.storage.local`.

## 3. Optional Third-Party & Local Services
- **DeepSeek API (Optional, BYOK)**: Only if you explicitly enter your own DeepSeek API Key and enable the Markdown study-guide option, text excerpts are sent directly from your browser to `https://api.deepseek.com/chat/completions`.
- **macOS Local Apple Vision Bridge (Optional)**: Only if you explicitly start `tools/macos_ocr_bridge.py` on your own machine, page images are sent over loopback (`http://127.0.0.1:18992`) and never leave your computer.

## 4. Strict Site Scope
- Content scripts run **only** on `https://dedao.cn/*` and `https://*.dedao.cn/*`. DeepScribe never reads or accesses any other websites.

## 5. Personal Study & Copyright Notice
- DeepScribe is intended solely for personal study, accessibility, and private note-taking (such as importing your own legitimately purchased books into NotebookLM). Please respect copyright laws and never redistribute exported files.
