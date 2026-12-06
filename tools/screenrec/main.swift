// screenrec — SnapMate 录屏助手(ScreenCaptureKit → MP4)
//
// 为什么不用 Electron 的 desktopCapturer:本机(以及多数新版 macOS)
// 上它枚举不到屏幕源、getUserMedia 直接挂起;SCK 是系统给第三方录屏的
// 正规入口,且原生提供系统音频、麦克风与「点击圆圈」高亮。
//
// 线程模型:SCK 的回调/完成回调都派发在主队列上,主线程必须跑 RunLoop
// 为它服务;真正的录制流程放在后台 Task。在主线程同步等待任何回调都会
// 死锁,产物是没有 moov 头的坏文件。
//
// 用法:
//   screenrec --display <CGDirectDisplayID> --rect x,y,w,h --scale 2 \
//             --fps 30 --out /tmp/a.mp4 [--audio] [--mic] \
//             [--exclude-pid <pid>] [--keep <CGWindowID,...>]
// rect 是显示器本地坐标(点),输出像素尺寸 = rect * scale。
// --exclude-pid 把该进程的窗口挡在画面外(控制条/编辑器);--keep 里的窗口例外,
// 用于摄像头气泡与输入高亮叠加层——它们本身就该被录进去。
// stdout 依次输出 "RECORDING <宽>x<高>" 与 "DONE <秒>";收到 SIGINT/SIGTERM
// 后收尾退出(0 = 文件完整落盘)。

import AVFoundation
import CoreGraphics
import Foundation
import ScreenCaptureKit

func log(_ message: String) {
    FileHandle.standardError.write(Data(("screenrec: " + message + "\n").utf8))
}

func fail(_ message: String, code: Int32 = 2) -> Never {
    log(message)
    exit(code)
}

func value(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let i = args.firstIndex(of: "--" + name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

guard let displayIDText = value("display"), let displayID = CGDirectDisplayID(displayIDText),
      let rectText = value("rect"), let outPath = value("out") else {
    fail("missing --display/--rect/--out")
}
let parts = rectText.split(separator: ",").compactMap { Double($0) }
guard parts.count == 4 else { fail("--rect expects x,y,w,h") }
let rect = CGRect(x: parts[0], y: parts[1], width: parts[2], height: parts[3])
let scale = Double(value("scale") ?? "2") ?? 2
let fps = Int(value("fps") ?? "30") ?? 30
let captureAudio = CommandLine.arguments.contains("--audio")
let captureMic = CommandLine.arguments.contains("--mic")
let excludePid = value("exclude-pid").flatMap { Int32($0) }
let keptWindows = Set(
    (value("keep") ?? "")
        .split(separator: ",")
        .compactMap { CGWindowID($0) }
)

let pixelWidth = max(2, Int((rect.width * scale).rounded()))
let pixelHeight = max(2, Int((rect.height * scale).rounded()))

let started = Date()
let stopSignal = DispatchSemaphore(value: 0)
let lock = NSLock()
var failure: String?

// 信号处理跑在全局队列,不碰主线程
let signalQueue = DispatchQueue(label: "screenrec.signals")
signal(SIGINT, SIG_IGN)
signal(SIGTERM, SIG_IGN)
signal(SIGHUP, SIG_IGN)
for sig in [SIGINT, SIGTERM, SIGHUP] {
    let source = DispatchSource.makeSignalSource(signal: sig, queue: signalQueue)
    source.setEventHandler {
        log("received signal \(sig)")
        stopSignal.signal()
    }
    source.resume()
    _ = source // 活到进程结束
}

final class RecordingDelegate: NSObject, SCRecordingOutputDelegate {
    private var finishContinuation: CheckedContinuation<Void, Never>?

    func waitForFinish() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            lock.lock()
            if finished { lock.unlock(); c.resume(); return }
            finishContinuation = c
            lock.unlock()
        }
    }

    private func settle() {
        lock.lock()
        finished = true
        let c = finishContinuation
        finishContinuation = nil
        lock.unlock()
        c?.resume()
    }

    func recordingOutputDidStartRecording(_ output: SCRecordingOutput) {
        log("recording output started")
    }

    func recordingOutput(_ output: SCRecordingOutput, didFailWithError error: Error) {
        lock.lock(); failure = error.localizedDescription; lock.unlock()
        log("recording failed: " + error.localizedDescription)
        settle()
    }

    func recordingOutputDidFinishRecording(_ output: SCRecordingOutput) {
        log("recording finished")
        settle()
    }

    private var finished = false
}

