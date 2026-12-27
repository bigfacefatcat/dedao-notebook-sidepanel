/**
 * DeepScribe Side Panel Controller
 *
 * Orchestrates:
 * - Dedao (dedao.cn) active tab detection & breakpoint resume (IndexedDB)
 * - Single-page & human-paced auto-page-turn capture with perceptual deduplication
 * - Viewport-crop fallback when canvas is tainted or DOM-rendered
 * - Compact pure-JS PDF 1.4 export (with auto-splitting for NotebookLM)
 * - Optional macOS local Apple Vision offline OCR & searchable dual-layer PDF export
 * - Optional DeepSeek API (BYOK) structured NotebookLM study guide / Markdown cleanup
 */

(function () {
  "use strict";

  const QUALITY_PRESETS = {
    compact: { maxWidth: 1100, quality: 0.68 },
    balanced: { maxWidth: 1280, quality: 0.78 },
    high: { maxWidth: 1600, quality: 0.88 },
  };

  const THEMES = ["sepia", "paperwhite", "dark"];

  const DEFAULT_SETTINGS = {
    theme: "sepia",
    qualityPreset: "compact",
    trimMargins: true,
    grayscale: false,
    turnDelaySec: 2.2,
    maxPagesPerVol: 180,
    deepseekApiKey: "",
    deepseekModel: "deepseek-chat",
    useDeepSeekOnMd: false,
    bridgeUrl: "http://127.0.0.1:18992",
  };

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    tabId: null,
    windowId: null,
    meta: null,
    currentBookId: null,
    pages: [],
    isAutoRunning: false,
    stopRequested: false,
    bridgeOnline: false,
    bridgeCapabilities: {},
  };

  // DOM Elements
  const $ = (id) => document.getElementById(id);
  const el = {
    btnRefresh: $("btnRefresh"),
    btnTheme: $("btnTheme"),
    btnSettings: $("btnSettings"),
    connectionBanner: $("connectionBanner"),
    connectionText: $("connectionText"),
    bookTitleInput: $("bookTitleInput"),
    progressBadge: $("progressBadge"),
    chapterLine: $("chapterLine"),
    statPages: $("statPages"),
    statSize: $("statSize"),
    statOcr: $("statOcr"),
    btnAutoCapture: $("btnAutoCapture"),
    btnCaptureOne: $("btnCaptureOne"),
    statusLog: $("statusLog"),
    bridgeBadge: $("bridgeBadge"),
    btnExportPdf: $("btnExportPdf"),
    btnExportSearchablePdf: $("btnExportSearchablePdf"),
    btnExportMarkdown: $("btnExportMarkdown"),
    btnRunOcr: $("btnRunOcr"),
    exportProgress: $("exportProgress"),
    exportProgressFill: $("exportProgressFill"),
    exportProgressText: $("exportProgressText"),
    pagesCountLabel: $("pagesCountLabel"),
    btnToggleBooks: $("btnToggleBooks"),
    btnClearBook: $("btnClearBook"),
    bookshelfPanel: $("bookshelfPanel"),
    pagesGrid: $("pagesGrid"),
    settingsModal: $("settingsModal"),
    settingsBackdrop: $("settingsBackdrop"),
    btnCloseSettings: $("btnCloseSettings"),
    btnSaveSettings: $("btnSaveSettings"),
    optQualityPreset: $("optQualityPreset"),
    optTrimMargins: $("optTrimMargins"),
    optGrayscale: $("optGrayscale"),
    optTurnDelay: $("optTurnDelay"),
    optMaxPagesPerVol: $("optMaxPagesPerVol"),
    optDeepSeekKey: $("optDeepSeekKey"),
    optDeepSeekModel: $("optDeepSeekModel"),
    optUseDeepSeekOnMd: $("optUseDeepSeekOnMd"),
    optBridgeUrl: $("optBridgeUrl"),
    previewModal: $("previewModal"),
    previewBackdrop: $("previewBackdrop"),
    previewTitle: $("previewTitle"),
    previewImage: $("previewImage"),
    previewText: $("previewText"),
    btnClosePreview: $("btnClosePreview"),
  };

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function formatMB(bytes) {
    const mb = bytes / (1024 * 1024);
    return mb < 0.1 && bytes > 0 ? `${(bytes / 1024).toFixed(0)} KB` : `${mb.toFixed(1)} MB`;
  }

  function sanitizeFilename(name) {
    return String(name || "DeepScribe_Book")
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "DeepScribe_Book";
  }

  function dataUrlToUint8Array(dataUrl) {
    const base64 = dataUrl.split(",")[1] || "";
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function hammingDistanceHex(hexA, hexB) {
    if (!hexA || !hexB || hexA.length !== hexB.length) return 9999;
    let dist = 0;
    for (let i = 0; i < hexA.length; i++) {
      let x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
      while (x) {
        dist += x & 1;
        x >>= 1;
      }
    }
    return dist;
  }

  function setStatus(text) {
    el.statusLog.textContent = text;
  }

  function setExportProgress(show, pct = 0, text = "") {
    el.exportProgress.classList.toggle("hidden", !show);
    el.exportProgressFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    if (text) el.exportProgressText.textContent = text;
  }

  function triggerBrowserDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  // ---------------------------------------------------------------------------
  // Settings & Theme
  // ---------------------------------------------------------------------------

  async function loadSettings() {
    const stored = await chrome.storage.local.get("deepscribe_settings");
    state.settings = { ...DEFAULT_SETTINGS, ...(stored.deepscribe_settings || {}) };
    applyTheme(state.settings.theme);
    syncSettingsForm();
  }

  async function saveSettings() {
    state.settings = {
      ...state.settings,
      qualityPreset: el.optQualityPreset.value,
      trimMargins: el.optTrimMargins.checked,
      grayscale: el.optGrayscale.checked,
      turnDelaySec: Math.min(8, Math.max(1.2, parseFloat(el.optTurnDelay.value) || 2.2)),
      maxPagesPerVol: Math.min(500, Math.max(30, parseInt(el.optMaxPagesPerVol.value, 10) || 180)),
      deepseekApiKey: el.optDeepSeekKey.value.trim(),
      deepseekModel: el.optDeepSeekModel.value,
      useDeepSeekOnMd: el.optUseDeepSeekOnMd.checked,
      bridgeUrl: (el.optBridgeUrl.value.trim() || "http://127.0.0.1:18992").replace(/\/+$/, ""),
    };
    await chrome.storage.local.set({ deepscribe_settings: state.settings });
    el.settingsModal.classList.add("hidden");
    setStatus("设置已保存并生效。");
    checkBridgeHealth();
  }

  function syncSettingsForm() {
    el.optQualityPreset.value = state.settings.qualityPreset;
    el.optTrimMargins.checked = state.settings.trimMargins;
    el.optGrayscale.checked = state.settings.grayscale;
    el.optTurnDelay.value = state.settings.turnDelaySec;
    el.optMaxPagesPerVol.value = state.settings.maxPagesPerVol;
    el.optDeepSeekKey.value = state.settings.deepseekApiKey;
    el.optDeepSeekModel.value = state.settings.deepseekModel;
    el.optUseDeepSeekOnMd.checked = state.settings.useDeepSeekOnMd;
    el.optBridgeUrl.value = state.settings.bridgeUrl;
  }

  function applyTheme(theme) {
    const t = THEMES.includes(theme) ? theme : "sepia";
    document.documentElement.setAttribute("data-theme", t);
    state.settings.theme = t;
  }

  async function cycleTheme() {
    const idx = THEMES.indexOf(state.settings.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    applyTheme(next);
    await chrome.storage.local.set({ deepscribe_settings: state.settings });
  }

  // ---------------------------------------------------------------------------
  // Local macOS Apple Vision Bridge Check
  // ---------------------------------------------------------------------------

  async function checkBridgeHealth() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`${state.settings.bridgeUrl}/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        state.bridgeOnline = Boolean(data && data.ok);
        state.bridgeCapabilities = data || {};
      } else {
        state.bridgeOnline = false;
      }
    } catch {
      state.bridgeOnline = false;
    }

    el.bridgeBadge.textContent = state.bridgeOnline ? "Apple Vision 在线" : "本地 OCR 未连接";
    el.bridgeBadge.className = state.bridgeOnline ? "pill pill-ok" : "pill pill-muted";
    updateButtonsState();
  }

  // ---------------------------------------------------------------------------
  // Dedao Tab Discovery & Book Loading
  // ---------------------------------------------------------------------------

  async function refreshDedaoConnection() {
    const res = await chrome.runtime.sendMessage({ type: "BG_GET_DEDAO_TAB" });
    if (res && res.ok && res.meta) {
      state.tabId = res.tabId;
      state.windowId = res.windowId;
      state.meta = res.meta;
      el.connectionBanner.className = "banner banner-ok";
      el.connectionText.textContent = `已连接得到页面 · ${res.meta.canvasCount > 0 ? "检测到阅读画布" : "检测到图文页面"}`;
      el.progressBadge.textContent = res.meta.progressText || "已连接";
      el.progressBadge.classList.toggle("hidden", !res.meta.progressText);
      el.chapterLine.textContent = res.meta.chapter
        ? `当前章节：${res.meta.chapter}`
        : `当前页面：${res.meta.url}`;

      await selectBook(res.meta.bookId, res.meta.title, res.meta.url);
    } else {
      state.tabId = null;
      state.meta = null;
      el.connectionBanner.className = "banner banner-warn";
      el.connectionText.textContent = (res && res.error) || "请先在浏览器中打开得到网页版（dedao.cn）";
      el.progressBadge.classList.add("hidden");

      // Still load most recent saved book from IndexedDB so user can export offline
      const books = await DeepScribeDB.listBooks();
      if (books.length > 0 && !state.currentBookId) {
        await selectBook(books[0].bookId, books[0].title, books[0].url);
      }
    }
    updateButtonsState();
  }

  async function selectBook(bookId, fallbackTitle, fallbackUrl) {
    state.currentBookId = bookId;
    let book = await DeepScribeDB.getBook(bookId);
    if (!book) {
      book = await DeepScribeDB.upsertBook({
        bookId,
        title: fallbackTitle || "得到电子书",
        url: fallbackUrl || "",
      });
    }
    el.bookTitleInput.value = book.title || fallbackTitle || "得到电子书";
    state.pages = await DeepScribeDB.getBookPages(bookId);
    renderBookStats();
    renderPagesGrid();
    updateButtonsState();
  }

  function renderBookStats() {
    const totalBytes = state.pages.reduce((sum, p) => sum + (p.byteLength || 0), 0);
    const ocrCount = state.pages.filter((p) => p.text && p.text.trim().length > 0).length;
    el.statPages.textContent = String(state.pages.length);
    el.statSize.textContent = formatMB(totalBytes);
    el.statOcr.textContent = String(ocrCount);
    el.pagesCountLabel.textContent = `(${state.pages.length})`;
  }

  function renderPagesGrid() {
    el.pagesGrid.innerHTML = "";
    if (state.pages.length === 0) {
      el.pagesGrid.innerHTML =
        '<div class="empty-state">暂无采集页面。<br/>打开得到网页版电子书，点击上方按钮即可采集。</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const p of state.pages) {
      const card = document.createElement("div");
      card.className = "page-thumb";

      const img = document.createElement("img");
      img.src = p.dataUrl;
      img.alt = `第 ${p.pageNumber} 页`;
      img.loading = "lazy";
      card.appendChild(img);

      if (p.text && p.text.trim().length > 0) {
        const tag = document.createElement("span");
        tag.className = "ocr-tag";
        tag.textContent = "文";
        tag.title = "已提取文字";
        card.appendChild(tag);
      }

      const delBtn = document.createElement("button");
      delBtn.className = "page-del-btn";
      delBtn.textContent = "✕";
      delBtn.title = "删除此页";
      delBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        state.pages = await DeepScribeDB.deletePage(state.currentBookId, p.id);
        renderBookStats();
        renderPagesGrid();
        updateButtonsState();
      });
      card.appendChild(delBtn);

      const foot = document.createElement("div");
      foot.className = "page-thumb-foot";
      foot.innerHTML = `<span>P.${p.pageNumber}</span><span>${Math.round((p.byteLength || 0) / 1024)}K</span>`;
      card.appendChild(foot);

      card.addEventListener("click", () => openPreview(p));
      frag.appendChild(card);
    }
    el.pagesGrid.appendChild(frag);
  }

  function openPreview(page) {
    el.previewTitle.textContent = `第 ${page.pageNumber} 页${page.chapter ? ` · ${page.chapter}` : ""}`;
    el.previewImage.src = page.dataUrl;
    if (page.text && page.text.trim()) {
      el.previewText.textContent = page.text;
      el.previewText.classList.remove("hidden");
    } else {
      el.previewText.classList.add("hidden");
    }
    el.previewModal.classList.remove("hidden");
  }

  async function renderBookshelf() {
    const books = await DeepScribeDB.listBooks();
    el.bookshelfPanel.innerHTML = "";
    if (books.length === 0) {
      el.bookshelfPanel.innerHTML = '<div class="help-text">本地书架为空。</div>';
      return;
    }
    for (const b of books) {
      const item = document.createElement("div");
      item.className = `shelf-item${b.bookId === state.currentBookId ? " active" : ""}`;
      item.innerHTML = `
        <div class="shelf-meta">
          <div class="shelf-title">${b.title}</div>
          <div class="shelf-sub">${b.pageCount || 0} 页 · ${formatMB(b.totalBytes || 0)}</div>
        </div>
        <button class="link-btn danger-link" data-del="${b.bookId}">删除</button>
      `;
      item.addEventListener("click", async (ev) => {
        if (ev.target.dataset && ev.target.dataset.del) {
          ev.stopPropagation();
          await DeepScribeDB.deleteBook(b.bookId);
          if (state.currentBookId === b.bookId) {
            state.currentBookId = null;
            state.pages = [];
            renderBookStats();
            renderPagesGrid();
          }
          renderBookshelf();
          updateButtonsState();
          return;
        }
        await selectBook(b.bookId, b.title, b.url);
        renderBookshelf();
      });
      el.bookshelfPanel.appendChild(item);
    }
  }

  function updateButtonsState() {
    const hasTab = Boolean(state.tabId);
    const hasPages = state.pages.length > 0;

    el.btnAutoCapture.disabled = !hasTab && !state.isAutoRunning;
    el.btnCaptureOne.disabled = !hasTab || state.isAutoRunning;
    el.btnExportPdf.disabled = !hasPages || state.isAutoRunning;
    el.btnExportMarkdown.disabled = !hasPages || state.isAutoRunning;
    el.btnExportSearchablePdf.disabled = !hasPages || !state.bridgeOnline || state.isAutoRunning;
    el.btnRunOcr.disabled = !hasPages || !state.bridgeOnline || state.isAutoRunning;
    el.btnClearBook.disabled = !hasPages || state.isAutoRunning;

    if (state.isAutoRunning) {
      el.btnAutoCapture.textContent = "■ 暂停自动采集";
      el.btnAutoCapture.classList.add("is-running");
    } else {
      el.btnAutoCapture.textContent = hasPages ? "▶ 断点续采" : "▶ 开始自动翻页采集";
      el.btnAutoCapture.classList.remove("is-running");
    }
  }

  // ---------------------------------------------------------------------------
  // Viewport Crop Fallback Helper (for DOM or tainted canvas pages)
  // ---------------------------------------------------------------------------

  function trimCanvasMarginsSidepanel(srcCanvas, pad = 26) {
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    if (w < 120 || h < 120) return srcCanvas;
    const scale = Math.min(1, 300 / w);
    const sw = Math.max(1, Math.round(w * scale));
    const sh = Math.max(1, Math.round(h * scale));
    const probe = document.createElement("canvas");
    probe.width = sw;
    probe.height = sh;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    pctx.drawImage(srcCanvas, 0, 0, sw, sh);
    const px = pctx.getImageData(0, 0, sw, sh).data;
    const bgR = px[0], bgG = px[1], bgB = px[2];
    const th = 16;
    const isInk = (x, y) => {
      const i = (y * sw + x) * 4;
      return Math.abs(px[i] - bgR) > th || Math.abs(px[i + 1] - bgG) > th || Math.abs(px[i + 2] - bgB) > th;
    };
    let top = 0, bottom = sh - 1, left = 0, right = sw - 1;
    tLoop: for (; top < sh; top++) for (let x = 0; x < sw; x++) if (isInk(x, top)) break tLoop;
    if (top >= sh) return srcCanvas;
    bLoop: for (; bottom > top; bottom--) for (let x = 0; x < sw; x++) if (isInk(x, bottom)) break bLoop;
    lLoop: for (; left < sw; left++) for (let y = top; y <= bottom; y++) if (isInk(left, y)) break lLoop;
    rLoop: for (; right > left; right--) for (let y = top; y <= bottom; y++) if (isInk(right, y)) break rLoop;

    const cx = Math.max(0, Math.floor(left / scale) - pad);
    const cy = Math.max(0, Math.floor(top / scale) - pad);
    const cw = Math.min(w, Math.ceil((right + 1) / scale) + pad) - cx;
    const ch = Math.min(h, Math.ceil((bottom + 1) / scale) + pad) - cy;
    if (cw < w * 0.35 || ch < h * 0.2 || (cw > w * 0.96 && ch > h * 0.96)) return srcCanvas;

    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    out.getContext("2d").drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
    return out;
  }

  async function cropViewportScreenshot(fullDataUrl, rect, dpr, options, viewportSize = null) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scaleX = viewportSize && viewportSize.width > 0 ? img.width / viewportSize.width : dpr;
        const scaleY = viewportSize && viewportSize.height > 0 ? img.height / viewportSize.height : dpr;

        const sx = Math.max(0, Math.round(rect.x * scaleX));
        const sy = Math.max(0, Math.round(rect.y * scaleY));
        const sw = Math.min(img.width - sx, Math.round(rect.width * scaleX));
        const sh = Math.min(img.height - sy, Math.round(rect.height * scaleY));

        const rawCanvas = document.createElement("canvas");
        rawCanvas.width = Math.max(1, sw);
        rawCanvas.height = Math.max(1, sh);
        const rawCtx = rawCanvas.getContext("2d", { willReadFrequently: true });
        rawCtx.fillStyle = "#ffffff";
        rawCtx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
        rawCtx.drawImage(img, sx, sy, sw, sh, 0, 0, rawCanvas.width, rawCanvas.height);

        let working = options.trimMargins !== false ? trimCanvasMarginsSidepanel(rawCanvas, 36) : rawCanvas;

        const maxWidth = options.maxWidth || 1280;
        if (working.width > maxWidth) {
          const ratio = maxWidth / working.width;
          const resized = document.createElement("canvas");
          resized.width = maxWidth;
          resized.height = Math.max(1, Math.round(working.height * ratio));
          const rctx = resized.getContext("2d", { willReadFrequently: true });
          rctx.imageSmoothingEnabled = true;
          rctx.imageSmoothingQuality = "high";
          rctx.fillStyle = "#ffffff";
          rctx.fillRect(0, 0, resized.width, resized.height);
          rctx.drawImage(working, 0, 0, resized.width, resized.height);
          working = resized;
        }

        const outW = working.width;
        const outH = working.height;
        const ctx = working.getContext("2d", { willReadFrequently: true });

        if (options.grayscale) {
          const idata = ctx.getImageData(0, 0, outW, outH);
          const d = idata.data;
          for (let i = 0; i < d.length; i += 4) {
            const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
            d[i] = d[i + 1] = d[i + 2] = y;
          }
          ctx.putImageData(idata, 0, 0);
        }

        // Compute perceptual hash AND interiorInkRatio (center 80%x80% only, ignoring edge < > arrows & top bar!)
        const hashCanvas = document.createElement("canvas");
        hashCanvas.width = 32;
        hashCanvas.height = 32;
        const hctx = hashCanvas.getContext("2d", { willReadFrequently: true });
        hctx.drawImage(working, 0, 0, 32, 32);
        const hdata = hctx.getImageData(0, 0, 32, 32).data;
        // Sample background color from center-top margin (x=16, y=1) to avoid corner artifacts
        const bgIdx = (1 * 32 + 16) * 4;
        const bgR = hdata[bgIdx], bgG = hdata[bgIdx + 1], bgB = hdata[bgIdx + 2];
        let sum = 0;
        let interiorInk = 0;
        let interiorTotal = 0;
        const lum = new Uint8Array(1024);
        for (let y = 0; y < 32; y++) {
          for (let x = 0; x < 32; x++) {
            const p = y * 32 + x;
            const i = p * 4;
            const luma = (hdata[i] * 77 + hdata[i + 1] * 150 + hdata[i + 2] * 29) >> 8;
            lum[p] = luma;
            sum += luma;
            // Strictly sample center 80% (x: 4..27, y: 4..27) so left/right arrows & top toast never fool blank detection
            if (x >= 4 && x <= 27 && y >= 4 && y <= 27) {
              interiorTotal++;
              if (
                Math.abs(hdata[i] - bgR) > 14 ||
                Math.abs(hdata[i + 1] - bgG) > 14 ||
                Math.abs(hdata[i + 2] - bgB) > 14
              ) {
                interiorInk++;
              }
            }
          }
        }
        const inkRatio = interiorTotal > 0 ? interiorInk / interiorTotal : 0;
        const avg = sum / 1024;
        let hash = "";
        for (let i = 0; i < 1024; i += 4) {
          hash += (
            (lum[i] < avg ? 8 : 0) |
            (lum[i + 1] < avg ? 4 : 0) |
            (lum[i + 2] < avg ? 2 : 0) |
            (lum[i + 3] < avg ? 1 : 0)
          ).toString(16);
        }

        const dataUrl = working.toDataURL("image/jpeg", options.quality || 0.76);
        const base64Len = dataUrl.length - dataUrl.indexOf(",") - 1;
        resolve({
          dataUrl,
          width: outW,
          height: outH,
          byteLength: Math.floor((base64Len * 3) / 4),
          hash,
          inkRatio,
        });
      };
      img.onerror = () => reject(new Error("截屏裁剪失败"));
      img.src = fullDataUrl;
    });
  }

  /**
   * Must be called directly inside a user click handler so Chrome's user-gesture
   * token is still valid when requesting optional <all_urls> for WYSIWYG capture
   * of DOM-rendered Dedao books (preserving all external formula & chart images).
   */
  async function ensureWysiwygPermissionIfNeeded() {
    if (state.meta && state.meta.canvasCount > 0) {
      return true; // Pure canvas books don't need captureVisibleTab
    }
    try {
      const already = await chrome.permissions.contains({ origins: ["<all_urls>"] });
      if (already) return true;
      const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
      return Boolean(granted);
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Core Capture Pipeline (DOM Settle + 2-Frame Visual Stability Gate)
  // ---------------------------------------------------------------------------

  async function probeCurrentFrame(captureOpts) {
    const res = await chrome.runtime.sendMessage({
      type: "BG_SEND_TO_TAB",
      tabId: state.tabId,
      payload: { type: "CAPTURE_PAGE", options: captureOpts },
    });

    if (res && res.meta) {
      state.meta = res.meta;
      if (res.meta.progressText) {
        el.progressBadge.textContent = res.meta.progressText;
        el.progressBadge.classList.remove("hidden");
      }
      if (res.meta.chapter) {
        el.chapterLine.textContent = `当前章节：${res.meta.chapter}`;
      }
      if (!state.currentBookId) {
        await selectBook(res.meta.bookId, res.meta.title, res.meta.url);
      }
    }

    let imgResult = null;
    let extractedDomText = (res && res.text) || "";

    // Path 1: Content script direct canvas capture (pixel-perfect for canvas books)
    if (res && res.ok && res.mode === "canvas" && res.dataUrl) {
      imgResult = {
        dataUrl: res.dataUrl,
        width: res.width,
        height: res.height,
        byteLength: res.byteLength,
        hash: res.hash,
        inkRatio: 1,
      };
    }

    // Path 2: MAIN-world all-frames canvas / full-page bitmap image extraction
    if (!imgResult) {
      const mainRes = await chrome.runtime.sendMessage({
        type: "BG_EXTRACT_MAIN_WORLD",
        tabId: state.tabId,
        options: captureOpts,
      });
      if (mainRes && mainRes.ok && mainRes.dataUrl) {
        imgResult = {
          dataUrl: mainRes.dataUrl,
          width: mainRes.width,
          height: mainRes.height,
          byteLength: mainRes.byteLength,
          hash: mainRes.hash,
          inkRatio: 1,
        };
        if (!extractedDomText && mainRes.text) {
          extractedDomText = mainRes.text;
        }
      }
    }

    // Path 3: Pixel-perfect WYSIWYG captureVisibleTab (preserves 100% of Dedao CSS + CDN formula/illustration images!)
    if (!imgResult) {
      const cap = await chrome.runtime.sendMessage({
        type: "BG_CAPTURE_VISIBLE_TAB",
        windowId: state.windowId,
        quality: captureOpts.quality,
      });

      if (!cap || !cap.ok) {
        const errMsg = (cap && cap.error) || "";
        if (errMsg.includes("activeTab") || errMsg.includes("<all_urls>")) {
          throw new Error(
            "需要授权一次「所见即所得截屏」权限（点击开始按钮后在弹窗点「允许」），才能原样保留书中的公式与插图。"
          );
        }
        throw new Error(errMsg || "页面采集失败，请刷新得到阅读页后重试");
      }

      const fallbackRect = (res && res.rect) || { x: 0, y: 0, width: 1200, height: 900 };
      const fallbackDpr = (res && res.dpr) || 1;
      const viewportSize =
        res && res.viewportWidth && res.viewportHeight
          ? { width: res.viewportWidth, height: res.viewportHeight }
          : null;
      imgResult = await cropViewportScreenshot(cap.dataUrl, fallbackRect, fallbackDpr, captureOpts, viewportSize);
    }

    return {
      imgResult,
      meta: res && res.meta ? res.meta : state.meta,
      extractedDomText,
    };
  }

  function isBlankFrame(imgResult) {
    if (!imgResult) return true;
    // Center 80%x80% has < 0.5% non-background ink -> blank page (even if edge < > arrows or top toast are visible)
    if (typeof imgResult.inkRatio === "number" && imgResult.inkRatio < 0.005) {
      return true;
    }
    return false;
  }

  /**
   * Wait until Dedao finishes loading AND the visual frame is completely stable:
   * 1) Wait for DOM loading indicators to vanish, DOM mutations to quiet (550ms), and images to finish loading
   * 2) Probe visual frames until:
   *    - Not a blank loading frame (center 80% interior ink >= 0.5%)
   *    - Differs from `previousHash` (when `requireNewPage` is true)
   *    - Two consecutive probes 450ms apart match each other (dist <= 6), proving rendering/animations are 100% done!
   * 3) NEVER returns a blank frame as settled, even after timeout.
   */
  async function waitForSettledFrame(captureOpts, { previousHash = "", requireNewPage = false, maxWaitMs = 14000 } = {}) {
    const deadline = Date.now() + maxWaitMs;
    let lastProbeHash = "";
    let lastProbe = null;

    // Stage 1: Wait for DOM loading/spinner/image settlement in content script
    setStatus("等待得到网页加载与排版落稳...");
    await chrome.runtime.sendMessage({
      type: "BG_SEND_TO_TAB",
      tabId: state.tabId,
      payload: {
        type: "WAIT_FOR_PAGE_READY",
        options: { quietMs: 550, timeoutMs: Math.min(8000, maxWaitMs) },
      },
    }).catch(() => {});

    // Stage 2: Visual 2-frame pixel stability check
    while (Date.now() < deadline) {
      if (state.stopRequested) {
        return { aborted: true };
      }

      const probe = await probeCurrentFrame(captureOpts);
      lastProbe = probe;
      const { imgResult, meta } = probe;

      // Immediately surface end-of-book / trial-end dialogs
      if (meta && meta.endNotice && meta.endNotice.hit) {
        return { settled: false, endNotice: meta.endNotice, probe };
      }

      // Guard 1: Hard blank-page detector (center 80% interior ink < 0.5%)
      if (isBlankFrame(imgResult)) {
        lastProbeHash = "";
        setStatus("检测到阅读区空白（正在加载中），继续等待，绝不保存空白页...");
        await sleep(600);
        continue;
      }

      // Guard 2: Still showing previous page (Dedao hasn't painted the turned page yet)
      if (requireNewPage && previousHash && hammingDistanceHex(previousHash, imgResult.hash) <= 18) {
        lastProbeHash = "";
        setStatus("等待得到网页刷新下一页...");
        await sleep(500);
        continue;
      }

      // Guard 3: Require 2 consecutive matching visual frames 450ms apart so animations/images are 100% settled
      if (lastProbeHash && hammingDistanceHex(lastProbeHash, imgResult.hash) <= 6) {
        return { settled: true, probe };
      }

      lastProbeHash = imgResult.hash;
      setStatus("确认画面渲染稳定...");
      await sleep(450);
    }

    // Timeout reached: NEVER return a blank page as valid!
    if (!lastProbe || isBlankFrame(lastProbe.imgResult)) {
      return { settled: false, blankTimeout: true, probe: lastProbe };
    }
    if (requireNewPage && previousHash && hammingDistanceHex(previousHash, lastProbe.imgResult.hash) <= 18) {
      return { settled: false, duplicate: true, probe: lastProbe };
    }
    return { settled: true, probe: lastProbe };
  }

  async function saveProbeToBook(probe) {
    const { imgResult, meta, extractedDomText } = probe;

    // Optional instant offline OCR if local macOS Apple Vision bridge is online
    let pageText = extractedDomText || "";
    let ocrSource = pageText ? "dom" : "";
    if (!pageText && state.bridgeOnline) {
      try {
        const ocrRes = await callLocalVisionOcr(imgResult.dataUrl);
        if (ocrRes) {
          pageText = ocrRes;
          ocrSource = "apple_vision";
        }
      } catch {
        // Non-fatal: page image is still captured cleanly
      }
    }

    const record = await DeepScribeDB.addPage({
      bookId: state.currentBookId,
      bookTitle: el.bookTitleInput.value.trim() || (meta && meta.title) || "得到电子书",
      url: meta ? meta.url : "",
      chapter: meta ? meta.chapter : "",
      progressText: meta ? meta.progressText : "",
      hash: imgResult.hash,
      dataUrl: imgResult.dataUrl,
      byteLength: imgResult.byteLength,
      width: imgResult.width,
      height: imgResult.height,
      text: pageText,
      ocrSource,
    });

    state.pages.push(record);
    renderBookStats();
    renderPagesGrid();
    el.pagesGrid.scrollTop = el.pagesGrid.scrollHeight;
    return record;
  }

  async function captureOnce({ skipDuplicateCheck = false } = {}) {
    if (!state.tabId) {
      await refreshDedaoConnection();
      if (!state.tabId) throw new Error("未检测到得到网页标签页");
    }

    const preset = QUALITY_PRESETS[state.settings.qualityPreset] || QUALITY_PRESETS.compact;
    const captureOpts = {
      maxWidth: preset.maxWidth,
      quality: preset.quality,
      trimMargins: state.settings.trimMargins,
      grayscale: state.settings.grayscale,
    };

    const lastPage = state.pages[state.pages.length - 1];
    const prevHash = !skipDuplicateCheck && lastPage ? lastPage.hash : "";

    const res = await waitForSettledFrame(captureOpts, {
      previousHash: prevHash,
      requireNewPage: !skipDuplicateCheck && Boolean(prevHash),
      maxWaitMs: skipDuplicateCheck ? 6000 : 14000,
    });

    if (res.aborted) return { aborted: true };
    if (res.endNotice && res.endNotice.hit) {
      return { duplicate: false, endNotice: res.endNotice };
    }
    if (res.blankTimeout) {
      return { blankTimeout: true };
    }
    if (res.duplicate || !res.probe) {
      return { duplicate: true, endNotice: res.probe && res.probe.meta && res.probe.meta.endNotice };
    }

    const record = await saveProbeToBook(res.probe);
    return { duplicate: false, record, endNotice: res.probe.meta && res.probe.meta.endNotice };
  }

  async function toggleAutoCapture() {
    if (state.isAutoRunning) {
      state.stopRequested = true;
      setStatus("正在暂停自动采集...");
      return;
    }

    // Request WYSIWYG capture permission synchronously inside user gesture if needed
    const permOk = await ensureWysiwygPermissionIfNeeded();
    if (!permOk) {
      setStatus("未授予原样截屏权限：请再次点击并在浏览器弹窗中选择「允许」，以完整保留书中公式与插图。");
      return;
    }

    state.isAutoRunning = true;
    state.stopRequested = false;
    updateButtonsState();

    let consecutiveDupes = 0;
    const baseDelayMs = Math.round(state.settings.turnDelaySec * 1000);

    try {
      setStatus("自动采集已启动：每页等待加载落稳后再捕捉与翻页...");

      while (!state.stopRequested) {
        const res = await captureOnce({ skipDuplicateCheck: false });
        if (res.aborted) break;

        if (res.endNotice && res.endNotice.hit) {
          setStatus(`检测到「${res.endNotice.reason}」，已自动停止采集。`);
          break;
        }

        if (res.blankTimeout) {
          setStatus(
            `等待 14 秒后页面仍为空白（未保存空白页）。请检查左侧得到网页是否需要刷新、切换章节或触发了频率限制，恢复后点「断点续采」。`
          );
          break;
        }

        if (res.duplicate) {
          consecutiveDupes++;
          if (consecutiveDupes >= 4) {
            setStatus(`连续 4 次翻页/切章画面均未变化，判断已到达末尾，共采集 ${state.pages.length} 页。`);
            break;
          }
          const retryHints = [
            "等待超时画面未翻页，尝试点击「下一章」/右侧翻页区...",
            "仍在当前页，尝试向下滚动...",
            "最后重试一次翻页并等待章节加载...",
          ];
          setStatus(retryHints[consecutiveDupes - 1] || "正在重试翻页...");
        } else {
          consecutiveDupes = 0;
          setStatus(`已稳态采集第 ${res.record.pageNumber} 页（累计 ${formatMB(state.pages.reduce((s, p) => s + p.byteLength, 0))}），准备翻页...`);
        }

        if (state.stopRequested) break;

        // Strictly ONLY turn page AFTER current page is settled & saved
        await chrome.runtime.sendMessage({
          type: "BG_TURN_PAGE_ALL_FRAMES",
          tabId: state.tabId,
          direction: "next",
          level: consecutiveDupes,
        });

        // Respectful pacing pause before probing next page's DOM/visual settlement
        const jitter = Math.floor(Math.random() * 500);
        const totalWait = Math.max(900, baseDelayMs - 600) + jitter;
        const step = 200;
        for (let elapsed = 0; elapsed < totalWait; elapsed += step) {
          if (state.stopRequested) break;
          await sleep(step);
        }
      }

      if (state.stopRequested) {
        setStatus(`已暂停，当前共保存 ${state.pages.length} 页，下次可随时点击「断点续采」。`);
      }
    } catch (err) {
      setStatus(`采集已中断：${err.message || err}`);
    } finally {
      state.isAutoRunning = false;
      state.stopRequested = false;
      updateButtonsState();
    }
  }

  // ---------------------------------------------------------------------------
  // Local Apple Vision Bridge & DeepSeek API
  // ---------------------------------------------------------------------------

  async function callLocalVisionOcr(dataUrl) {
    const res = await fetch(`${state.settings.bridgeUrl}/ocr`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "OCR failed");
    return (data.text || "").trim();
  }

  async function runBatchLocalOcr() {
    if (!state.bridgeOnline || state.pages.length === 0) return;
    const pending = state.pages.filter((p) => !p.text || !p.text.trim());
    if (pending.length === 0) {
      setStatus("所有已采书页均已有文字层，无需重复 OCR。");
      return;
    }

    setExportProgress(true, 0, `正在使用 Apple Vision 离线识别 0 / ${pending.length} 页...`);
    let done = 0;
    try {
      for (const page of pending) {
        const text = await callLocalVisionOcr(page.dataUrl);
        await DeepScribeDB.updatePageText(page.id, text, "apple_vision");
        page.text = text;
        page.ocrSource = "apple_vision";
        done++;
        setExportProgress(
          true,
          (done / pending.length) * 100,
          `正在使用 Apple Vision 离线识别 ${done} / ${pending.length} 页...`
        );
      }
      renderBookStats();
      renderPagesGrid();
      setStatus(`已完成 ${done} 页离线中文 OCR！现在可导出 Markdown 或双层可搜索 PDF。`);
    } catch (err) {
      setStatus(`批量 OCR 中断：${err.message}`);
    } finally {
      setTimeout(() => setExportProgress(false), 1200);
    }
  }

  async function summarizeWithDeepSeek(bookTitle, fullMarkdownText) {
    const apiKey = state.settings.deepseekApiKey;
    if (!apiKey) return "";

    // Keep prompt concise and within context budget (first ~32k chars representative outline)
    const excerpt = fullMarkdownText.slice(0, 32000);
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: state.settings.deepseekModel || "deepseek-chat",
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "你是一位专业阅读助手。请根据用户从个人正版电子书提取的正文片段，生成一份结构清晰的《NotebookLM 学习导读大纲》（含全书核心论点、章节脉络、关键概念与适合做成漫画/图解的核心场景），输出简洁中文 Markdown。",
          },
          {
            role: "user",
            content: `书名：《${bookTitle}》\n\n以下是提取的书页文本片段：\n\n${excerpt}`,
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`DeepSeek API 错误 (${res.status}): ${errText.slice(0, 120)}`);
    }
    const json = await res.json();
    return (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || "";
  }

  // ---------------------------------------------------------------------------
  // Exporters: Compact PDF, Dual-Layer Searchable PDF, Markdown
  // ---------------------------------------------------------------------------

  async function exportCompactPdf() {
    if (state.pages.length === 0) return;
    const title = sanitizeFilename(el.bookTitleInput.value.trim() || "得到电子书");
    setExportProgress(true, 10, "正在解码页面图像...");

    try {
      const pagePayloads = state.pages.map((p) => ({
        jpegBytes: dataUrlToUint8Array(p.dataUrl),
        width: p.width,
        height: p.height,
      }));

      const volumes = DeepScribePDF.splitIntoVolumes(
        pagePayloads,
        state.settings.maxPagesPerVol || 180,
        85 * 1024 * 1024
      );

      for (const vol of volumes) {
        const pct = Math.round((vol.partIndex / vol.totalParts) * 90);
        setExportProgress(
          true,
          pct,
          `正在生成第 ${vol.partIndex}/${vol.totalParts} 卷 PDF（${vol.pages.length} 页）...`
        );
        await sleep(30);

        const pdfBytes = DeepScribePDF.buildPdfBytes(vol.pages, {
          title: vol.totalParts > 1 ? `${title} (Part ${vol.partIndex}/${vol.totalParts})` : title,
          author: "DeepScribe",
          subject: "Personal Study Export for NotebookLM",
        });

        const filename =
          vol.totalParts > 1
            ? `${title}_Part${vol.partIndex}of${vol.totalParts}.pdf`
            : `${title}.pdf`;
        triggerBrowserDownload(new Blob([pdfBytes], { type: "application/pdf" }), filename);
      }

      setExportProgress(true, 100, "PDF 导出完成！");
      setStatus(
        volumes.length > 1
          ? `已自动分卷导出 ${volumes.length} 个紧凑 PDF 文件，可直接上传至 NotebookLM！`
          : `已导出紧凑 PDF（${state.pages.length} 页），可直接上传至 NotebookLM！`
      );
    } catch (err) {
      setStatus(`PDF 导出失败：${err.message}`);
    } finally {
      setTimeout(() => setExportProgress(false), 1500);
    }
  }

  async function exportSearchablePdf() {
    if (!state.bridgeOnline || state.pages.length === 0) return;
    const title = sanitizeFilename(el.bookTitleInput.value.trim() || "得到电子书");
    setExportProgress(true, 15, "正在发送至 macOS 本地 Quartz/Vision 生成双层可搜索 PDF...");

    try {
      const res = await fetch(`${state.settings.bridgeUrl}/build-searchable-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          pages: state.pages.map((p) => ({
            pageNumber: p.pageNumber,
            image: p.dataUrl,
            text: p.text || "",
          })),
        }),
      });
      if (!res.ok) {
        const errTxt = await res.text();
        throw new Error(`本地桥接错误 (${res.status}): ${errTxt.slice(0, 140)}`);
      }
      setExportProgress(true, 85, "正在保存双层可搜索 PDF...");
      const blob = await res.blob();
      triggerBrowserDownload(blob, `${title}_searchable.pdf`);
      setExportProgress(true, 100, "双层可搜索 PDF 导出完成！");
      setStatus(`已导出双层可搜索 PDF（含原图与 Apple Vision 文字层），可直接拖入 NotebookLM！`);
    } catch (err) {
      setStatus(`双层 PDF 导出失败：${err.message}`);
    } finally {
      setTimeout(() => setExportProgress(false), 1500);
    }
  }

  async function exportMarkdown() {
    if (state.pages.length === 0) return;
    const title = el.bookTitleInput.value.trim() || "得到电子书";
    const safeName = sanitizeFilename(title);
    setExportProgress(true, 20, "正在整理 Markdown 笔记...");

    try {
      const lines = [
        `# ${title}`,
        "",
        `> 由 **DeepScribe** 本地采集导出，仅供个人在 NotebookLM 中辅助学习。`,
        `> 共 ${state.pages.length} 页 · 导出时间：${new Date().toLocaleString()}`,
        "",
      ];

      let lastChapter = "";
      let extractedChars = 0;

      for (const p of state.pages) {
        if (p.chapter && p.chapter !== lastChapter) {
          lines.push(`## ${p.chapter}`, "");
          lastChapter = p.chapter;
        }
        lines.push(`### 第 ${p.pageNumber} 页${p.progressText ? `（${p.progressText}）` : ""}`);
        if (p.text && p.text.trim()) {
          extractedChars += p.text.trim().length;
          lines.push("", p.text.trim(), "");
        } else {
          lines.push("", `*[本页为图像渲染页，未提取文字；含原图排版请对照同名 PDF 第 ${p.pageNumber} 页，或在 macOS 本地版运行「批量本地 OCR」]*`, "");
        }
      }

      let finalMd = lines.join("\n");

      // Optional DeepSeek NotebookLM Study Guide header
      if (state.settings.useDeepSeekOnMd && state.settings.deepseekApiKey && extractedChars > 100) {
        setExportProgress(true, 55, `正在调用 ${state.settings.deepseekModel} 生成 NotebookLM 导读大纲...`);
        const guide = await summarizeWithDeepSeek(title, finalMd);
        if (guide) {
          finalMd = `# ${title} — NotebookLM 学习导读\n\n${guide}\n\n---\n\n${finalMd}`;
        }
      }

      setExportProgress(true, 100, "Markdown 导出完成！");
      triggerBrowserDownload(new Blob([finalMd], { type: "text/markdown;charset=utf-8" }), `${safeName}.md`);
      setStatus(
        extractedChars > 0
          ? `已导出学习 Markdown（含 ${extractedChars} 字正文），建议与紧凑 PDF 一同上传至 NotebookLM。`
          : "已导出 Markdown 索引（建议先连接 macOS Apple Vision 批量 OCR 以提取完整文字）。"
      );
    } catch (err) {
      setStatus(`Markdown 导出失败：${err.message}`);
    } finally {
      setTimeout(() => setExportProgress(false), 1500);
    }
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------

  el.btnRefresh.addEventListener("click", () => {
    refreshDedaoConnection();
    checkBridgeHealth();
  });
  el.btnTheme.addEventListener("click", cycleTheme);
  el.btnSettings.addEventListener("click", () => {
    syncSettingsForm();
    el.settingsModal.classList.remove("hidden");
  });
  el.btnCloseSettings.addEventListener("click", () => el.settingsModal.classList.add("hidden"));
  el.settingsBackdrop.addEventListener("click", () => el.settingsModal.classList.add("hidden"));
  el.btnSaveSettings.addEventListener("click", saveSettings);

  el.btnClosePreview.addEventListener("click", () => el.previewModal.classList.add("hidden"));
  el.previewBackdrop.addEventListener("click", () => el.previewModal.classList.add("hidden"));

  el.bookTitleInput.addEventListener("change", async () => {
    if (!state.currentBookId) return;
    await DeepScribeDB.upsertBook({
      bookId: state.currentBookId,
      title: el.bookTitleInput.value.trim() || "得到电子书",
    });
  });

  el.btnCaptureOne.addEventListener("click", async () => {
    try {
      const permOk = await ensureWysiwygPermissionIfNeeded();
      if (!permOk) {
        setStatus("未授予原样截屏权限：请再次点击并在弹窗中选择「允许」，以保留书中公式与插图。");
        return;
      }
      setStatus("正在采集当前页...");
      const res = await captureOnce({ skipDuplicateCheck: true });
      if (res.record) {
        setStatus(`已采集第 ${res.record.pageNumber} 页（${Math.round(res.record.byteLength / 1024)} KB）。`);
      }
      updateButtonsState();
    } catch (err) {
      setStatus(`单页采集失败：${err.message}`);
    }
  });

  el.btnAutoCapture.addEventListener("click", toggleAutoCapture);
  el.btnExportPdf.addEventListener("click", exportCompactPdf);
  el.btnExportSearchablePdf.addEventListener("click", exportSearchablePdf);
  el.btnExportMarkdown.addEventListener("click", exportMarkdown);
  el.btnRunOcr.addEventListener("click", runBatchLocalOcr);

  el.btnToggleBooks.addEventListener("click", () => {
    const willOpen = el.bookshelfPanel.classList.contains("hidden");
    el.bookshelfPanel.classList.toggle("hidden", !willOpen);
    if (willOpen) renderBookshelf();
  });

  el.btnClearBook.addEventListener("click", async () => {
    if (!state.currentBookId) return;
    await DeepScribeDB.deleteBook(state.currentBookId);
    state.pages = [];
    renderBookStats();
    renderPagesGrid();
    updateButtonsState();
    setStatus("已清空当前书籍的本地采集缓存。");
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "COMMAND_TRIGGERED") return;
    if (msg.command === "capture-current-page" && !state.isAutoRunning) {
      el.btnCaptureOne.click();
    } else if (msg.command === "toggle-auto-capture") {
      el.btnAutoCapture.click();
    }
  });

  // Boot
  (async function init() {
    await loadSettings();
    await Promise.all([refreshDedaoConnection(), checkBridgeHealth()]);
  })();
})();
