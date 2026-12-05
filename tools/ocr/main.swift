// ocr — Apple Vision 文字识别(离线,无 TCC 要求,可直接对任意图片跑)
// 用法: ocr <image path>
// stdout: 一行 JSON {"lines": ["...", "..."]}(自上而下)
import AppKit
import Foundation
import Vision

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("ocr: " + message + "\n").utf8))
    exit(2)
}

guard CommandLine.arguments.count > 1 else { fail("missing image path") }
let path = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: path),
      let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fail("cannot read image: " + path)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
// 截图常是中英混排
request.recognitionLanguages = ["zh-Hans", "en-US"]

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do {
    try handler.perform([request])
} catch {
    fail(error.localizedDescription)
}

struct Output: Codable {
    let lines: [String]
}
// 自上而下。Vision 通常按阅读顺序返回,但不保证;坐标系原点在左下,所以 minY 大的在前。
let observations = (request.results ?? []).sorted { $0.boundingBox.minY > $1.boundingBox.minY }
let lines = observations.compactMap { observation in
    observation.topCandidates(1).first?.string
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
let data = try encoder.encode(Output(lines: lines))
FileHandle.standardOutput.write(data)
