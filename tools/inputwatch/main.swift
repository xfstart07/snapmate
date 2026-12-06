// inputwatch — SnapMate 录屏叠加层的全局输入监视器
//
// 为什么是原生助手:Electron 没有全局鼠标/键盘回调,录屏时要把点击与按键
// 画进叠加层只能走 CGEventTap。监听型 tap 不改事件,也不抢占输入。
//
// 用法:inputwatch
// stdout 每行一个 JSON:
//   {"kind":"click","x":820.5,"y":420.0,"button":"left"}
//   {"kind":"key","key":"A","mods":["cmd","shift"]}
// x/y 是全局显示坐标(点,原点=主屏左上角),父进程负责换算到叠加窗口本地坐标。
// 需要辅助功能/输入监控信任,tap 创建失败时 stderr 说明原因并以 3 退出,
// 父进程据此继续录制,只是没有高亮。

import CoreGraphics
import Foundation

func log(_ message: String) {
    FileHandle.standardError.write(Data(("inputwatch: " + message + "\n").utf8))
}

func fail(_ message: String, code: Int32 = 2) -> Never {
    log(message)
    exit(code)
}

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

/// 美式布局的虚拟键码 → 显示名。非美式布局的字母可能对不上,
/// 但录屏按键提示以"看得懂"为先,布局差异留待后续用 TIS 解析。
let keyNames: [Int64: String] = [
    0: "A", 1: "S", 2: "D", 3: "F", 4: "H", 5: "G", 6: "Z", 7: "X", 8: "C", 9: "V",
    11: "B", 12: "Q", 13: "W", 14: "E", 15: "R", 16: "Y", 17: "T",
    18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 25: "9", 26: "7", 28: "8",
    29: "0", 31: "O", 32: "U", 33: "I", 34: "P", 35: "L", 36: "Return", 37: "J",
    38: "K", 39: "'", 40: ";", 41: "\\", 42: "`", 43: ",", 44: "/", 45: "N",
    46: "M", 47: ".", 48: "Tab", 49: "Space", 50: "`", 51: "Delete", 53: "Esc",
    96: "F5", 97: "F6", 98: "F7", 99: "F3", 100: "F8", 101: "F9", 103: "F11",
    105: "F13", 107: "F14", 109: "F10", 111: "F12", 113: "F15",
    115: "Home", 116: "PageUp", 117: "ForwardDelete", 118: "F4", 119: "End",
    120: "F2", 121: "PageDown", 122: "F1", 123: "Left", 124: "Right", 125: "Down",
    126: "Up",
]

let flagNames: [(CGEventFlags, String)] = [
    (.maskCommand, "cmd"),
    (.maskShift, "shift"),
    (.maskAlternate, "alt"),
    (.maskControl, "ctrl"),
]

func modifiers(_ flags: CGEventFlags) -> [String] {
    flagNames.compactMap { flags.contains($0.0) ? $0.1 : nil }
}

let callback: CGEventTapCallBack = { _, type, event, _ in
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
        // 系统暂时关掉了 tap:放行事件,不让监听器影响系统输入
        return Unmanaged.passUnretained(event)
    case .leftMouseDown, .rightMouseDown:
        let button = type == .rightMouseDown ? "right" : "left"
        emit([
            "kind": "click",
            "x": event.location.x,
            "y": event.location.y,
            "button": button,
        ])
    case .keyDown:
        // 按住不放产生的重复事件只画一次
        if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { break }
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        emit([
            "kind": "key",
            "key": keyNames[code] ?? "Key\(code)",
            "mods": modifiers(event.flags),
        ])
    default:
        break
    }
    return Unmanaged.passUnretained(event)
}

let mask = CGEventMask(1 << CGEventType.leftMouseDown.rawValue)
    | CGEventMask(1 << CGEventType.rightMouseDown.rawValue)
    | CGEventMask(1 << CGEventType.keyDown.rawValue)

guard let tap = CGEvent.tapCreate(
    tap: .cgSessionEventTap,
    place: .headInsertEventTap,
    options: .listenOnly,
    eventsOfInterest: mask,
    callback: callback,
    userInfo: nil
) else {
    fail("无法创建事件监听(需要在系统设置里授予辅助功能/输入监控权限)", code: 3)
}

// tap 被系统临时禁用时要重新启用
let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
log("listening")
RunLoop.main.run()
fail("runloop exited unexpectedly", code: 5)
