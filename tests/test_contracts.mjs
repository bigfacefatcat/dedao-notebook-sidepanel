import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../lib/capture-core.js");

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// Helper: build a 32x32 RGBA buffer filled with solid background color
function makeRgba32(bg = [245, 245, 245, 255]) {
  const buf = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = bg[0];
    buf[i + 1] = bg[1];
    buf[i + 2] = bg[2];
    buf[i + 3] = bg[3];
  }
  return buf;
}

function paintRect(buf, w, x0, y0, x1, y1, color = [30, 30, 30, 255]) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * w + x) * 4;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = color[3];
    }
  }
}

// =============================================================================
// 1. C-CROP-1 & C-CROP-2: Exact Zoom/Retina Scaling & Zero Side Clipping
// =============================================================================
{
  // Scenario: macOS Retina (dpr=2) + 90% browser zoom where imgWidth=2160, viewportWidth=1200
  const crop = Core.computeCropRect(
    { x: 0, y: 56, width: 1200, height: 744 },
    2160,
    1440,
    2,
    { width: 1200, height: 800 }
  );
  assert.equal(crop.sx, 0, "C-CROP-2: full-width rect must start at sx=0");
  assert.equal(crop.sw, 2160, "C-CROP-2: full-width rect must span entire screenshot width (zero side clipping)");
  assert.equal(crop.sy, Math.round(56 * (1440 / 800)), "C-CROP-1: y must scale by imgH/viewportH, not raw DPR");
  assert.ok(crop.sy + crop.sh <= 1440, "C-CROP-2: crop height must never overflow screenshot");

  // Boundary: negative or overflowing rect must clamp safely
  const clamped = Core.computeCropRect(
    { x: -20, y: -10, width: 9999, height: 9999 },
    1000,
    800,
    1,
    { width: 1000, height: 800 }
  );
  assert.equal(clamped.sx, 0);
  assert.equal(clamped.sy, 0);
  assert.equal(clamped.sw, 1000);
  assert.equal(clamped.sh, 800);
}

// =============================================================================
// 2. C-TRIM-1: Safe Margin Trim
// =============================================================================
{
  const blank = makeRgba32();
  const resBlank = Core.computeTrimBox(blank, 32, 32, 1200, 900, 32 / 1200, 36);
  assert.equal(resBlank.trimmed, false, "C-TRIM-1: blank buffer must not collapse or throw");
  assert.equal(resBlank.cropW, 1200);

  // Content in middle (x: 6..25, y: 4..27) should trim cleanly while preserving >=32px padding
  const content = makeRgba32();
  paintRect(content, 32, 6, 4, 25, 27);
  const resTrim = Core.computeTrimBox(content, 32, 32, 1200, 1200, 32 / 1200, 36);
  assert.equal(resTrim.trimmed, true);
  assert.ok(resTrim.cropW >= 1200 * 0.35, "C-TRIM-1: trimmed width must stay >= 35%");
  assert.ok(resTrim.cropX <= Math.floor(6 / (32 / 1200)) - 32, "C-TRIM-1: must preserve >= 32px left padding");
}

