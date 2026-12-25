// 本地看脸（macOS Vision，零下载零 token）。用法：faces <图片路径...>
// 每张图打一行 JSON：脸数、最大脸框占图宽高的比例、脸框中心点。
// 采集线用它判「这条爆款是不是真人露脸」——露脸的复刻不了，不采。
import Foundation
import Vision
import CoreGraphics
import ImageIO

func load(_ path: String) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

let files = Array(CommandLine.arguments.dropFirst())
if files.isEmpty {
    FileHandle.standardError.write("用法: faces <图片路径...>\n".data(using: .utf8)!)
    exit(2)
}

for path in files {
    guard let cg = load(path) else {
        print("{\"file\":\"\(path)\",\"error\":\"读不到图片\"}")
        continue
    }
    var boxes: [CGRect] = []
    let req = VNDetectFaceRectanglesRequest { request, _ in
        boxes = ((request.results as? [VNFaceObservation]) ?? []).map(\.boundingBox)
    }
    do {
        try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
    } catch {
        print("{\"file\":\"\(path)\",\"error\":\"检测失败\"}")
        continue
    }
    // 归一化坐标（0~1）。挑最大的那张脸：群像封面里也会有一大一小，主脸才决定这条能不能复刻
    let main = boxes.max { a, b in a.width * a.height < b.width * b.height }
    let f = { (v: CGFloat) in String(format: "%.3f", Double(v)) }
    let body = main.map { b in
        ",\"faces\":\(boxes.count),\"w\":\(f(b.width)),\"h\":\(f(b.height)),\"cx\":\(f(b.midX)),\"cy\":\(f(b.midY))"
    } ?? ",\"faces\":0"
    print("{\"file\":\"\(path)\"\(body)}")
}
