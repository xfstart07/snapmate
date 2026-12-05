// shield — 指针挡板:一组非激活 NSPanel 盖在选区 overlay 之上,替它接收鼠标事件,
// 让点击/悬停不激活任何应用,而 Electron 窗口保持 key 继续收键盘(Esc 取消)。
// 协议:stdin 逐行 JSON 请求,stdout 逐行 JSON 应答与事件(一行一个对象,写后即落管道)。
// stdin EOF 立即退出:主进程崩溃或被杀时挡板不会残留成收不到鼠标的"黑幕"。
import AppKit

final class ShieldPanel: NSPanel {
    // 挡板只吃鼠标事件;键盘必须继续落到下面的 Electron 窗口,所以永远不成为 key/main
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

struct DragZone {
    let x: Double, y: Double, width: Double, height: Double
    let path: String
}

final class ShieldView: NSView, NSDraggingSource {
    // 不能叫 tag:NSView 自带 Int 类型的 tag 属性
    var panelTag = ""
    var send: (([String: Any]) -> Void)?
    var cursor: () -> NSCursor = { .crosshair }
    var zones: [DragZone] = []
    /** 落在拖拽区域里的按下:等判明是点击还是拖拽 */
    private var pending: (zone: DragZone, down: NSEvent)?
    private var dragging = false
    private var activePath = ""

    override var acceptsFirstResponder: Bool { false }
    // 应用不在前台时,第一次点击默认被吞掉(用来激活应用);挡板永远不激活应用,
    // 所以必须接住第一次鼠标:否则用户的第一下就丢了
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func viewDidMoveToWindow() {
        guard window != nil else { return }
        // inVisibleRect 跟随视图尺寸;activeAlways 让应用非激活时悬停事件照常
        let tracking = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil,
        )
        addTrackingArea(tracking)
    }

    private func point(_ event: NSEvent) -> (x: Double, y: Double) {
        // 事件自带的窗口坐标转 AppKit 全局点再翻转到"主屏左上"原点,与请求里的坐标一致
        let at = window?.convertToScreen(NSRect(origin: event.locationInWindow, size: .zero))
            ?? NSRect(origin: NSEvent.mouseLocation, size: .zero)
        let y = NSScreen.screens[0].frame.maxY - at.origin.y
        return (Double(at.origin.x), Double(y))
    }

    private static func mods(_ flags: NSEvent.ModifierFlags) -> [String] {
        let f = flags.intersection(.deviceIndependentFlagsMask)
        var out: [String] = []
        if f.contains(.shift) { out.append("shift") }
        if f.contains(.control) { out.append("ctrl") }
        if f.contains(.option) { out.append("alt") }
        if f.contains(.command) { out.append("cmd") }
        return out
    }

    // 各事件只带协议表里的字段:down/up 有 button/clicks/mods,move/drag 只有 mods
    private func click(_ event: String, _ e: NSEvent, button: String) {
        let p = point(e)
        send?([
            "event": event, "tag": panelTag,
            "x": p.x, "y": p.y,
            "button": button, "clicks": e.clickCount,
            "mods": Self.mods(e.modifierFlags),
        ])
    }

    private func travel(_ event: String, _ e: NSEvent) {
        if event == "move" { cursor().set() }
        let p = point(e)
        send?(["event": event, "tag": panelTag, "x": p.x, "y": p.y, "mods": Self.mods(e.modifierFlags)])
    }

    private func at(_ event: String, _ e: NSEvent) {
        let p = point(e)
        send?(["event": event, "tag": panelTag, "x": p.x, "y": p.y])
    }

    private func zone(at point: (x: Double, y: Double)) -> DragZone? {
        zones.first { z in
            point.x >= z.x && point.x <= z.x + z.width && point.y >= z.y && point.y <= z.y + z.height
        }
    }

    override func mouseDown(with event: NSEvent) {
        if let hit = zone(at: point(event)) {
            pending = (hit, event) // 等判明是点击还是拖拽
            return
        }
        click("down", event, button: "left")
    }

    override func mouseUp(with event: NSEvent) {
        if let hit = pending, !dragging {
            // 没到阈值:是一次普通点击,把按下与松开按顺序补给 HUD
            pending = nil
            click("down", hit.down, button: "left")
            click("up", event, button: "left")
            return
        }
        if dragging { return } // 拖拽会话自己收尾
        click("up", event, button: "left")
    }

    override func mouseMoved(with event: NSEvent) { travel("move", event) }