// =============================================================================
// 3. C-BLANK-1, C-BLANK-2, C-HASH-1: Edge-Artifact Immunity & Dedup
// =============================================================================
{
  // Falsification case from real bug (P.13-P.17):
  // Blank center, BUT has left `<` arrow, right `>` arrow, and top toast pill!
  const fakeBlank = makeRgba32([246, 246, 246, 255]);
  paintRect(fakeBlank, 32, 0, 14, 1, 17, [120, 120, 120, 255]); // left `<` arrow
  paintRect(fakeBlank, 32, 30, 14, 31, 17, [120, 120, 120, 255]); // right `>` arrow
  paintRect(fakeBlank, 32, 10, 0, 21, 2, [80, 80, 80, 255]); // top toast bar
  const analyzedBlank = Core.analyzeCenterInkAndHash(fakeBlank);
  assert.equal(analyzedBlank.inkRatio, 0, "C-BLANK-1: edge arrows & top toast must NOT count as interior ink");
  assert.equal(Core.isBlankFrame(analyzedBlank), true, "C-BLANK-1: blank page with edge UI must be rejected");

  // Real page with text lines in center
  const realPage = makeRgba32([250, 248, 244, 255]);
  paintRect(realPage, 32, 6, 8, 25, 10, [30, 30, 30, 255]);
  paintRect(realPage, 32, 6, 14, 25, 16, [30, 30, 30, 255]);
  const analyzedReal = Core.analyzeCenterInkAndHash(realPage);
  assert.ok(analyzedReal.inkRatio >= 0.05, "C-BLANK-2: real page must have substantial interior ink");
  assert.equal(Core.isBlankFrame(analyzedReal), false, "C-BLANK-2: real page must NOT be flagged blank");

  // Hash distance checks
  assert.equal(Core.hammingDistanceHex(analyzedReal.hash, analyzedReal.hash), 0);
  assert.equal(Core.hammingDistanceHex("", analyzedReal.hash), 9999);
  assert.equal(Core.hammingDistanceHex("abcd", "ab"), 9999);
}

// =============================================================================
// 4. C-SM-1..C-SM-4: Render-Settlement State Machine Invariants
// =============================================================================
{
  const hashA = "a".repeat(256);
  const hashB = "5".repeat(256);

  // C-SM-1: End notice always stops immediately
  assert.equal(
    Core.evaluateProbeDecision({
      imgResult: { inkRatio: 0.2, hash: hashB },
      endNoticeHit: true,
      timedOut: false,
    }).action,
    "stop_end_notice"
  );

  // C-SM-2: Blank frame NEVER accepted — neither before nor after timeout!
  assert.equal(
    Core.evaluateProbeDecision({
      imgResult: { inkRatio: 0.001, hash: hashB },
      timedOut: false,
    }).action,
    "wait_blank"
  );
  assert.equal(
    Core.evaluateProbeDecision({
      imgResult: { inkRatio: 0.001, hash: hashB },
      timedOut: true,
    }).action,
    "abort_blank_timeout",
    "C-SM-2: blank frame on timeout MUST abort, never accept"
  );

  // C-SM-3: Duplicate of previous page NEVER accepted
  assert.equal(
    Core.evaluateProbeDecision({
      imgResult: { inkRatio: 0.15, hash: hashA },
      previousHash: hashA,
      requireNewPage: true,
      timedOut: false,
    }).action,
    "wait_turn"
  );
  assert.equal(
    Core.evaluateProbeDecision({
      imgResult: { inkRatio: 0.15, hash: hashA },
      previousHash: hashA,
      requireNewPage: true,
      timedOut: true,
    }).action,
    "retry_turn"
  );

  // C-SM-4: New non-blank page requires 2 consecutive matching probes
  const step1 = Core.evaluateProbeDecision({
    imgResult: { inkRatio: 0.15, hash: hashB },
    previousHash: hashA,
    requireNewPage: true,
    lastProbeHash: "",
    timedOut: false,
  });
  assert.equal(step1.action, "confirm_stable");
  assert.equal(step1.nextLastProbeHash, hashB);

  const step2 = Core.evaluateProbeDecision({
    imgResult: { inkRatio: 0.15, hash: hashB },
    previousHash: hashA,
    requireNewPage: true,
    lastProbeHash: step1.nextLastProbeHash,
    timedOut: false,
  });
  assert.equal(step2.action, "accept");
}

// =============================================================================
// 5. C-REL-1: Manifest & Sidepanel Asset Integrity Gate
// =============================================================================
{
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.host_permissions.every((h) => h.includes("dedao.cn") || h.includes("api.deepseek.com")),
    "C-REL-1: required host_permissions must stay strictly scoped to dedao.cn and api.deepseek.com");

  const html = fs.readFileSync(path.join(ROOT, "sidepanel.html"), "utf-8");
  const scriptMatches = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scriptMatches.includes("lib/capture-core.js"), "C-REL-1: sidepanel.html must load lib/capture-core.js");
  for (const rel of scriptMatches) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `C-REL-1: missing script referenced by sidepanel.html: ${rel}`);
  }
}

