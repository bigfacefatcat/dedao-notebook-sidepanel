import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const DeepScribePDF = require("../lib/pdf-builder.js");

// Minimal valid 1x1 RGB JPEG (baseline SOF0)
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64"
);

// 1. Verify JPEG SOF parser (fixture is 1x1 Grayscale JPEG)
const info = DeepScribePDF.parseJpegInfo(new Uint8Array(TINY_JPEG));
assert.equal(info.width, 1, "width should be 1");
assert.equal(info.height, 1, "height should be 1");
assert.equal(info.components, 1, "components should be 1 (Grayscale)");

// 2. Verify PDF 1.4 generation with Chinese title & multiple pages
const pdfBytes = DeepScribePDF.buildPdfBytes(
  [
    { jpegBytes: new Uint8Array(TINY_JPEG), width: 1000, height: 1400 },
    { jpegBytes: new Uint8Array(TINY_JPEG), width: 1000, height: 1400 },
  ],
  { title: "测试得到电子书", author: "DeepScribe" }
);

const pdfText = Buffer.from(pdfBytes).toString("latin1");
assert.ok(pdfText.startsWith("%PDF-1.4\n"), "Must start with %PDF-1.4 header");
assert.ok(pdfText.includes("/Count 2"), "Must declare 2 pages");
assert.ok(pdfText.includes("/ColorSpace /DeviceGray"), "Must use /DeviceGray for 1-component JPEG");
assert.ok(pdfText.includes("/Filter /DCTDecode"), "Must embed JPEG directly via DCTDecode");
assert.ok(pdfText.includes("/Title <FEFF"), "Must encode Unicode title as UTF-16BE hex");
assert.ok(pdfText.trim().endsWith("%%EOF"), "Must terminate with %%EOF");

// 3. Verify volume splitting by page limit and byte limit
const mockPages = Array.from({ length: 5 }, () => ({ jpegBytes: new Uint8Array(100) }));
const volsByPage = DeepScribePDF.splitIntoVolumes(mockPages, 2, 10000);
assert.equal(volsByPage.length, 3, "5 pages with max 2/vol should split into 3 volumes");
assert.equal(volsByPage[0].pages.length, 2);
assert.equal(volsByPage[2].pages.length, 1);

const volsByBytes = DeepScribePDF.splitIntoVolumes(mockPages, 100, 250);
assert.equal(volsByBytes.length, 3, "5x100B pages with 250B budget should split into 3 volumes");

console.log("[PASS] All DeepScribePDF tests passed!");