    override func mouseDragged(with event: NSEvent) {
        if let hit = pending, !dragging {
            let dx = event.locationInWindow.x - hit.down.locationInWindow.x
            let dy = event.locationInWindow.y - hit.down.locationInWindow.y
            if (dx * dx + dy * dy) > 25 { // 5pt 阈值
                startDrag(hit.zone, event: event)
                return
            }
        }
        travel("drag", event)
    }

    private func startDrag(_ zone: DragZone, event: NSEvent) {
        dragging = true
        pending = nil
        activePath = zone.path
        let url = URL(fileURLWithPath: zone.path)
        let item = NSDraggingItem(pasteboardWriter: url as NSURL)
        let source = NSImage(contentsOf: url)
        let box = NSSize(width: 96, height: 96)
        let scale = min(1, box.width / max(source?.size.width ?? 1, 1), box.height / max(source?.size.height ?? 1, 1))
        let size = NSSize(
            width: max(16, (source?.size.width ?? 64) * scale),
            height: max(16, (source?.size.height ?? 64) * scale))
        let image = NSImage(size: size)
        image.lockFocus()
        source?.draw(in: NSRect(origin: .zero, size: size), from: .zero, operation: .sourceOver, fraction: 1)
        image.unlockFocus()
        let at = event.locationInWindow
        item.setDraggingFrame(
            NSRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height),
            contents: image)
        let session = beginDraggingSession(with: [item], event: event, source: self)
        session.animatesToStartingPositionsOnCancelOrFail = true
        send?(["event": "dragStart", "tag": panelTag, "path": zone.path])
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        .copy
    }

    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        dragging = false
        send?([
            "event": "dragEnd", "tag": panelTag, "path": activePath,
            "operation": String(operation.rawValue),
        ])
        activePath = ""
    }
    // 右键菜单时机在松开:右键松开单独发 context,右键按下仍按 down 报(button=right)
    override func rightMouseDown(with event: NSEvent) { click("down", event, button: "right") }
    override func rightMouseUp(with event: NSEvent) { at("context", event) }
    // 本单元不转发滚轮;吞掉是为了让滚动不落到挡板下面的窗口
    override func scrollWheel(with event: NSEvent) {}
    override func mouseEntered(with event: NSEvent) {
        cursor().set()
        send?(["event": "enter", "tag": panelTag])
    }
    override func mouseExited(with event: NSEvent) {
        send?(["event": "leave", "tag": panelTag])
    }
    override func cursorUpdate(with event: NSEvent) { cursor().set() }
}