// =============================================================================
// 6. C-TURN-1 & C-TURN-2: Page-Turn Single-Dispatch & Single-Frame Invariants
// =============================================================================
{
  const bgSrc = fs.readFileSync(path.join(ROOT, "background.js"), "utf-8");
  const contentSrc = fs.readFileSync(path.join(ROOT, "content.js"), "utf-8");

  // C-TURN-1: Neither background.js nor content.js may dispatch the same bubbling keydown
  // separately on activeElement + document + window (which causes 2x-3x page skips!)
  assert.ok(
    !bgSrc.includes("document.dispatchEvent(downEv)") && !bgSrc.includes("window.dispatchEvent(downEv)"),
    "C-TURN-1: background.js must NOT multi-dispatch bubbling keydown to document/window"
  );
  assert.ok(
    !contentSrc.includes("document.dispatchEvent(downEv)") && !contentSrc.includes("window.dispatchEvent(downEv)"),
    "C-TURN-1: content.js must NOT multi-dispatch bubbling keydown to document/window"
  );

  // C-TURN-2: BG_TURN_PAGE_ALL_FRAMES must target top frame only (allFrames: false)
  const turnBlockMatch = bgSrc.match(/BG_TURN_PAGE_ALL_FRAMES[\s\S]{0,600}/);
  assert.ok(turnBlockMatch, "C-TURN-2: BG_TURN_PAGE_ALL_FRAMES handler must exist");
  assert.ok(
    turnBlockMatch[0].includes("allFrames: false"),
    "C-TURN-2: page turn must execute on top frame only (allFrames: false) to avoid multi-frame double flips"
  );
}

// =============================================================================
// 7. C-PROG-1 & C-PROG-2: Reading Progress 100% Auto-Stop
// =============================================================================
{
  // Positive completion cases
  assert.equal(Core.isProgressComplete("100%"), true, "C-PROG-1: 100% must trigger stop");
  assert.equal(Core.isProgressComplete("100.0%"), true, "C-PROG-1: 100.0% must trigger stop");
  assert.equal(Core.isProgressComplete("已读 100%"), true, "C-PROG-1: prefixed 100% must trigger stop");
  assert.equal(Core.isProgressComplete("72 / 72"), true, "C-PROG-1: 72 / 72 must trigger stop");
  assert.equal(Core.isProgressComplete("200/200"), true, "C-PROG-1: 200/200 must trigger stop");

  // Negative / boundary falsification cases
  assert.equal(Core.isProgressComplete("99%"), false, "C-PROG-1: 99% must NOT stop");
  assert.equal(Core.isProgressComplete("99.9%"), false, "C-PROG-1: 99.9% must NOT stop");
  assert.equal(Core.isProgressComplete("10%"), false, "C-PROG-1: 10% must NOT stop");
  assert.equal(Core.isProgressComplete("0%"), false, "C-PROG-1: 0% must NOT stop");
  assert.equal(Core.isProgressComplete("71 / 72"), false, "C-PROG-1: 71/72 must NOT stop");
  assert.equal(Core.isProgressComplete("0/0"), false, "C-PROG-1: 0/0 must NOT stop");
  assert.equal(Core.isProgressComplete(""), false, "C-PROG-1: empty string must NOT stop");
  assert.equal(Core.isProgressComplete(null), false, "C-PROG-1: null must NOT stop");

  // C-PROG-2: sidepanel.js must invoke isProgressComplete after saving record and before turning page
  const spSrc = fs.readFileSync(path.join(ROOT, "sidepanel.js"), "utf-8");
  const progIdx = spSrc.indexOf("DeepScribeCore.isProgressComplete");
  const turnIdx = spSrc.indexOf("BG_TURN_PAGE_ALL_FRAMES");
  assert.ok(progIdx > 0 && turnIdx > progIdx, "C-PROG-2: 100% check must run after save and BEFORE next page turn");
}

console.log("[PASS] All 31 DeepScribe contract falsification checks passed!");
