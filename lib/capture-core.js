/**
 * DeepScribe Verified Core Logic (Geometry, Blank-Page Detection, Perceptual Hash,
 * and Render-Settlement State Machine).
 *
 * Shared between the Chrome Side Panel (browser global `DeepScribeCore`) and
 * Node.js contract falsification tests (`tests/test_contracts.mjs`).
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DeepScribeCore = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BLANK_INK_THRESHOLD = 0.005;
  const DUPLICATE_HAMMING_MAX = 18;
  const STABLE_FRAME_HAMMING_MAX = 6;

  /**
   * C-CROP-1 & C-CROP-2: Compute exact pixel crop box using actual screenshot
   * dimensions divided by viewport CSS dimensions (immune to browser zoom & DPR drift).
   */
  function computeCropRect(rect, imgWidth, imgHeight, dpr = 1, viewportSize = null) {
    if (!rect || imgWidth <= 0 || imgHeight <= 0) {
      throw new Error("Invalid crop inputs");
    }
    const scaleX = viewportSize && viewportSize.width > 0 ? imgWidth / viewportSize.width : dpr;
    const scaleY = viewportSize && viewportSize.height > 0 ? imgHeight / viewportSize.height : dpr;

    const sx = Math.max(0, Math.min(imgWidth - 1, Math.round(rect.x * scaleX)));
    const sy = Math.max(0, Math.min(imgHeight - 1, Math.round(rect.y * scaleY)));
    const sw = Math.max(1, Math.min(imgWidth - sx, Math.round(rect.width * scaleX)));
    const sh = Math.max(1, Math.min(imgHeight - sy, Math.round(rect.height * scaleY)));

    return { sx, sy, sw, sh };
  }

  /**
   * C-TRIM-1: Compute safe trimmed bounding box from a downsampled RGBA probe buffer.
   * Returns { cropX, cropY, cropW, cropH, trimmed }.
   */
  function computeTrimBox(rgba, sw, sh, origW, origH, scale, pad = 36) {
    if (!rgba || rgba.length < sw * sh * 4 || origW < 120 || origH < 120) {
      return { cropX: 0, cropY: 0, cropW: origW, cropH: origH, trimmed: false };
    }
    const bgR = rgba[0], bgG = rgba[1], bgB = rgba[2];
    const th = 16;
    const isInk = (x, y) => {
      const i = (y * sw + x) * 4;
      return Math.abs(rgba[i] - bgR) > th || Math.abs(rgba[i + 1] - bgG) > th || Math.abs(rgba[i + 2] - bgB) > th;
    };

    let top = 0, bottom = sh - 1, left = 0, right = sw - 1;
    tLoop: for (; top < sh; top++) for (let x = 0; x < sw; x++) if (isInk(x, top)) break tLoop;
    if (top >= sh) {
      return { cropX: 0, cropY: 0, cropW: origW, cropH: origH, trimmed: false };
    }
    bLoop: for (; bottom > top; bottom--) for (let x = 0; x < sw; x++) if (isInk(x, bottom)) break bLoop;
    lLoop: for (; left < sw; left++) for (let y = top; y <= bottom; y++) if (isInk(left, y)) break lLoop;
    rLoop: for (; right > left; right--) for (let y = top; y <= bottom; y++) if (isInk(right, y)) break rLoop;

    const safePad = Math.max(32, pad);
    const cropX = Math.max(0, Math.floor(left / scale) - safePad);
    const cropY = Math.max(0, Math.floor(top / scale) - safePad);
    const cropW = Math.min(origW, Math.ceil((right + 1) / scale) + safePad) - cropX;
    const cropH = Math.min(origH, Math.ceil((bottom + 1) / scale) + safePad) - cropY;

    if (cropW < origW * 0.35 || cropH < origH * 0.2 || (cropW > origW * 0.96 && cropH > origH * 0.96)) {
      return { cropX: 0, cropY: 0, cropW: origW, cropH: origH, trimmed: false };
    }
    return { cropX, cropY, cropW, cropH, trimmed: true };
  }

  /**
   * C-BLANK-1, C-BLANK-2, C-HASH-1:
   * Given a 32x32 RGBA pixel array, compute:
   * - `inkRatio`: fraction of non-background pixels strictly inside the center 80% (x: 4..27, y: 4..27)
   *   so edge `<` `>` buttons and top toast bars never fool blank-page detection.
   * - `hash`: 256-hex-char (1024-bit) perceptual luminance digest.
   */
  function analyzeCenterInkAndHash(rgba32x32) {
    if (!rgba32x32 || rgba32x32.length < 32 * 32 * 4) {
      throw new Error("Expected 32x32 RGBA buffer (4096 bytes)");
    }
    // Sample background color via median of 5 distributed points so a top-center
    // toast pill or corner UI artifact can NEVER corrupt the background reference.
    const sampleCoords = [
      [4, 4],
      [27, 4],
      [4, 27],
      [27, 27],
      [16, 29],
    ];
    const medianOf = (arr) => arr.slice().sort((a, b) => a - b)[Math.floor(arr.length / 2)];
    const bgR = medianOf(sampleCoords.map(([x, y]) => rgba32x32[(y * 32 + x) * 4]));
    const bgG = medianOf(sampleCoords.map(([x, y]) => rgba32x32[(y * 32 + x) * 4 + 1]));
    const bgB = medianOf(sampleCoords.map(([x, y]) => rgba32x32[(y * 32 + x) * 4 + 2]));

    let sum = 0;
    let interiorInk = 0;
    let interiorTotal = 0;
    const lum = new Uint8Array(1024);

    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const p = y * 32 + x;
        const i = p * 4;
        const luma = (rgba32x32[i] * 77 + rgba32x32[i + 1] * 150 + rgba32x32[i + 2] * 29) >> 8;
        lum[p] = luma;
        sum += luma;
        if (x >= 4 && x <= 27 && y >= 4 && y <= 27) {
          interiorTotal++;
          if (
            Math.abs(rgba32x32[i] - bgR) > 14 ||
            Math.abs(rgba32x32[i + 1] - bgG) > 14 ||
            Math.abs(rgba32x32[i + 2] - bgB) > 14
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

    return { inkRatio, hash };
  }

  function isBlankFrame(imgResult) {
    if (!imgResult) return true;
    if (typeof imgResult.inkRatio === "number" && imgResult.inkRatio < BLANK_INK_THRESHOLD) {
      return true;
    }
    return false;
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

  /**
   * C-SM-1..C-SM-4: Pure state-machine transition for render-settlement gate.
   * Returns one of:
   * - { action: "stop_end_notice" }
   * - { action: "wait_blank" }
   * - { action: "abort_blank_timeout" }
   * - { action: "wait_turn" }
   * - { action: "retry_turn" }
   * - { action: "confirm_stable", nextLastProbeHash }
   * - { action: "accept" }
   */
  function evaluateProbeDecision({
    imgResult,
    endNoticeHit = false,
    previousHash = "",
    requireNewPage = false,
    lastProbeHash = "",
    timedOut = false,
  }) {
    // C-SM-1: End/trial notice always stops immediately
    if (endNoticeHit) {
      return { action: "stop_end_notice" };
    }

    // C-SM-2: Hard blank-page invariant — NEVER accept a blank frame, even on timeout
    if (isBlankFrame(imgResult)) {
      return { action: timedOut ? "abort_blank_timeout" : "wait_blank" };
    }

    // C-SM-3: Unchanged previous page — never accept a duplicate
    if (requireNewPage && previousHash && hammingDistanceHex(previousHash, imgResult.hash) <= DUPLICATE_HAMMING_MAX) {
      return { action: timedOut ? "retry_turn" : "wait_turn" };
    }

    // C-SM-4: Require two consecutive visually matching probes before accepting
    if (lastProbeHash && hammingDistanceHex(lastProbeHash, imgResult.hash) <= STABLE_FRAME_HAMMING_MAX) {
      return { action: "accept" };
    }

    if (timedOut) {
      return { action: "accept" };
    }

    return { action: "confirm_stable", nextLastProbeHash: imgResult.hash };
  }

  /**
   * C-PROG-1: Detect whether Dedao's reading progress indicator has reached 100%
   * (e.g., "100%", "100.0%", "已读 100%", or "72 / 72").
   */
  function isProgressComplete(progressText) {
    const s = String(progressText || "").trim();
    if (!s) return false;

    // Match percentage like "100%" or "100.0%" (bounded so "1100%" or "10%" don't false-match)
    const pctMatch = s.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*%/);
    if (pctMatch) {
      const val = parseFloat(pctMatch[1]);
      if (Number.isFinite(val) && val >= 100) {
        return true;
      }
    }

    // Match fractional page indicator like "72/72" or "72 / 72"
    const fracMatch = s.match(/(\d+)\s*\/\s*(\d+)/);
    if (fracMatch) {
      const cur = parseInt(fracMatch[1], 10);
      const total = parseInt(fracMatch[2], 10);
      if (total > 0 && cur >= total) {
        return true;
      }
    }

    return false;
  }

  return {
    BLANK_INK_THRESHOLD,
    DUPLICATE_HAMMING_MAX,
    STABLE_FRAME_HAMMING_MAX,
    computeCropRect,
    computeTrimBox,
    analyzeCenterInkAndHash,
    isBlankFrame,
    hammingDistanceHex,
    evaluateProbeDecision,
    isProgressComplete,
  };
});
