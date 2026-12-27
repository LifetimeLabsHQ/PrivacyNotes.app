import Foundation
import ImageIO
import Vision

/// One line that Vision read. The box is normalized (0 to 1) with the origin
/// at the top left, so the web side can draw it over the image as it is.
public struct OcrLine: Codable {
  public let text: String
  public let confidence: Float
  public let x: Double
  public let y: Double
  public let w: Double
  public let h: Double
}

public struct OcrResult: Codable {
  public let lines: [OcrLine]
  public let width: Int
  public let height: Int
  public let ms: Int
  public let revision: Int
}

public enum CoreFailure: Error {
  case code(String)

  public var code: String {
    switch self { case .code(let c): return c }
  }
}

private let maxDecodedBytes = 400_000_000
private let maxSide = 16_384

func fitsOcrRows(bytesPerRow: Int, height: Int) -> Bool {
  height > 0 && height <= maxSide && bytesPerRow > 0 && bytesPerRow <= maxDecodedBytes / height
}

func fitsOcrImage(width: Int, height: Int, depth: Int) -> Bool {
  guard (1...maxSide).contains(width), (1...64).contains(depth) else { return false }
  // Allow for four channels even if the source omits alpha or uses a palette.
  let bytesPerChannel = (depth + 7) / 8
  return fitsOcrRows(bytesPerRow: width * 4 * bytesPerChannel, height: height)
}

// A long panorama can fit the old pixel limit but exceed a single axis.
// Ask ImageIO for a smaller working copy in that case, keeping the original.
func decodeOcrImage(_ data: Data) throws -> (CGImage, [CFString: Any]) {
  let options = [kCGImageSourceShouldCache: false] as CFDictionary
  guard let source = CGImageSourceCreateWithData(data as CFData, options),
    let props = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
    let width = props[kCGImagePropertyPixelWidth] as? Int,
    let height = props[kCGImagePropertyPixelHeight] as? Int,
    width > 0, height > 0, width <= maxDecodedBytes / 4 / height
  else { throw CoreFailure.code("bad-image") }
  let depth = props[kCGImagePropertyDepth] as? Int ?? 16
  guard (1...64).contains(depth) else { throw CoreFailure.code("bad-image") }
  let full = fitsOcrImage(width: width, height: height, depth: depth)
  let decoded: CGImage?
  if full {
    decoded = CGImageSourceCreateImageAtIndex(source, 0, options)
  } else {
    let bytes = width * height * 4 * ((depth + 7) / 8)
    let scale = min(1, sqrt(Double(maxDecodedBytes) / Double(bytes)))
    let limit = min(maxSide, Int(Double(max(width, height)) * scale))
    decoded = CGImageSourceCreateThumbnailAtIndex(source, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: limit,
      kCGImageSourceShouldCache: false,
    ] as CFDictionary)
  }
  guard let image = decoded,
    full ? (image.width == width && image.height == height) : (image.width <= width && image.height <= height),
    fitsOcrImage(width: image.width, height: image.height, depth: image.bitsPerComponent),
    fitsOcrRows(bytesPerRow: image.bytesPerRow, height: image.height)
  else { throw CoreFailure.code("bad-image") }
  return (image, props)
}

/// Image bytes in, lines out. Rust lets only JPEG, PNG, WebP, GIF, HEIC and
/// AVIF through, by their first bytes; the size is read before any decode.
/// Accurate level, language correction on, the languages in the order given
/// (BCP 47, for example "en-US", "ja-JP"), or detected when the list is
/// empty. Vision reads in list order: a Latin language first makes it read
/// Japanese as Latin noise. Runs on the calling thread.
public func recognizeText(_ data: Data, languages: [String]) throws -> OcrResult {
  let start = Date()
  let (image, props) = try decodeOcrImage(data)
  // EXIF orientation: a phone photo is often stored on its side.
  var orientation = CGImagePropertyOrientation.up
  if let raw = props[kCGImagePropertyOrientation] as? UInt32,
    let o = CGImagePropertyOrientation(rawValue: raw)
  {
    orientation = o
  }

  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  // An empty list asks Vision to detect the language (iOS 16, macOS 13).
  if languages.isEmpty {
    request.automaticallyDetectsLanguage = true
  } else {
    request.recognitionLanguages = languages
  }
  let handler = VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:])
  do { try handler.perform([request]) } catch { throw CoreFailure.code("vision") }

  let lines: [OcrLine] = (request.results ?? []).compactMap { obs in
    guard let top = obs.topCandidates(1).first else { return nil }
    let b = obs.boundingBox  // normalized, origin bottom left
    return OcrLine(
      text: top.string, confidence: top.confidence,
      x: b.minX, y: 1 - b.maxY, w: b.width, h: b.height)
  }
  return OcrResult(
    lines: lines, width: image.width, height: image.height,
    ms: Int(Date().timeIntervalSince(start) * 1000), revision: request.revision)
}
