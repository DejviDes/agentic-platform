import AppKit
import Darwin
import Foundation

// "Open in the City": never a new tab. The server tells the open City page over SSE where to go (navigate), the app only
// brings the City's Safari Web App to the front (macOS switches Spaces). If no City page is connected, it launches
// the web app with the target in the URL (the server also queues the navigate for 30 s).
enum CityLink {
    // Safari Web App whose manifest start_url points to port 4747
    static let webApp: (url: URL, bundleId: String, start: String)? = {
        let dirs = [FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications"), URL(fileURLWithPath: "/Applications")]
        for d in dirs {
            guard let list = try? FileManager.default.contentsOfDirectory(at: d, includingPropertiesForKeys: nil) else { continue }
            for app in list where app.pathExtension == "app" {
                guard let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")),
                      let manifest = info["Manifest"] as? [String: Any], let start = manifest["start_url"] as? String,
                      start.contains(":4747"), let bid = info["CFBundleIdentifier"] as? String else { continue }
                return (app, bid, start)
            }
        }
        return nil
    }()

    @MainActor static func isFrontmost() -> Bool {
        guard let w = webApp, let f = NSWorkspace.shared.frontmostApplication else { return false }
        return f.bundleIdentifier == w.bundleId && !f.isHidden
    }

    static func open(api: API, floor: String?, conv: String?) async {
        var delivered = 0
        if floor != nil || conv != nil {
            var body: [String: Any] = [:]
            if let floor { body["floor"] = floor }
            if let conv { body["conv"] = conv }
            delivered = (try? await api.call("/notch/api/open", method: "POST", body: body))?["delivered"].int ?? 0
        }
        let sent = delivered
        await MainActor.run {
            if let w = webApp, let running = NSRunningApplication.runningApplications(withBundleIdentifier: w.bundleId).first, sent > 0 || floor == nil {
                running.unhide(); running.activate(options: [.activateAllWindows])
                return
            }
            var comp = URLComponents(string: webApp?.start ?? "http://localhost:4747/")!
            var q: [URLQueryItem] = []
            if let floor { q.append(.init(name: "openFloor", value: floor)) }
            if let conv { q.append(.init(name: "openConv", value: conv)) }
            if !q.isEmpty { comp.queryItems = q }
            let cfg = NSWorkspace.OpenConfiguration(); cfg.activates = true
            if let w = webApp { NSWorkspace.shared.open([comp.url!], withApplicationAt: w.url, configuration: cfg) }
            else { NSWorkspace.shared.open(comp.url!) }
        }
    }
}

// Focus and screen sharing (no public API on macOS):
// - Focus: reads ~/Library/DoNotDisturb/DB/Assertions.json, readable only with Full Disk Access; without it false.
// - Screen sharing: Zoom's sharing helper CptHost runs only while sharing. Other apps (Teams, Meet) are not detected → manual Quiet.
enum Quiet {
    static func focusActive() -> Bool {
        let f = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/DoNotDisturb/DB/Assertions.json")
        guard let d = try? Data(contentsOf: f), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let data = j["data"] as? [[String: Any]] else { return false }
        return data.contains { (($0["storeAssertionRecords"] as? [Any])?.isEmpty == false) }
    }

    static func screenSharing() -> Bool { processRunning(["CptHost"]) }

    private static func processRunning(_ names: Set<String>) -> Bool {
        let n = proc_listallpids(nil, 0); guard n > 0 else { return false }
        var pids = [pid_t](repeating: 0, count: Int(n) + 32)
        let c = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        var buf = [CChar](repeating: 0, count: 256)
        for pid in pids.prefix(Int(max(c, 0))) where pid > 0 {
            if proc_name(pid, &buf, UInt32(buf.count)) > 0, names.contains(String(cString: buf)) { return true }
        }
        return false
    }
}
