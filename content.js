/**
 * DeepScribe Content Script — Dedao (dedao.cn) Reader Bridge
 *
 * Runs strictly on https://dedao.cn/* and https://*.dedao.cn/*.
 * Operates purely on the visible rendered reading surface of books the user
 * has opened in their own logged-in session (zero backend API scraping).
 */

(function () {
  "use strict";

  if (window.__DEEP_SCRIBE_LOADED__) {
    return;
  }
  window.__DEEP_SCRIBE_LOADED__ = true;

  // ---------------------------------------------------------------------------
  // Metadata & Reader Detection
  // ---------------------------------------------------------------------------

  function cleanText(str) {
    return String(str || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function deriveBookId() {
    try {
      const url = new URL(window.location.href);
      const idParam =
        url.searchParams.get("id") ||
        url.searchParams.get("bookId") ||
        url.searchParams.get("enid") ||
        url.searchParams.get("alias_id");
      if (idParam) {
        return `dedao:${idParam}`;
      }
      const pathClean = url.pathname.replace(/\/+$/, "") || "/home";
      return `dedao:${pathClean}`;
    } catch {
      return `dedao:${window.location.pathname}`;
    }
  }

  function extractBookTitle() {
    const selectors = [
      ".reader-header-title",
      ".ebook-header-title",
      ".book-title",
      ".header-title",
      ".reader-top-bar .title",
      "[class*='bookTitle']",
      "[class*='book-name']",
      "[class*='reader-title']",
      "header h1",
      "h1",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const txt = el ? cleanText(el.textContent) : "";
      if (txt && txt.length >= 1 && txt.length <= 120 && !/^得到/.test(txt)) {
        return txt;
      }
    }
    const docTitle = cleanText(document.title)
      .replace(/[-_—|]\s*得到.*$/i, "")
      .replace(/^得到\s*[-_—|]\s*/i, "")
      .trim();
    return docTitle || "得到电子书";
  }

  function extractChapterTitle() {
    const selectors = [
      ".reader-chapter-title",
      ".chapter-title",
      ".chapter-name",
      "[class*='chapterTitle']",
      "[class*='chapter-title']",
      ".reader-header .chapter",
      ".catalog-item.active",
      ".toc-item.active",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const txt = el ? cleanText(el.textContent) : "";
      if (txt && txt.length >= 1 && txt.length <= 120) {
        return txt;
      }
    }
    return "";
  }

  function extractProgressText() {
    const selectors = [
      ".reader-progress",
      ".page-progress",
      ".page-num",
      "[class*='progress']",
      "[class*='pageNum']",
      "[class*='page-count']",
    ];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        const txt = cleanText(el.textContent);
        if (txt && /(\d+\s*\/\s*\d+|\d+(\.\d+)?%)/.test(txt) && txt.length <= 32) {
          return txt;
        }
      }
    }
    return "";
  }

  function detectEndOrGateNotice() {
    const bodyText = (document.body && document.body.innerText) || "";
    const endPatterns = [
      /已读完全书/,
      /全书完/,
      /已经是最后一页/,
      /试读结束/,
      /购买后阅读全文/,
      /开通电子书会员/,
    ];
    for (const re of endPatterns) {
      if (re.test(bodyText)) {
        // Only trigger if visible in an overlay/dialog or dedicated end container
        const dialogs = document.querySelectorAll(
          "[role='dialog'], .modal, .dialog, [class*='dialog'], [class*='modal'], [class*='finish'], [class*='end-page'], [class*='paywall'], [class*='trial']"
        );
        for (const d of dialogs) {
          const rect = d.getBoundingClientRect();
          if (rect.width > 120 && rect.height > 60 && re.test(d.innerText || "")) {
            return { hit: true, reason: re.source };
          }
        }
      }
    }
    return { hit: false, reason: "" };
  }

  function getReaderMeta() {
    const canvases = findReadingCanvases();
    const container = findReadingContainer();
    return {
      isDedao: /(^|\.)dedao\.cn$/i.test(window.location.hostname),
      url: window.location.href,
      bookId: deriveBookId(),
      title: extractBookTitle(),
      chapter: extractChapterTitle(),
      progressText: extractProgressText(),
      canvasCount: canvases.length,
      hasReadingSurface: canvases.length > 0 || Boolean(container),
      endNotice: detectEndOrGateNotice(),
    };
  }

  // ---------------------------------------------------------------------------
  // Canvas & Reading Container Discovery
  // ---------------------------------------------------------------------------

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return false;
    // Must intersect viewport
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh;
  }

  function findReadingCanvases() {
    const all = Array.from(document.querySelectorAll("canvas"));
    const candidates = all
      .filter((c) => {
        if (!isElementVisible(c)) return false;
        const rect = c.getBoundingClientRect();
        return rect.width >= 260 && rect.height >= 260 && c.width >= 200 && c.height >= 200;
      })
      .map((c) => ({ canvas: c, rect: c.getBoundingClientRect() }));

    if (candidates.length === 0) return [];

    // Filter out tiny auxiliary canvases relative to the largest reading canvas
    const maxArea = Math.max(...candidates.map((x) => x.rect.width * x.rect.height));
    const primary = candidates.filter((x) => x.rect.width * x.rect.height >= maxArea * 0.35);

    // Sort left-to-right (for double-column spreads), then top-to-bottom
    primary.sort((a, b) => {
      if (Math.abs(a.rect.left - b.rect.left) > 40) {
        return a.rect.left - b.rect.left;
      }
      return a.rect.top - b.rect.top;
    });
    return primary;
  }

  function findReadingContainer() {
    const selectors = [
      ".reader-content",
      ".ebook-reader-content",
      ".renderTargetContainer",
      ".reader-page",
      ".ebook-page",
      "[class*='readerContent']",
      "[class*='reader-body']",
      "[class*='ebook-content']",
      ".article-content",
      ".course-article-content",
      "article",
      "main",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (isElementVisible(el)) {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 280 && rect.height >= 280) {
          return el;
        }
      }
    }
    return null;
  }

  function extractVisibleDomText() {
    const container = findReadingContainer();
    if (!container) return "";
    // Avoid grabbing pure canvas wrappers with only UI buttons
    const clone = container.cloneNode(true);
    clone.querySelectorAll("button, nav, header, footer, script, style, svg, .toolbar, [class*='toolbar']").forEach((n) => n.remove());
    const text = (clone.innerText || clone.textContent || "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text.length >= 20 ? text : "";
  }

  // ---------------------------------------------------------------------------
  // Image Processing: Margin Trim, Resize, Grayscale, Fingerprint Hash
  // ---------------------------------------------------------------------------

  function computePerceptualHash(canvas) {
    const size = 32;
    const tmp = document.createElement("canvas");
    tmp.width = size;
    tmp.height = size;
    const ctx = tmp.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    let sum = 0;
    const lum = new Uint8Array(size * size);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const y = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      lum[p] = y;
      sum += y;
    }
    const avg = sum / lum.length;

    // 256-char hex digest (1024 bits -> 256 hex chars)
    let hex = "";
    for (let i = 0; i < lum.length; i += 4) {
      const nibble =
        ((lum[i] < avg ? 8 : 0) |
          (lum[i + 1] < avg ? 4 : 0) |
          (lum[i + 2] < avg ? 2 : 0) |
          (lum[i + 3] < avg ? 1 : 0));
      hex += nibble.toString(16);
    }
    return hex;
  }

  function trimUniformMargins(srcCanvas, paddingPx = 24) {
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    if (w < 100 || h < 100) return srcCanvas;

    // Sample down to max 300px wide for fast margin detection
    const scale = Math.min(1, 300 / w);
    const sw = Math.max(1, Math.round(w * scale));
    const sh = Math.max(1, Math.round(h * scale));
    const probe = document.createElement("canvas");
    probe.width = sw;
    probe.height = sh;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    pctx.drawImage(srcCanvas, 0, 0, sw, sh);
    const pixels = pctx.getImageData(0, 0, sw, sh).data;

    // Background reference from top-left corner pixel
    const bgR = pixels[0];
    const bgG = pixels[1];
    const bgB = pixels[2];
    const threshold = 18;

    function isContentPixel(x, y) {
      const idx = (y * sw + x) * 4;
      return (
        Math.abs(pixels[idx] - bgR) > threshold ||
        Math.abs(pixels[idx + 1] - bgG) > threshold ||
        Math.abs(pixels[idx + 2] - bgB) > threshold
      );
    }

    let top = 0;
    let bottom = sh - 1;
    let left = 0;
    let right = sw - 1;

    outerTop: for (; top < sh; top++) {
      for (let x = 0; x < sw; x++) {
        if (isContentPixel(x, top)) break outerTop;
      }
    }
    if (top >= sh) return srcCanvas; // Blank page

    outerBottom: for (; bottom > top; bottom--) {
      for (let x = 0; x < sw; x++) {
        if (isContentPixel(x, bottom)) break outerBottom;
      }
    }
    outerLeft: for (; left < sw; left++) {
      for (let y = top; y <= bottom; y++) {
        if (isContentPixel(left, y)) break outerLeft;
      }
    }
    outerRight: for (; right > left; right--) {
      for (let y = top; y <= bottom; y++) {
        if (isContentPixel(right, y)) break outerRight;
      }
    }

    const cropX = Math.max(0, Math.floor(left / scale) - paddingPx);
    const cropY = Math.max(0, Math.floor(top / scale) - paddingPx);
    const cropRight = Math.min(w, Math.ceil((right + 1) / scale) + paddingPx);
    const cropBottom = Math.min(h, Math.ceil((bottom + 1) / scale) + paddingPx);
    const cropW = cropRight - cropX;
    const cropH = cropBottom - cropY;

    // Only crop if we meaningfully removed whitespace (>5%) and result is reasonable
    if (cropW < w * 0.35 || cropH < h * 0.2 || (cropW > w * 0.96 && cropH > h * 0.96)) {
      return srcCanvas;
    }

    const out = document.createElement("canvas");
    out.width = cropW;
    out.height = cropH;
    out.getContext("2d").drawImage(srcCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    return out;
  }

  function finalizeCanvasToJpeg(srcCanvas, options) {
    const trimMargins = options.trimMargins !== false;
    const maxWidth = Number(options.maxWidth) || 1280;
    const quality = Math.min(0.95, Math.max(0.45, Number(options.quality) || 0.76));
    const grayscale = Boolean(options.grayscale);

    let working = trimMargins ? trimUniformMargins(srcCanvas, 28) : srcCanvas;

    // Resize if wider than maxWidth to keep PDF compact without losing text legibility
    if (working.width > maxWidth) {
      const ratio = maxWidth / working.width;
      const resized = document.createElement("canvas");
      resized.width = maxWidth;
      resized.height = Math.round(working.height * ratio);
      const rctx = resized.getContext("2d");
      rctx.imageSmoothingEnabled = true;
      rctx.imageSmoothingQuality = "high";
      rctx.fillStyle = "#ffffff";
      rctx.fillRect(0, 0, resized.width, resized.height);
      rctx.drawImage(working, 0, 0, resized.width, resized.height);
      working = resized;
    }

    if (grayscale) {
      const gCanvas = document.createElement("canvas");
      gCanvas.width = working.width;
      gCanvas.height = working.height;
      const gctx = gCanvas.getContext("2d", { willReadFrequently: true });
      gctx.drawImage(working, 0, 0);
      const imgData = gctx.getImageData(0, 0, gCanvas.width, gCanvas.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        d[i] = d[i + 1] = d[i + 2] = y;
      }
      gctx.putImageData(imgData, 0, 0);
      working = gCanvas;
    }

    const hash = computePerceptualHash(working);
    const dataUrl = working.toDataURL("image/jpeg", quality);
    const base64Len = dataUrl.length - dataUrl.indexOf(",") - 1;
    const byteLength = Math.floor((base64Len * 3) / 4);

    return {
      dataUrl,
      width: working.width,
      height: working.height,
      byteLength,
      hash,
    };
  }

  function waitForVisibleImages(timeoutMs = 2200) {
    const imgs = Array.from(document.querySelectorAll("img")).filter((im) => {
      const r = im.getBoundingClientRect();
      return r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight;
    });
    const pending = imgs.filter((im) => !im.complete || im.naturalWidth === 0);
    if (pending.length === 0) return Promise.resolve();

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      const timer = setTimeout(finish, timeoutMs);
      let left = pending.length;
      const onOne = () => {
        left--;
        if (left <= 0) {
          clearTimeout(timer);
          finish();
        }
      };
      for (const im of pending) {
        im.addEventListener("load", onOne, { once: true });
        im.addEventListener("error", onOne, { once: true });
      }
    });
  }

  function hasVisibleLoadingIndicator() {
    const selectors = [
      "[aria-busy='true']",
      "[class*='loading']",
      "[class*='Loading']",
      "[class*='spinner']",
      "[class*='Spinner']",
      "[class*='skeleton']",
      "[class*='Skeleton']",
      ".el-loading-mask",
      ".ant-spin-spinning",
    ];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) < 0.05) {
          continue;
        }
        const r = el.getBoundingClientRect();
        if (r.width >= 16 && r.height >= 16 && r.bottom > 0 && r.top < window.innerHeight) {
          // Avoid false positives on static wrapper divs that just happen to contain "loading" in class name
          // unless they are small spinners, overlays, or explicitly show loading text
          const txt = cleanText(el.textContent);
          const isOverlayOrSpinner =
            r.width <= 160 ||
            r.height <= 160 ||
            st.position === "fixed" ||
            st.position === "absolute" ||
            /加载中|正在加载|Loading/i.test(txt);
          if (isOverlayOrSpinner) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Wait until Dedao web reader finishes loading & mutating the DOM:
   * 1) No visible loading/spinner/skeleton overlay
   * 2) DOM mutations quiet for `quietMs` (default 500ms)
   * 3) Web fonts ready & all visible <img> elements loaded
   */
  async function waitForPageSettled({ quietMs = 500, timeoutMs = 10000 } = {}) {
    const start = Date.now();
    let lastMutationAt = Date.now();

    const target = findReadingContainer() || document.body;
    let observer = null;
    if (target && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        lastMutationAt = Date.now();
      });
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["src", "style", "class", "transform"],
      });
    }

    try {
      while (Date.now() - start < timeoutMs) {
        const loading = hasVisibleLoadingIndicator();
        const imgs = Array.from(document.querySelectorAll("img")).filter((im) => {
          const r = im.getBoundingClientRect();
          return r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight;
        });
        const imgsPending = imgs.some((im) => !im.complete || im.naturalWidth === 0);
        const quietElapsed = Date.now() - lastMutationAt;

        if (!loading && !imgsPending && quietElapsed >= quietMs) {
          if (document.fonts && document.fonts.ready) {
            await Promise.race([
              document.fonts.ready,
              new Promise((r) => setTimeout(r, 400)),
            ]);
          }
          return { settled: true, waitedMs: Date.now() - start };
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      return { settled: false, waitedMs: Date.now() - start };
    } finally {
      if (observer) observer.disconnect();
    }
  }

  function computeCleanReadingRect(targetEl) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Measure fixed top header height so we never capture Dedao's top nav bar
    let topSafe = 0;
    let bottomSafe = vh;
    const headerCandidates = document.querySelectorAll(
      "header, [class*='reader-header'], [class*='top-bar'], [class*='topbar'], [class*='nav-bar']"
    );
    for (const h of headerCandidates) {
      const st = window.getComputedStyle(h);
      const r = h.getBoundingClientRect();
      if (
        (st.position === "fixed" || st.position === "sticky") &&
        r.height > 20 &&
        r.height < 140 &&
        r.top <= 10 &&
        r.bottom > topSafe
      ) {
        topSafe = Math.round(r.bottom);
      }
    }

    const footerCandidates = document.querySelectorAll(
      "footer, [class*='reader-footer'], [class*='bottom-bar'], [class*='footer-bar']"
    );
    for (const f of footerCandidates) {
      const st = window.getComputedStyle(f);
      const r = f.getBoundingClientRect();
      if (
        (st.position === "fixed" || st.position === "sticky") &&
        r.height > 20 &&
        r.height < 140 &&
        r.bottom >= vh - 10 &&
        r.top < bottomSafe
      ) {
        bottomSafe = Math.round(r.top);
      }
    }

    if (targetEl) {
      const r = targetEl.getBoundingClientRect();
      const left = Math.max(0, Math.round(r.left));
      const top = Math.max(topSafe, Math.round(r.top));
      const right = Math.min(vw, Math.round(r.right));
      const bottom = Math.min(bottomSafe, Math.round(r.bottom));
      const width = right - left;
      const height = bottom - top;
      if (width >= 260 && height >= 240) {
        return { x: left, y: top, width, height };
      }
    }

    return {
      x: Math.round(vw * 0.06),
      y: Math.max(topSafe, Math.round(vh * 0.06)),
      width: Math.round(vw * 0.88),
      height: Math.max(240, bottomSafe - Math.max(topSafe, Math.round(vh * 0.06)) - 12),
    };
  }

  function captureCurrentPage(options = {}) {
    const meta = getReaderMeta();
    const domText = extractVisibleDomText();
    const canvases = findReadingCanvases();

    if (canvases.length > 0) {
      try {
        // Stitch single or dual-column canvases side-by-side in natural reading order
        const gap = canvases.length > 1 ? 16 : 0;
        const totalW = canvases.reduce((sum, item) => sum + item.canvas.width, 0) + gap * (canvases.length - 1);
        const maxH = Math.max(...canvases.map((item) => item.canvas.height));

        const composite = document.createElement("canvas");
        composite.width = totalW;
        composite.height = maxH;
        const ctx = composite.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, totalW, maxH);

        let cursorX = 0;
        for (const item of canvases) {
          ctx.drawImage(item.canvas, cursorX, 0);
          cursorX += item.canvas.width + gap;
        }

        const result = finalizeCanvasToJpeg(composite, options);
        return {
          ok: true,
          mode: "canvas",
          ...result,
          text: domText,
          meta,
        };
      } catch (err) {
        // Canvas may be cross-origin tainted; fall through cleanly to viewport crop mode
        console.warn("[DeepScribe] Direct canvas capture fell back to viewport crop:", err.message);
      }
    }

    // WYSIWYG viewport crop rect (exact GPU-rendered pixels including all CDN formula/illustration images)
    const targetEl = canvases.length > 0 ? canvases[0].canvas.parentElement : findReadingContainer();
    const rect = computeCleanReadingRect(targetEl);

    return {
      ok: true,
      mode: "viewport_crop",
      rect,
      dpr: window.devicePixelRatio || 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      text: domText,
      meta,
    };
  }

  // ---------------------------------------------------------------------------
  // Gentle Page Turn Control
  // ---------------------------------------------------------------------------

  function triggerPageTurn(direction = "next") {
    const isPrev = direction === "prev";
    const key = isPrev ? "ArrowLeft" : "ArrowRight";
    const keyCode = isPrev ? 37 : 39;

    // Strategy 1: Look for an explicit next/prev page button in Dedao web reader
    const btnSelectors = isPrev
      ? [
          "button[aria-label*='上一页']",
          "[title*='上一页']",
          ".reader-prev-btn",
          ".prev-page",
          "[class*='prevPage']",
          "[class*='page-prev']",
        ]
      : [
          "button[aria-label*='下一页']",
          "[title*='下一页']",
          ".reader-next-btn",
          ".next-page",
          "[class*='nextPage']",
          "[class*='page-next']",
        ];

    for (const sel of btnSelectors) {
      const btn = document.querySelector(sel);
      if (btn && isElementVisible(btn) && !btn.disabled) {
        btn.click();
        return { ok: true, method: "button", selector: sel };
      }
    }

    // Also check text-labeled buttons ("下一页" / "下一章")
    const targetLabels = isPrev ? ["上一页", "上一章"] : ["下一页", "下一章"];
    const buttons = document.querySelectorAll("button, [role='button'], a");
    for (const b of buttons) {
      const label = cleanText(b.textContent);
      if (targetLabels.includes(label) && isElementVisible(b)) {
        b.click();
        return { ok: true, method: "label", label };
      }
    }

    // Strategy 2: Standard keyboard navigation (ArrowRight / ArrowLeft)
    const target = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : document.body;

    const downEv = new KeyboardEvent("keydown", {
      key,
      code: key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    });
    const upEv = new KeyboardEvent("keyup", {
      key,
      code: key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(downEv);
    document.dispatchEvent(downEv);
    window.dispatchEvent(downEv);
    target.dispatchEvent(upEv);

    return { ok: true, method: "keyboard", key };
  }

  // ---------------------------------------------------------------------------
  // Message Listener
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;

    if (msg.type === "GET_READER_META") {
      sendResponse({ ok: true, meta: getReaderMeta() });
      return false;
    }

    if (msg.type === "WAIT_FOR_PAGE_READY") {
      (async () => {
        try {
          const res = await waitForPageSettled({
            quietMs: (msg.options && msg.options.quietMs) || 500,
            timeoutMs: (msg.options && msg.options.timeoutMs) || 10000,
          });
          sendResponse({ ok: true, ...res, meta: getReaderMeta() });
        } catch (err) {
          sendResponse({ ok: false, error: err.message || String(err) });
        }
      })();
      return true;
    }

    if (msg.type === "CAPTURE_PAGE") {
      (async () => {
        try {
          await waitForVisibleImages(2500);
          const result = captureCurrentPage(msg.options || {});
          sendResponse(result);
        } catch (err) {
          sendResponse({ ok: false, error: err.message || String(err) });
        }
      })();
      return true;
    }

    if (msg.type === "TURN_PAGE") {
      try {
        const res = triggerPageTurn(msg.direction || "next");
        sendResponse(res);
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
      return false;
    }

    return false;
  });
})();
