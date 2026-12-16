// segmentar-persona: turns a folder of frames (f-000001.jpg …) into a folder of person masks (m-000001.png …),
// 8-bit gray, white = person, using Apple's Vision person segmentation (part of macOS; no model to download).
//
// Usage: segmentar-persona <framesDir> <masksDir> <rapida|equilibrada|precisa>
// Prints "n/total" per frame. Exits non-zero with a plain message on stderr when something fails.

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
if args.count != 4 { fail("uso: segmentar-persona <carpeta de cuadros> <carpeta de máscaras> <rapida|equilibrada|precisa>") }
let framesDir = URL(fileURLWithPath: args[1], isDirectory: true)
let masksDir = URL(fileURLWithPath: args[2], isDirectory: true)

let quality: VNGeneratePersonSegmentationRequest.QualityLevel
switch args[3] {
case "rapida": quality = .fast
case "equilibrada": quality = .balanced
case "precisa": quality = .accurate
default: fail("calidad desconocida: \(args[3])")
}

let fm = FileManager.default
try? fm.createDirectory(at: masksDir, withIntermediateDirectories: true)
let names: [String]
do {
  names = try fm.contentsOfDirectory(atPath: framesDir.path).filter { $0.hasPrefix("f-") && $0.hasSuffix(".jpg") }.sorted()
} catch {
  fail("no pude leer la carpeta de cuadros: \(error.localizedDescription)")
}
if names.isEmpty { fail("no hay cuadros para recortar") }

let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = quality
request.outputPixelFormat = kCVPixelFormatType_OneComponent8
// One handler for the whole sequence, so Vision can keep the mask steady from frame to frame.
let handler = VNSequenceRequestHandler()
let gray = CGColorSpaceCreateDeviceGray()

func writeMask(_ buffer: CVPixelBuffer, to url: URL) -> Bool {
  CVPixelBufferLockBaseAddress(buffer, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
  guard let base = CVPixelBufferGetBaseAddress(buffer) else { return false }
  let w = CVPixelBufferGetWidth(buffer)
  let h = CVPixelBufferGetHeight(buffer)
  let row = CVPixelBufferGetBytesPerRow(buffer)
  guard let ctx = CGContext(data: base, width: w, height: h, bitsPerComponent: 8, bytesPerRow: row, space: gray, bitmapInfo: CGImageAlphaInfo.none.rawValue),
    let image = ctx.makeImage(),
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)
  else { return false }
  CGImageDestinationAddImage(dest, image, nil)
  return CGImageDestinationFinalize(dest)
}

for (k, name) in names.enumerated() {
  let url = framesDir.appendingPathComponent(name)
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil), let frame = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    fail("no pude abrir el cuadro \(name)")
  }
  do {
    try handler.perform([request], on: frame)
  } catch {
    fail("Vision no pudo recortar el cuadro \(name): \(error.localizedDescription)")
  }
  guard let mask = request.results?.first?.pixelBuffer else { fail("Vision no devolvió máscara para \(name)") }
  let n = String(name.dropFirst(2).dropLast(4))
  if !writeMask(mask, to: masksDir.appendingPathComponent("m-\(n).png")) { fail("no pude guardar la máscara del cuadro \(name)") }
  print("\(k + 1)/\(names.count)")
}
