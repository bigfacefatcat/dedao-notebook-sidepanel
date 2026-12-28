# DeepScribe — Release Verification Contracts (`contract-first-verify`)

Every release (`scripts/package_release.py` and GitHub Actions `release.yml`) is gated by falsification tests proving all clauses below.

## 1. Crop & Margin Geometry (`lib/capture-core.js`)
- **Requires**: `viewport.width > 0`, `viewport.height > 0`, `img.width > 0`, `img.height > 0`, `rect.width > 0`, `rect.height > 0`.
- **`C-CROP-1` (Zoom/Retina Exact Scaling)**: Crop coordinates MUST scale by `img.width / viewport.width` and `img.height / viewport.height` (never raw `devicePixelRatio`), remaining exact under 50%–200% browser zoom.
- **`C-CROP-2` (Zero Horizontal Clipping)**: Full-width rect `{ x: 0, width: vw }` MUST map to `sx === 0 && sw === img.width`, clamped strictly within `[0, img.width] × [0, img.height]`.
- **`C-TRIM-1` (Safe Margin Trim)**: Preserves `paddingPx >= 32` around content ink; never collapses width `< 35%` or height `< 20%`; returns uncropped bounds cleanly on blank buffers.

## 2. Blank-Page & Perceptual Dedup (`lib/capture-core.js`)
- **Requires**: `32×32` RGBA buffer (`length === 4096`).
- **`C-BLANK-1` (Edge-Artifact Immunity)**: Samples ONLY center 80% (`x ∈ [4..27], y ∈ [4..27]`). Edge `<` `>` arrows (`x ∈ [0..2] ∪ [29..31]`) and top toast/header (`y ∈ [0..2]`) MUST yield `inkRatio === 0` and `isBlankFrame === true`.
- **`C-BLANK-2` (Content Acceptance)**: Center text/illustration pixels (`inkRatio >= 0.005`) MUST yield `isBlankFrame === false`.
- **`C-HASH-1` (Perceptual Distance)**: Identical hashes yield distance `0`; mismatched/empty hashes yield `9999` (never falsely deduped).

## 3. Render-Settlement State Machine (`lib/capture-core.js`)
- **`C-SM-1` (End Notice Priority)**: `endNoticeHit === true` ALWAYS returns `action: "stop_end_notice"`.
- **`C-SM-2` (Hard Blank-Page Invariant)**: `isBlankFrame === true` returns `action: "wait_blank"` while `!timedOut` and `action: "abort_blank_timeout"` on `timedOut`. **NEVER returns `"accept"` for a blank frame.**
- **`C-SM-3` (Duplicate Guard)**: `requireNewPage && dist(prevHash, hash) <= 18` returns `"wait_turn"` while `!timedOut` and `"retry_turn"` on `timedOut`. **NEVER returns `"accept"` for an unchanged page.**
- **`C-SM-4` (2-Frame Visual Settle)**: Non-blank new page requires two consecutive matching probes (`dist <= 6`) before returning `"accept"`.

## 4. PDF Builder & Release Gate (`lib/pdf-builder.js`, `scripts/package_release.py`)
- **`C-PDF-1`**: Output starts with `%PDF-1.4\n`, embeds JPEG via `/DCTDecode`, encodes Unicode titles as UTF-16BE `<FEFF...>`, ends with `%%EOF`.
- **`C-PDF-2`**: `splitIntoVolumes` conserves total page count and respects both page-count and byte-budget limits.
- **`C-REL-1`**: Every `manifest.json` and `sidepanel.html` referenced script/asset exists and is included in `STORE_FILES`; `package_release.py` runs all contract & PDF tests and fails hard if any check fails.

## 5. Page-Turn Single-Dispatch Invariants (`background.js`, `content.js`, `lib/capture-core.js`)
- **`C-TURN-1` (No Bubble-Amplified Multi-Fire)**: Dispatching a navigation key (`ArrowRight` / `ArrowLeft` / `PageDown`) MUST deliver **strictly 1** `keydown` event to `document` and **strictly 1** `keydown` event to `window` (never dispatching the same bubbling event separately on `activeElement`, `document`, and `window`).
- **`C-TURN-2` (Single-Frame Turn)**: Page turn executes on the top frame first (`allFrames: false`) and NEVER broadcasts to multiple frames simultaneously.
- **`C-TURN-3` (Single-Action Turn)**: Each turn triggers at most ONE navigation action (1 button click OR 1 keydown OR 1 scroll OR 1 edge click).

## 6. Reading Progress 100% Auto-Stop (`lib/capture-core.js`, `sidepanel.js`)
- **`C-PROG-1` (Exact Completion Parsing)**: `isProgressComplete(progressText)` returns `true` for `100%` / `100.0%` / `N/N` (`N > 0 && cur >= total`) and `false` for `< 100%`, `10%`, `0/0`, empty, or `null`.
- **`C-PROG-2` (Save-Before-Stop)**: When a captured page reports 100% progress, it MUST be saved first, and auto-capture MUST stop immediately afterward without dispatching any further page turns.