final class StreamDelegate: NSObject, SCStreamDelegate {
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("stream stopped: " + error.localizedDescription)
    }
}

let recordingDelegate = RecordingDelegate()
let streamDelegate = StreamDelegate()

let work = Task { () -> Int32 in
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first(where: { $0.displayID == displayID }) else {
            log("shareable displays: \(content.displays.map(\.displayID))")
            fail("display \(displayIDText) not shareable")
        }
        let myPid = ProcessInfo.processInfo.processIdentifier
        // 助手自己的窗口 + 宿主进程的窗口不录;keep 里的叠加层是例外。
        // 宿主是单独的 Electron 进程,所以必须用 --exclude-pid 显式传进来。
        let excludedWindows = content.windows.filter { window in
            guard let pid = window.owningApplication?.processID else { return false }
            if pid == myPid { return true }
            return pid == excludePid && !keptWindows.contains(window.windowID)
        }
        log("excluding \(excludedWindows.count) window(s), keeping \(keptWindows.count)")
        let filter = SCContentFilter(display: display, excludingWindows: excludedWindows)

        let config = SCStreamConfiguration()
        config.sourceRect = rect
        config.width = pixelWidth
        config.height = pixelHeight
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
        config.showsCursor = true
        config.showMouseClicks = true
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.queueDepth = 6
        if captureAudio {
            config.capturesAudio = true
            config.excludesCurrentProcessAudio = true
            config.sampleRate = 48_000
            config.channelCount = 2
        }
        if captureMic {
            config.captureMicrophone = true
        }

        let stream = SCStream(filter: filter, configuration: config, delegate: streamDelegate)
        let recordingConfig = SCRecordingOutputConfiguration()
        recordingConfig.outputURL = URL(fileURLWithPath: outPath)
        recordingConfig.outputFileType = .mp4
        recordingConfig.videoCodecType = .h264
        let recording = SCRecordingOutput(configuration: recordingConfig, delegate: recordingDelegate)
        try stream.addRecordingOutput(recording)

        try await stream.startCapture()
        print("RECORDING \(pixelWidth)x\(pixelHeight)")
        fflush(stdout)

        // 停止握手走 stdin(父进程写一行 stop,或父进程死亡时管道关闭)。
        // POSIX 信号在这条 spawn 链上不可靠,只留作兜底。
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            signalQueue.async {
                while let line = readLine(strippingNewline: true) {
                    if line == "stop" { break }
                }
                c.resume()
            }
        }
        log("stopping")
        try await stream.stopCapture()
        log("capture stopped, waiting for file finalize")
        // moov 落盘以「recording finished」回调为准,10 秒兜底
        let finalized = await withTaskGroup(of: Bool.self) { group -> Bool in
            group.addTask { await recordingDelegate.waitForFinish(); return true }
            group.addTask {
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                return false
            }
            let first = await group.next() ?? false
            group.cancelAll()
            return first
        }
        if !finalized {
            log("finalize timeout, file may be incomplete")
            lock.lock(); failure = failure ?? "收尾超时,文件可能不完整"; lock.unlock()
        }
        lock.lock()
        let message = failure
        lock.unlock()
        let elapsed = Date().timeIntervalSince(started)
        if let message {
            fail("recording failed: " + message, code: 4)
        }
        print(String(format: "DONE %.2f", elapsed))
        fflush(stdout)
        return 0
    } catch {
        fail(error.localizedDescription, code: 3)
    }
}

// 主线程只为 SCK 服务运行循环;后台 Task 完成后直接 exit
Task {
    let code = await work.value
    exit(code)
}
RunLoop.main.run()
fail("runloop exited unexpectedly", code: 5)
