// Video tool built on Apple's AVFoundation (no downloads needed). Three commands:
//   encode --times times.json --frames dir --out silent.mp4 [--fps 10] [--width 1280 --height 720] [--target-mb 8.6] [--reserve-kbps 72]
//   merge  --video silent.mp4 --audio narration.(wav|m4a|mp3) --out final.mp4 [--audio-kbps 64]
//   frame  --video file.mp4 --at 12.5 --out frame.png
import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO

func arg(_ name: String) -> String? {
    let a = CommandLine.arguments
    if let i = a.firstIndex(of: name), i + 1 < a.count { return a[i + 1] }
    return nil
}
func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}
func fileSize(_ path: String) -> Double {
    let attrs = try? FileManager.default.attributesOfItem(atPath: path)
    return Double((attrs?[.size] as? NSNumber)?.int64Value ?? 0)
}

struct FrameEntry: Decodable { let f: String; let t: Double }
struct Times: Decodable { let frames: [FrameEntry]; let duration: Double }

func render(path: String, into pb: CVPixelBuffer, w: Int, h: Int) {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return }
    CVPixelBufferLockBaseAddress(pb, [])
    let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb), width: w, height: h, bitsPerComponent: 8,
                        bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpaceCreateDeviceRGB(),
                        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    ctx?.interpolationQuality = .high
    ctx?.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    CVPixelBufferUnlockBaseAddress(pb, [])
}

func encode() {
    guard let timesPath = arg("--times"), let framesDir = arg("--frames"), let outPath = arg("--out") else { fail("encode: --times --frames --out required") }
    let w = Int(arg("--width") ?? "1280")!, h = Int(arg("--height") ?? "720")!, fps = Int(arg("--fps") ?? "10")!
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: timesPath)), let times = try? JSONDecoder().decode(Times.self, from: data), !times.frames.isEmpty else { fail("encode: cannot read times.json") }
    let targetBytes = Double(arg("--target-mb") ?? "8.6")! * 1_000_000
    let reserveKbps = Double(arg("--reserve-kbps") ?? "72")!
    let videoBps = max(60_000, Int(targetBytes * 8 / times.duration - reserveKbps * 1000))
    try? FileManager.default.removeItem(atPath: outPath)
    guard let writer = try? AVAssetWriter(outputURL: URL(fileURLWithPath: outPath), fileType: .mp4) else { fail("encode: cannot create writer") }
    let settings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
        AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: videoBps, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoMaxKeyFrameIntervalKey: fps * 6, AVVideoAllowFrameReorderingKey: false, AVVideoExpectedSourceFrameRateKey: fps,
        ],
    ]
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.expectsMediaDataInRealTime = false
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
    ])
    writer.shouldOptimizeForNetworkUse = true // "fast start": plays in a browser straight away
    writer.add(input)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    let total = Int((times.duration * Double(fps)).rounded(.up))
    var idx = 0, drawn = -1
    var current: CVPixelBuffer?
    for i in 0..<total {
        let t = Double(i) / Double(fps)
        while idx + 1 < times.frames.count && times.frames[idx + 1].t <= t { idx += 1 }
        while !input.isReadyForMoreMediaData { usleep(2000) }
        if idx != drawn || current == nil {
            guard let pool = adaptor.pixelBufferPool else { fail("encode: no pixel buffer pool") }
            var pb: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
            guard let buffer = pb else { fail("encode: cannot allocate a frame") }
            render(path: framesDir + "/" + times.frames[idx].f, into: buffer, w: w, h: h)
            current = buffer
            drawn = idx
        }
        adaptor.append(current!, withPresentationTime: CMTime(value: Int64(i), timescale: Int32(fps)))
    }
    input.markAsFinished()
    let sem = DispatchSemaphore(value: 0)
    writer.finishWriting { sem.signal() }
    sem.wait()
    if writer.status != .completed { fail("encode failed: \(String(describing: writer.error))") }
    print(String(format: "encoded %@: %.1f s, %d kbps target, %.2f MB", outPath, times.duration, videoBps / 1000, fileSize(outPath) / 1_000_000))
}

