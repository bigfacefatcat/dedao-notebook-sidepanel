/**
 * DeepScribe Background Service Worker (Manifest V3 · v1.0.1)
 *
 * Scoped strictly to dedao.cn and its subdomains.
 * Primary capture runs directly in MAIN world across all frames (piercing
 * Shadow DOM and iframes for <canvas>, full-page <img>, and DOM/SVG readers),
 * eliminating Chrome MV3 `captureVisibleTab` `<all_urls>` / `activeTab` errors.
 */

const DEDAO_HOST_RE = /^https?:\/\/([a-z0-9-]+\.)*dedao\.cn(\/|$)/i;

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "capture-current-page" || command === "toggle-auto-capture") {
    chrome.runtime.sendMessage({ type: "COMMAND_TRIGGERED", command }).catch(() => {});
  }
});

async function getActiveDedaoTab() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab && activeTab.url && DEDAO_HOST_RE.test(activeTab.url)) {
    return activeTab;
  }
  const allTabs = await chrome.tabs.query({ currentWindow: true });
  const dedaoTab = allTabs.find((t) => t.url && DEDAO_HOST_RE.test(t.url));
  return dedaoTab || null;
}

async function ensureContentScript(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: "GET_READER_META" });
    if (res && res.ok) return res;
  } catch {
    // Content script not yet injected
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  return chrome.tabs.sendMessage(tabId, { type: "GET_READER_META" });
}

/**
 * Executed directly inside dedao.cn MAIN world (across all frames) via
 * chrome.scripting.executeScript.
 *
 * Captures:
 * 1) Visible reading <canvas> elements (single or dual-column, including Shadow DOM)
 * 2) Visible large book-page <img> elements (blob:/data:/same-origin)
 * 3) DOM-rendered reading surface rasterized cleanly via SVG foreignObject -> Canvas
 */