final class Controller: NSObject, NSApplicationDelegate {
    private var panels: [ShieldPanel] = []
    private var currentCursor = NSCursor.crosshair
    /** 自检用:挡板实际收到的按下/松开次数,按 tag 分开计 */
    private var downCounts: [String: Int] = [:]
    private var upCounts: [String: Int] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        readStdin()
    }

    // MARK: - stdin

    private func readStdin() {
        DispatchQueue.global(qos: .userInitiated).async {
            var buffer = Data()
            var chunk = [UInt8](repeating: 0, count: 65536)
            while true {
                // POSIX read:管道里有一个字节就返回;FileHandle.readData(ofLength:) 会等读满,
                // 主进程发来单行请求时就会永远不响应
                let n = read(STDIN_FILENO, &chunk, chunk.count)
                if n == 0 { break } // EOF
                if n < 0 {
                    if errno == EINTR { continue }
                    break
                }
                buffer.append(contentsOf: chunk[0..<n])
                while let nl = buffer.firstIndex(of: 0x0A) {
                    let lineData = buffer.subdata(in: buffer.startIndex..<nl)
                    buffer.removeSubrange(buffer.startIndex...nl)
                    if let line = String(data: lineData, encoding: .utf8), !line.isEmpty {
                        // 解析与 AppKit 都回主线程:AppKit 只能在主线程碰,且保证事件按到达顺序处理
                        DispatchQueue.main.async { self.handle(line) }
                    }
                }
            }
            // EOF:主进程已死,挡板必须跟着退。排到主队列末尾,先处理完已收到的行
            DispatchQueue.main.async { exit(0) }
        }
    }

    // MARK: - 协议

    private func handle(_ line: String) {
        guard
            let data = line.data(using: .utf8),
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            let id = number(obj["id"]).map(Int.init),
            let cmd = obj["cmd"] as? String
        else { return } // 坏行没有 id 可对应,只能整行忽略
        switch cmd {
        case "cover": cover(obj, id: id)
        case "uncover": uncover(id: id)
        case "cursor": changeCursor(obj, id: id)
        case "drag": setZones(obj, id: id)
        case "post": post(obj, id: id)
        case "selftest": selfTest(obj, id: id)
        case "ax": reply(id, ok: true, trusted: AXIsProcessTrusted())
        case "quit": exit(0)
        default: reply(id, ok: false, error: "unknown-command")
        }
    }

    private func cover(_ obj: [String: Any], id: Int) {
        guard
            let specs = obj["panels"] as? [[String: Any]],
            let name = obj["cursor"] as? String,
            let cursor = Self.cursor(named: name)
        else {
            reply(id, ok: false, error: "bad-request")
            return
        }
        tearDown()
        for spec in specs {
            guard
                let tag = spec["tag"] as? String,
                let x = number(spec["x"]), let y = number(spec["y"]),
                let width = number(spec["width"]), let height = number(spec["height"]),
                width > 0, height > 0
            else { continue } // 单个矩形坏掉不影响其余
            place(tag: tag, x: x, y: y, width: width, height: height)
        }
        currentCursor = cursor
        reply(id, ok: true)
    }

    private func uncover(id: Int) {
        tearDown()
        currentCursor = .arrow // 挡板撤了,别把十字光标留在别的窗口上
        reply(id, ok: true)
    }

    private func setZones(_ obj: [String: Any], id: Int) {
        guard let raw = obj["zones"] as? [[String: Any]] else {
            reply(id, ok: false, error: "bad-request")
            return
        }
        var byTag: [String: [DragZone]] = [:]
        for item in raw {
            guard
                let tag = item["tag"] as? String,
                let x = number(item["x"]), let y = number(item["y"]),
                let width = number(item["width"]), let height = number(item["height"]),
                let path = item["path"] as? String
            else { continue }
            byTag[tag, default: []].append(DragZone(x: x, y: y, width: width, height: height, path: path))
        }
        for panel in panels {
            (panel.contentView as? ShieldView)?.zones = byTag[(panel.contentView as? ShieldView)?.panelTag ?? ""] ?? []
        }
        reply(id, ok: true)
    }

    private func changeCursor(_ obj: [String: Any], id: Int) {
        guard let name = obj["name"] as? String, let cursor = Self.cursor(named: name) else {
            reply(id, ok: false, error: "bad-request")
            return
        }
        currentCursor = cursor
        reply(id, ok: true)
    }

    private static func cursor(named name: String) -> NSCursor? {
        switch name {
        case "arrow": return .arrow
        case "crosshair": return .crosshair
        case "grab": return .openHand
        case "grabbing": return .closedHand
        default: return nil
        }
    }

    private func tearDown() {
        for panel in panels { panel.orderOut(nil) }
        panels.removeAll() // 摘掉引用即释放:窗口列表里不再有 shield
    }

    private func place(tag: String, x: Double, y: Double, width: Double, height: Double) {
        // 请求坐标是"主屏左上"原点的全局点,翻回 AppKit 的"左下"原点
        let maxY = NSScreen.screens[0].frame.maxY
        let frame = NSRect(x: x, y: maxY - y - height, width: width, height: height)
        let panel = ShieldPanel(
            contentRect: frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false,
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.animationBehavior = .none // 盖上与收起都必须瞬时
        panel.hidesOnDeactivate = false
        panel.isMovable = false
        panel.isReleasedWhenClosed = false
        panel.isExcludedFromWindowsMenu = true
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue + 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.acceptsMouseMovedEvents = true
        // NSPanel 默认不接收鼠标点击(ignoresMouseEvents 为真):不写这一行,悬停事件照常、
        // 点击却直接穿到下层窗口,挡板等于不存在。2026-12-05 实测踩过。
        panel.ignoresMouseEvents = false
        let view = ShieldView(frame: NSRect(origin: .zero, size: frame.size))
        view.panelTag = tag
        view.send = { [weak self] info in self?.emit(info) }
        view.cursor = { [weak self] in self?.currentCursor ?? .crosshair }
        panel.contentView = view
        panel.orderFrontRegardless() // 不激活自己也要盖上去
        panels.append(panel)
    }

    // MARK: - post(仅测试用):投递真实 CGEvent

    private enum Posted {
        case mouse(CGEventType, CGPoint)
        case key(CGKeyCode)
    }

    private func post(_ obj: [String: Any], id: Int) {
        guard AXIsProcessTrusted() else {
            // 不受信任时什么都不投:半截事件流比没有更糟
            reply(id, ok: false, error: "not-trusted")
            return
        }
        guard let raw = obj["events"] as? [[String: Any]] else {
            reply(id, ok: false, error: "bad-request")
            return
        }
        var plan: [Posted] = []
        for item in raw {
            let kind = item["type"] as? String
            switch kind {
            case "move", "down", "up", "drag":
                guard let x = number(item["x"]), let y = number(item["y"]) else { continue }
                let type: CGEventType =
                    kind == "down" ? .leftMouseDown
                    : kind == "up" ? .leftMouseUp
                    : kind == "drag" ? .leftMouseDragged
                    : .mouseMoved
                plan.append(.mouse(type, CGPoint(x: x, y: y)))
            case "key":
                guard let code = number(item["code"]).map(Int.init), code >= 0, code <= 0xFFFF else { continue }
                plan.append(.key(CGKeyCode(code)))
            default:
                continue
            }
        }
        DispatchQueue.global(qos: .userInitiated).async {
            self.run(plan)
            DispatchQueue.main.async { self.reply(id, ok: true) }
        }
    }

    /** 投递一串事件,结束时把光标挪回原位(CGWarp 只移光标不产生事件,不会打断用户) */
    private func run(_ plan: [Posted]) {
        let original = CGEvent(source: nil)?.location ?? CGPoint(x: 0, y: 0)
        let source = CGEventSource(stateID: .hidSystemState)
        for item in plan {
            switch item {
            case .mouse(let type, let at):
                CGEvent(
                    mouseEventSource: source, mouseType: type, mouseCursorPosition: at,
                    mouseButton: .left, // move 会忽略按钮
                )?.post(tap: .cghidEventTap)
            case .key(let code):
                CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)?
                    .post(tap: .cghidEventTap)
                Thread.sleep(forTimeInterval: 0.015)
                CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)?
                    .post(tap: .cghidEventTap)
            }
            Thread.sleep(forTimeInterval: 0.015)
        }
        CGWarpMouseCursorPosition(original)
    }

    /**
     * 仅测试用:在指定坐标投一次真实点击,回答"挡板自己有没有收到这次点击"。
     * 面板收不到点击时功能会静默退化(点击穿到下层窗口),这条自检让 e2e 能抓住它。
     */
    private func selfTest(_ obj: [String: Any], id: Int) {
        guard AXIsProcessTrusted() else {
            reply(id, ok: false, error: "not-trusted")
            return
        }
        guard
            let tag = obj["tag"] as? String,
            let x = number(obj["x"]), let y = number(obj["y"])
        else {
            reply(id, ok: false, error: "bad-request")
            return
        }
        let at = CGPoint(x: x, y: y)
        let beforeDown = downCounts[tag] ?? 0
        let beforeUp = upCounts[tag] ?? 0
        DispatchQueue.global(qos: .userInitiated).async {
            self.run([.mouse(.mouseMoved, at), .mouse(.leftMouseDown, at), .mouse(.leftMouseUp, at)])
            // 事件从窗口服务器回到本进程要走一小圈,给它一点时间
            Thread.sleep(forTimeInterval: 0.2)
            DispatchQueue.main.async {
                self.reply(
                    id, ok: true,
                    down: (self.downCounts[tag] ?? 0) > beforeDown,
                    up: (self.upCounts[tag] ?? 0) > beforeUp)
            }
        }
    }

    // MARK: - 输出

    private func number(_ value: Any?) -> Double? {
        // JSONSerialization 里 true/false 也是 NSNumber,按类型不对拒掉
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        return n.doubleValue
    }

    private func reply(
        _ id: Int, ok: Bool, error: String? = nil, trusted: Bool? = nil, down: Bool? = nil, up: Bool? = nil
    ) {
        var info: [String: Any] = ["id": id, "ok": ok]
        if let error { info["error"] = error }
        if let trusted { info["trusted"] = trusted }
        if let down { info["down"] = down }
        if let up { info["up"] = up }
        emit(info)
    }

    private func emit(_ info: [String: Any]) {
        // 自检用:数一数每个 tag 收到过几次按下/松开
        if let tag = info["tag"] as? String, let event = info["event"] as? String {
            if event == "down" { downCounts[tag, default: 0] += 1 }
            if event == "up" { upCounts[tag, default: 0] += 1 }
        }
        guard JSONSerialization.isValidJSONObject(info),
              var data = try? JSONSerialization.data(withJSONObject: info) else { return }
        data.append(0x0A)
        // FileHandle 直写管道,无缓冲,一行一落:主进程读行即刻可见
        FileHandle.standardOutput.write(data)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory) // 无 Dock 图标,不参与 Cmd-Tab
let controller = Controller()
app.delegate = controller
app.run()