func merge() {
    guard let videoPath = arg("--video"), let audioPath = arg("--audio"), let outPath = arg("--out") else { fail("merge: --video --audio --out required") }
    let kbps = Int(arg("--audio-kbps") ?? "64")!
    let vAsset = AVURLAsset(url: URL(fileURLWithPath: videoPath)), aAsset = AVURLAsset(url: URL(fileURLWithPath: audioPath))
    guard let vTrack = vAsset.tracks(withMediaType: .video).first else { fail("merge: no video track in \(videoPath)") }
    guard let aTrack = aAsset.tracks(withMediaType: .audio).first else { fail("merge: no audio track in \(audioPath)") }
    let vDur = CMTimeGetSeconds(vAsset.duration), aDur = CMTimeGetSeconds(aAsset.duration)
    try? FileManager.default.removeItem(atPath: outPath)
    guard let vReader = try? AVAssetReader(asset: vAsset), let aReader = try? AVAssetReader(asset: aAsset),
          let writer = try? AVAssetWriter(outputURL: URL(fileURLWithPath: outPath), fileType: .mp4) else { fail("merge: cannot open files") }
    let vOut = AVAssetReaderTrackOutput(track: vTrack, outputSettings: nil)
    let aOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
    ])
    vReader.add(vOut); aReader.add(aOut)
    let hint = vTrack.formatDescriptions.first as! CMFormatDescription
    let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: hint)
    let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: kbps * 1000,
    ])
    vIn.expectsMediaDataInRealTime = false
    aIn.expectsMediaDataInRealTime = false
    writer.shouldOptimizeForNetworkUse = true
    writer.add(vIn); writer.add(aIn)
    writer.startWriting(); vReader.startReading(); aReader.startReading()
    writer.startSession(atSourceTime: .zero)
    let group = DispatchGroup()
    func pump(_ input: AVAssetWriterInput, _ output: AVAssetReaderTrackOutput, _ label: String, limit: Double?) {
        group.enter()
        input.requestMediaDataWhenReady(on: DispatchQueue(label: label)) {
            while input.isReadyForMoreMediaData {
                if let s = output.copyNextSampleBuffer() {
                    if let l = limit, CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(s)) > l { input.markAsFinished(); group.leave(); return }
                    input.append(s)
                } else { input.markAsFinished(); group.leave(); return }
            }
        }
    }
    pump(vIn, vOut, "video", limit: nil)
    pump(aIn, aOut, "audio", limit: vDur) // never longer than the video
    let sem = DispatchSemaphore(value: 0)
    group.notify(queue: .global()) { writer.finishWriting { sem.signal() } }
    sem.wait()
    if writer.status != .completed { fail("merge failed: \(String(describing: writer.error))") }
    print(String(format: "merged %@: video %.1f s, narration %.1f s, %.2f MB", outPath, vDur, aDur, fileSize(outPath) / 1_000_000))
}

func frame() {
    guard let videoPath = arg("--video"), let out = arg("--out") else { fail("frame: --video --out required") }
    let at = Double(arg("--at") ?? "0")!
    let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: videoPath)))
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    guard let img = try? gen.copyCGImage(at: CMTime(seconds: at, preferredTimescale: 600), actualTime: nil) else { fail("frame: cannot read a frame at \(at)s") }
    guard let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out) as CFURL, "public.png" as CFString, 1, nil) else { fail("frame: cannot write") }
    CGImageDestinationAddImage(dest, img, nil)
    CGImageDestinationFinalize(dest)
    print("wrote \(out)")
}

switch CommandLine.arguments.dropFirst().first ?? "" {
case "encode": encode()
case "merge": merge()
case "frame": frame()
default: fail("usage: encode | merge | frame (see the header of this file)")
}
