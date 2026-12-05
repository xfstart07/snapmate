// winlist — 枚举屏幕上的普通窗口(layer 0),输出 JSON 到 stdout。
// 坐标为 macOS 全局点坐标(与 Electron screen 坐标系一致)。
// 用途:窗口截图的窗口枚举(这版 macOS 上 desktopCapturer 的
// window thumbnail 为空、-l 截窗失效,全屏截图 + 边界裁剪是唯一稳定路径)。

import AppKit
import CoreGraphics
import Foundation

struct WindowInfo: Codable {
    let id: Int
    let title: String
    let owner: String
    let pid: Int
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let layer: Int
}

struct Output: Codable {
    let windows: [WindowInfo]
    let selfPid: Int
}

func run() -> Int32 {
    let args = CommandLine.arguments.dropFirst()
    if args.first == "activate" { return activate(Array(args.dropFirst())) }
    return enumerate()
}

func enumerate() -> Int32 {
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
        FileHandle.standardError.write("winlist: CGWindowListCopyWindowInfo failed\n".data(using: .utf8)!)
        return 1
    }
    let selfPid = Int(ProcessInfo.processInfo.processIdentifier)
    let windows: [WindowInfo] = list.compactMap { dict in
        guard
            let id = dict[kCGWindowNumber as String] as? Int,
            let bounds = dict[kCGWindowBounds as String] as? [String: Any],
            let x = (bounds["X"] as? NSNumber)?.doubleValue,
            let y = (bounds["Y"] as? NSNumber)?.doubleValue,
            let width = (bounds["Width"] as? NSNumber)?.doubleValue,
            let height = (bounds["Height"] as? NSNumber)?.doubleValue,
            let layer = (dict[kCGWindowLayer as String] as? NSNumber)?.intValue,
            layer == 0,
            width > 60,
            height > 40
        else { return nil }
        let title = dict[kCGWindowName as String] as? String ?? ""
        let owner = dict[kCGWindowOwnerName as String] as? String ?? ""
        let pid = (dict[kCGWindowOwnerPID as String] as? NSNumber)?.intValue ?? 0
        return WindowInfo(
            id: id, title: title, owner: owner, pid: pid,
            x: x, y: y, width: width, height: height, layer: layer
        )
    }
    let output = Output(windows: windows, selfPid: selfPid)
    guard let data = try? JSONEncoder().encode(output),
          let str = String(data: data, encoding: .utf8) else {
        FileHandle.standardError.write("winlist: encode failed\n".data(using: .utf8)!)
        return 1
    }
    print(str)
    return 0
}

// 激活目标窗口所在应用:滚动截图开拍前把目标带回前台。
// 必须带 activateIgnoringOtherApps 语义——SnapMate 自己可能正持有 front 状态,
// 不加的话激活请求会被自己挡住;macOS 14 起激活是协作式,新 API 不再需要该选项。
func activate(_ argv: [String]) -> Int32 {
    guard let raw = argv.first, let pid = Int32(raw) else {
        FileHandle.standardError.write("winlist: activate 需要 pid 参数\n".data(using: .utf8)!)
        return 1
    }
    guard let app = NSRunningApplication(processIdentifier: pid) else {
        FileHandle.standardError.write("winlist: pid \(pid) 对应的进程不存在\n".data(using: .utf8)!)
        return 1
    }
    let ok: Bool
    if #available(macOS 14.0, *) {
        ok = app.activate()
    } else {
        ok = app.activate(options: [.activateIgnoringOtherApps])
    }
    guard ok else {
        FileHandle.standardError.write("winlist: 激活 pid \(pid) 失败\n".data(using: .utf8)!)
        return 1
    }
    print("OK")
    return 0
}

exit(run())
