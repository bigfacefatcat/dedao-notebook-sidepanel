import Foundation
import Vision
import AppKit
import CoreGraphics
import CoreText

struct PageInput: Decodable {
    let imagePath: String
}

struct PdfManifest: Decodable {
    let title: String
    let pages: [PageInput]
}

struct RecognizedLine {
    let text: String
    let boundingBox: CGRect // Normalized Vision coordinates (origin bottom-left)
}

func recognizeLines(cgImage: CGImage) throws -> [RecognizedLine] {
    var results: [RecognizedLine] = []
    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        // Sort top-to-bottom (higher y first in Vision normalized space), then left-to-right
        let sorted = observations.sorted { a, b in
            if abs(a.boundingBox.midY - b.boundingBox.midY) > 0.012 {
                return a.boundingBox.midY > b.boundingBox.midY
            }
            return a.boundingBox.minX < b.boundingBox.minX
        }
        for obs in sorted {
            if let top = obs.topCandidates(1).first {
                results.append(RecognizedLine(text: top.string, boundingBox: obs.boundingBox))
            }
        }
    }
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])
    return results
}

func loadCGImage(at path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func runOcrCommand(imagePath: String) {
    guard let cgImage = loadCGImage(at: imagePath) else {
        fputs("Failed to load image: \(imagePath)\n", stderr)
        exit(1)
    }
    do {
        let lines = try recognizeLines(cgImage: cgImage)
        let fullText = lines.map { $0.text }.joined(separator: "\n")
        print(fullText)
    } catch {
        fputs("Vision OCR error: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

func runBuildPdfCommand(manifestPath: String, outputPath: String) {
    do {
        let data = try Data(contentsOf: URL(fileURLWithPath: manifestPath))
        let manifest = try JSONDecoder().decode(PdfManifest.self, from: data)
        guard !manifest.pages.isEmpty else {
            fputs("Empty page list\n", stderr)
            exit(1)
        }

        let outUrl = URL(fileURLWithPath: outputPath)
        let auxInfo: [CFString: Any] = [
            kCGPDFContextTitle: manifest.title,
            kCGPDFContextCreator: "DeepScribe macOS Apple Vision Bridge",
        ]

        var defaultRect = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
        guard let pdfCtx = CGContext(outUrl as CFURL, mediaBox: &defaultRect, auxInfo as CFDictionary) else {
            fputs("Failed to create PDF context\n", stderr)
            exit(1)
        }

        let targetWidth: CGFloat = 595.28

        for page in manifest.pages {
            guard let cgImage = loadCGImage(at: page.imagePath) else { continue }
            let imgW = CGFloat(cgImage.width)
            let imgH = CGFloat(cgImage.height)
            let pageW = targetWidth
            let pageH = (imgH / max(imgW, 1.0)) * pageW
            var mediaBox = CGRect(x: 0, y: 0, width: pageW, height: pageH)

            pdfCtx.beginPage(mediaBox: &mediaBox)
            // 1. Draw the compact JPEG page image (preserves all illustrations & layout)
            pdfCtx.draw(cgImage, in: mediaBox)

            // 2. Overlay invisible searchable CJK/English text layer via CoreText
            if let lines = try? recognizeLines(cgImage: cgImage) {
                pdfCtx.saveGState()
                pdfCtx.setTextDrawingMode(.invisible)
                for line in lines {
                    let box = line.boundingBox
                    let rectX = box.origin.x * pageW
                    let rectY = box.origin.y * pageH
                    let rectH = max(6.0, box.size.height * pageH)
                    let fontSize = rectH * 0.85

                    let font = CTFontCreateWithName("PingFangSC-Regular" as CFString, fontSize, nil)
                    let attrs: [NSAttributedString.Key: Any] = [
                        NSAttributedString.Key(kCTFontAttributeName as String): font
                    ]
                    let attrStr = NSAttributedString(string: line.text, attributes: attrs)
                    let ctLine = CTLineCreateWithAttributedString(attrStr)
                    pdfCtx.textPosition = CGPoint(x: rectX, y: rectY)
                    CTLineDraw(ctLine, pdfCtx)
                }
                pdfCtx.restoreGState()
            }

            pdfCtx.endPage()
        }

        pdfCtx.closePDF()
        print("OK")
    } catch {
        fputs("Build PDF error: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}

// Entrypoint
let args = CommandLine.arguments
if args.count == 2 {
    // Legacy shorthand: vision_ocr <image_path>
    runOcrCommand(imagePath: args[1])
} else if args.count == 3 && args[1] == "ocr" {
    runOcrCommand(imagePath: args[2])
} else if args.count == 4 && args[1] == "build-pdf" {
    runBuildPdfCommand(manifestPath: args[2], outputPath: args[3])
} else {
    fputs("Usage:\n  vision_ocr ocr <image_path>\n  vision_ocr build-pdf <manifest.json> <output.pdf>\n", stderr)
    exit(2)
}