async function extractDedaoPageInMainWorld(options) {
  try {
    const opts = options || {};
    const trimMargins = opts.trimMargins !== false;
    const maxWidth = Number(opts.maxWidth) || 1100;
    const quality = Math.min(0.95, Math.max(0.45, Number(opts.quality) || 0.72));
    const grayscale = Boolean(opts.grayscale);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw < 180 || vh < 180) {
      return { ok: false, reason: "tiny_frame" };
    }

    function queryAllDeep(selector, root = document) {
      const results = [];
      const stack = [root];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node || !node.querySelectorAll) continue;
        node.querySelectorAll(selector).forEach((el) => results.push(el));
        node.querySelectorAll("*").forEach((el) => {
          if (el.shadowRoot) stack.push(el.shadowRoot);
        });
      }
      return results;
    }

    function isVisibleInViewport(el) {
      if (!el) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) {
        return false;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 180 || r.height < 180) return false;
      return r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
    }

    function computeHash(canvas) {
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
      let hex = "";
      for (let i = 0; i < lum.length; i += 4) {
        const n =
          (lum[i] < avg ? 8 : 0) |
          (lum[i + 1] < avg ? 4 : 0) |
          (lum[i + 2] < avg ? 2 : 0) |
          (lum[i + 3] < avg ? 1 : 0);
        hex += n.toString(16);
      }
      return hex;
    }

    function trimCanvasMargins(srcCanvas, pad = 26) {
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
      const th = 18;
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

    function finalizeCanvas(srcCanvas) {
      let working = trimMargins ? trimCanvasMargins(srcCanvas) : srcCanvas;
      if (working.width > maxWidth) {
        const ratio = maxWidth / working.width;
        const resized = document.createElement("canvas");
        resized.width = maxWidth;
        resized.height = Math.max(1, Math.round(working.height * ratio));
        const rctx = resized.getContext("2d");
        rctx.imageSmoothingEnabled = true;
        rctx.imageSmoothingQuality = "high";
        rctx.fillStyle = "#ffffff";
        rctx.fillRect(0, 0, resized.width, resized.height);
        rctx.drawImage(working, 0, 0, resized.width, resized.height);
        working = resized;
      }
      if (grayscale) {
        const g = document.createElement("canvas");
        g.width = working.width;
        g.height = working.height;
        const gctx = g.getContext("2d", { willReadFrequently: true });
        gctx.drawImage(working, 0, 0);
        const idata = gctx.getImageData(0, 0, g.width, g.height);
        const d = idata.data;
        for (let i = 0; i < d.length; i += 4) {
          const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
          d[i] = d[i + 1] = d[i + 2] = y;
        }
        gctx.putImageData(idata, 0, 0);
        working = g;
      }
      const hash = computeHash(working);
      const dataUrl = working.toDataURL("image/jpeg", quality);
      const b64Len = dataUrl.length - dataUrl.indexOf(",") - 1;
      return {
        dataUrl,
        width: working.width,
        height: working.height,
        byteLength: Math.floor((b64Len * 3) / 4),
        hash,
      };
    }

    // -------------------------------------------------------------------------
    // Strategy 1: Visible <canvas> elements (including Shadow DOM / iframes)
    // -------------------------------------------------------------------------
    const canvases = queryAllDeep("canvas")
      .filter((c) => isVisibleInViewport(c) && c.width >= 180 && c.height >= 180)
      .map((c) => ({ el: c, rect: c.getBoundingClientRect() }));

    if (canvases.length > 0) {
      const maxArea = Math.max(...canvases.map((x) => x.rect.width * x.rect.height));
      const primary = canvases
        .filter((x) => x.rect.width * x.rect.height >= maxArea * 0.35)
        .sort((a, b) => (Math.abs(a.rect.left - b.rect.left) > 40 ? a.rect.left - b.rect.left : a.rect.top - b.rect.top));

      try {
        const gap = primary.length > 1 ? 16 : 0;
        const totalW = primary.reduce((s, x) => s + x.el.width, 0) + gap * (primary.length - 1);
        const maxH = Math.max(...primary.map((x) => x.el.height));
        const comp = document.createElement("canvas");
        comp.width = totalW;
        comp.height = maxH;
        const ctx = comp.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, totalW, maxH);
        let cx = 0;
        for (const item of primary) {
          ctx.drawImage(item.el, cx, 0);
          cx += item.el.width + gap;
        }
        const fin = finalizeCanvas(comp);
        return { ok: true, mode: "main_canvas", score: maxArea, ...fin };
      } catch (err) {
        // Canvas tainted; continue to next strategies
      }
    }

    // -------------------------------------------------------------------------
    // Strategy 2: Large book-page <img> elements (blob:/data:/same-origin)
    // -------------------------------------------------------------------------
    const imgs = queryAllDeep("img")
      .filter((im) => im.complete && im.naturalWidth >= 240 && im.naturalHeight >= 240 && isVisibleInViewport(im))
      .map((im) => ({ el: im, rect: im.getBoundingClientRect() }))
      .filter((x) => x.rect.width * x.rect.height >= vw * vh * 0.22);

    if (imgs.length > 0) {
      imgs.sort((a, b) => (Math.abs(a.rect.left - b.rect.left) > 40 ? a.rect.left - b.rect.left : a.rect.top - b.rect.top));
      try {
        const gap = imgs.length > 1 ? 16 : 0;
        const totalW = imgs.reduce((s, x) => s + x.el.naturalWidth, 0) + gap * (imgs.length - 1);
        const maxH = Math.max(...imgs.map((x) => x.el.naturalHeight));
        const comp = document.createElement("canvas");
        comp.width = totalW;
        comp.height = maxH;
        const ctx = comp.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, totalW, maxH);
        let cx = 0;
        for (const item of imgs) {
          ctx.drawImage(item.el, cx, 0);
          cx += item.el.naturalWidth + gap;
        }
        const fin = finalizeCanvas(comp);
        return { ok: true, mode: "main_img", score: totalW * maxH, ...fin };
      } catch (err) {
        // Cross-origin image tainted; continue
      }
    }

    // -------------------------------------------------------------------------
    // Strategy 3: DOM / SVG Reader Rasterization (zero captureVisibleTab!)
    // -------------------------------------------------------------------------
    const containerSelectors = [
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
    let targetEl = null;
    for (const sel of containerSelectors) {
      const candidate = document.querySelector(sel);
      if (candidate && isVisibleInViewport(candidate) && (candidate.innerText || "").trim().length >= 20) {
        targetEl = candidate;
        break;
      }
    }
    if (!targetEl && document.body && (document.body.innerText || "").trim().length >= 30) {
      targetEl = document.body;
    }

    if (targetEl) {
      const rect = targetEl.getBoundingClientRect();
      const capW = Math.min(vw, Math.max(320, Math.round(rect.width)));
      const capH = Math.min(vh, Math.max(320, Math.round(rect.height)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      const clone = targetEl.cloneNode(true);
      clone.querySelectorAll("script, iframe, button, nav, [class*='toolbar'], [class*='sidebar']").forEach((n) => n.remove());

      const bgColor = window.getComputedStyle(targetEl).backgroundColor;
      const safeBg = bgColor && bgColor !== "rgba(0, 0, 0, 0)" && bgColor !== "transparent" ? bgColor : "#ffffff";
      const textColor = window.getComputedStyle(targetEl).color || "#1a1a1a";
      const fontFamily = window.getComputedStyle(targetEl).fontFamily || "sans-serif";
      const fontSize = window.getComputedStyle(targetEl).fontSize || "16px";
      const lineHeight = window.getComputedStyle(targetEl).lineHeight || "1.7";

      const wrapper = document.createElement("div");
      wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
      wrapper.style.cssText = `
        width: ${capW}px;
        min-height: ${capH}px;
        background: ${safeBg};
        color: ${textColor};
        font-family: ${fontFamily};
        font-size: ${fontSize};
        line-height: ${lineHeight};
        padding: 24px 28px;
        box-sizing: border-box;
        overflow: hidden;
      `;
      wrapper.appendChild(clone);

      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svgMarkup =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${capW}" height="${capH}">` +
        `<foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
      const svgDataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgMarkup);

      const domRendered = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const c = document.createElement("canvas");
            c.width = Math.round(capW * dpr);
            c.height = Math.round(capH * dpr);
            const ctx = c.getContext("2d");
            ctx.fillStyle = safeBg;
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.scale(dpr, dpr);
            ctx.drawImage(img, 0, 0, capW, capH);
            resolve({ ok: true, canvas: c });
          } catch {
            resolve({ ok: false });
          }
        };
        img.onerror = () => resolve({ ok: false });
        img.src = svgDataUrl;
      });

      if (domRendered.ok) {
        const fin = finalizeCanvas(domRendered.canvas);
        const text = (targetEl.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
        return { ok: true, mode: "main_dom_svg", score: capW * capH * 0.5, text, ...fin };
      }
    }

    return { ok: false, reason: "no_surface" };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

/**
 * Dispatch page turn in MAIN world across all frames so iframe-hosted readers
 * also receive ArrowRight / button click reliably.
 */
function turnPageInMainWorld(direction) {
  const isPrev = direction === "prev";
  const key = isPrev ? "ArrowLeft" : "ArrowRight";
  const keyCode = isPrev ? 37 : 39;

  const isVis = (el) => {
    if (!el) return false;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 8 && r.height > 8;
  };

  const selectors = isPrev
    ? ["button[aria-label*='上一页']", "[title*='上一页']", ".reader-prev-btn", ".prev-page", "[class*='prevPage']", "[class*='page-prev']"]
    : ["button[aria-label*='下一页']", "[title*='下一页']", ".reader-next-btn", ".next-page", "[class*='nextPage']", "[class*='page-next']"];

  for (const sel of selectors) {
    const btn = document.querySelector(sel);
    if (btn && isVis(btn) && !btn.disabled) {
      btn.click();
      return { ok: true, method: "button", selector: sel };
    }
  }

  const targetLabels = isPrev ? ["上一页", "上一章"] : ["下一页", "下一章"];
  for (const b of document.querySelectorAll("button, [role='button'], a")) {
    const label = (b.textContent || "").replace(/\s+/g, " ").trim();
    if (targetLabels.includes(label) && isVis(b)) {
      b.click();
      return { ok: true, method: "label", label };
    }
  }

  const downEv = new KeyboardEvent("keydown", { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true });
  const upEv = new KeyboardEvent("keyup", { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true });
  (document.activeElement || document.body || document).dispatchEvent(downEv);
  document.dispatchEvent(downEv);
  window.dispatchEvent(downEv);
  (document.activeElement || document.body || document).dispatchEvent(upEv);
  return { ok: true, method: "keyboard", key };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "BG_GET_DEDAO_TAB") {
    (async () => {
      try {
        const tab = await getActiveDedaoTab();
        if (!tab) {
          sendResponse({ ok: false, error: "未检测到已打开的得到网页（dedao.cn）" });
          return;
        }
        const metaRes = await ensureContentScript(tab.id);
        sendResponse({
          ok: true,
          tabId: tab.id,
          windowId: tab.windowId,
          url: tab.url,
          meta: metaRes ? metaRes.meta : null,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_EXTRACT_MAIN_WORLD") {
    (async () => {
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: msg.tabId, allFrames: true },
          world: "MAIN",
          func: extractDedaoPageInMainWorld,
          args: [msg.options || {}],
        });
        const hits = (results || [])
          .map((r) => r && r.result)
          .filter((r) => r && r.ok && r.dataUrl)
          .sort((a, b) => (b.score || 0) - (a.score || 0));

        if (hits.length > 0) {
          sendResponse(hits[0]);
        } else {
          sendResponse({ ok: false, reason: "no_main_world_hit" });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_TURN_PAGE_ALL_FRAMES") {
    (async () => {
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: msg.tabId, allFrames: true },
          world: "MAIN",
          func: turnPageInMainWorld,
          args: [msg.direction || "next"],
        });
        sendResponse({ ok: true, frames: (results || []).length });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_CAPTURE_VISIBLE_TAB") {
    (async () => {
      try {
        const windowId = msg.windowId || chrome.windows.WINDOW_ID_CURRENT;
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
          format: "jpeg",
          quality: Math.min(95, Math.max(50, Math.round((msg.quality || 0.8) * 100))),
        });
        sendResponse({ ok: true, dataUrl });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_SEND_TO_TAB") {
    (async () => {
      try {
        const tabId = msg.tabId;
        await ensureContentScript(tabId);
        const res = await chrome.tabs.sendMessage(tabId, msg.payload);
        sendResponse(res || { ok: false, error: "无响应" });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  return false;
});
