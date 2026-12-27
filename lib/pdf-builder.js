/**
 * DeepScribe Pure-JS Zero-Dependency PDF 1.4 Builder
 *
 * Embeds JPEG page images directly via /DCTDecode with zero re-encoding overhead,
 * producing compact, standards-compliant PDF files suitable for NotebookLM.
 *
 * Also supports multi-volume splitting (by page count or byte budget) so long books
 * with rich illustrations stay well within upload limits.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DeepScribePDF = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const encoder = new TextEncoder();

  function toAsciiBytes(str) {
    return encoder.encode(str);
  }

  /**
   * Encode string as PDF UTF-16BE hex string (supports full Unicode / Chinese titles).
   */
  function toPdfUnicodeHex(str) {
    const safe = String(str || "");
    let hex = "FEFF";
    for (let i = 0; i < safe.length; i++) {
      const code = safe.charCodeAt(i);
      hex += code.toString(16).toUpperCase().padStart(4, "0");
    }
    return `<${hex}>`;
  }

  /**
   * Parse JPEG width, height, and color components (1 = Grayscale, 3 = RGB)
   * directly from SOF0/SOF1/SOF2 markers.
   */
  function parseJpegInfo(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw new Error("Invalid JPEG header");
    }
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset++;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      // Standalone markers without length
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2 || offset + segLen > bytes.length) break;

      // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2)
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const components = bytes[offset + 7];
        return { width, height, components };
      }
      offset += segLen;
    }
    throw new Error("Unable to locate JPEG SOF dimensions");
  }

  /**
   * Build a single PDF 1.4 Uint8Array from an array of pages:
   * pages: Array<{ jpegBytes: Uint8Array, width?: number, height?: number }>
   * options: { title?: string, author?: string, subject?: string, targetPageWidthPt?: number }
   */
  function buildPdfBytes(pages, options = {}) {
    if (!Array.isArray(pages) || pages.length === 0) {
      throw new Error("Cannot build PDF with zero pages");
    }

    const targetWidthPt = options.targetPageWidthPt || 595.28; // A4 width in PDF points
    const chunks = [];
    const offsets = [0]; // Object 0 is free head
    let byteCursor = 0;

    function pushBytes(u8) {
      chunks.push(u8);
      byteCursor += u8.length;
    }

    function pushStr(s) {
      pushBytes(toAsciiBytes(s));
    }

    // Header + binary comment
    pushStr("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    // Object numbering plan:
    // 1: Catalog
    // 2: Pages
    // 3: Info
    // For each page i (0..N-1):
    //   imgObj     = 4 + i * 3
    //   contentObj = 5 + i * 3
    //   pageObj    = 6 + i * 3
    const totalObjects = 3 + pages.length * 3;
    const pageObjectIds = [];
    for (let i = 0; i < pages.length; i++) {
      pageObjectIds.push(6 + i * 3);
    }

    function beginObj(id) {
      offsets[id] = byteCursor;
      pushStr(`${id} 0 obj\n`);
    }

    function endObj() {
      pushStr("\nendobj\n");
    }

    // 1: Catalog
    beginObj(1);
    pushStr("<< /Type /Catalog /Pages 2 0 R >>");
    endObj();

    // 2: Pages
    beginObj(2);
    const kidsRef = pageObjectIds.map((id) => `${id} 0 R`).join(" ");
    pushStr(`<< /Type /Pages /Kids [${kidsRef}] /Count ${pages.length} >>`);
    endObj();

    // 3: Info
    beginObj(3);
    const titleHex = toPdfUnicodeHex(options.title || "DeepScribe Book Export");
    const authorHex = toPdfUnicodeHex(options.author || "DeepScribe");
    const subjectHex = toPdfUnicodeHex(options.subject || "Personal Study Export for NotebookLM");
    const creatorHex = toPdfUnicodeHex("DeepScribe Chrome Extension");
    pushStr(
      `<< /Title ${titleHex} /Author ${authorHex} /Subject ${subjectHex} /Creator ${creatorHex} >>`
    );
    endObj();

    // Pages + Images + Content Streams
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const jpegBytes = page.jpegBytes instanceof Uint8Array
        ? page.jpegBytes
        : new Uint8Array(page.jpegBytes);
      const info = parseJpegInfo(jpegBytes);
      const pxW = page.width || info.width;
      const pxH = page.height || info.height;
      const colorSpace = info.components === 1 ? "/DeviceGray" : "/DeviceRGB";

      const pageW = Number(targetWidthPt.toFixed(2));
      const pageH = Number(((pxH / pxW) * pageW).toFixed(2));

      const imgObjId = 4 + i * 3;
      const contentObjId = 5 + i * 3;
      const pageObjId = 6 + i * 3;
      const imgName = `Im${i + 1}`;

      // Image XObject
      beginObj(imgObjId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} ` +
        `/ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${jpegBytes.length} >>\nstream\n`
      );
      pushBytes(jpegBytes);
      pushStr("\nendstream");
      endObj();

      // Page content stream: draw full-bleed image onto MediaBox
      const contentStr = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/${imgName} Do\nQ\n`;
      const contentBytes = toAsciiBytes(contentStr);
      beginObj(contentObjId);
      pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
      pushBytes(contentBytes);
      pushStr("endstream");
      endObj();

      // Page object
      beginObj(pageObjId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
        `/Resources << /XObject << /${imgName} ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>`
      );
      endObj();
    }

    // XRef table
    const xrefOffset = byteCursor;
    pushStr(`xref\n0 ${totalObjects + 1}\n`);
    pushStr("0000000000 65535 f \n");
    for (let id = 1; id <= totalObjects; id++) {
      const off = String(offsets[id]).padStart(10, "0");
      pushStr(`${off} 00000 n \n`);
    }

    // Trailer
    pushStr(
      `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`
    );

    // Flatten into one Uint8Array
    const out = new Uint8Array(byteCursor);
    let pos = 0;
    for (const chunk of chunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    return out;
  }

  /**
   * Split pages into volumes respecting both maxPagesPerVolume and maxBytesPerVolume.
   * Returns Array<{ partIndex, totalParts, pages }>.
   */
  function splitIntoVolumes(pages, maxPagesPerVolume = 180, maxBytesPerVolume = 90 * 1024 * 1024) {
    if (!pages.length) return [];
    const volumes = [];
    let current = [];
    let currentBytes = 0;

    for (const p of pages) {
      const pBytes = p.jpegBytes ? p.jpegBytes.length : 0;
      const wouldExceedPages = maxPagesPerVolume > 0 && current.length >= maxPagesPerVolume;
      const wouldExceedBytes = maxBytesPerVolume > 0 && current.length > 0 && currentBytes + pBytes > maxBytesPerVolume;

      if (wouldExceedPages || wouldExceedBytes) {
        volumes.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(p);
      currentBytes += pBytes;
    }
    if (current.length) {
      volumes.push(current);
    }

    const totalParts = volumes.length;
    return volumes.map((volPages, idx) => ({
      partIndex: idx + 1,
      totalParts,
      pages: volPages,
    }));
  }

  return {
    parseJpegInfo,
    buildPdfBytes,
    splitIntoVolumes,
  };
});
