import Foundation

// HTTP client for the City server on 127.0.0.1:4747 (token + session headers, see server/notch.js).
final class API: @unchecked Sendable {
    static let base = URL(string: "http://127.0.0.1:4747")!
    private let session: URLSession
    var token: String? = Keys.token
    // session after Touch ID survives an app restart (Keychain "session" = key|validTo); the server still ends it
    // when the Mac locks or after 30 min idle, then the notch asks for Touch ID again
    var sessionKey: String? = API.stored().key { didSet { persist() } }
    var sessionValidTo: Double = API.stored().validTo { didSet { persist() } }

    private static func stored() -> (key: String?, validTo: Double) {
        guard let d = Keys.read("session"), let s = String(data: d, encoding: .utf8) else { return (nil, 0) }
        let p = s.split(separator: "|"); guard p.count == 2 else { return (nil, 0) }
        return (String(p[0]), Double(p[1]) ?? 0)
    }
    private func persist() {
        if let k = sessionKey, sessionValidTo > 0 { Keys.write("session", Data("\(k)|\(sessionValidTo)".utf8)) } else { Keys.delete("session") }
    }

    init() {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 15; c.timeoutIntervalForResource = .infinity
        c.httpCookieStorage = nil; c.urlCache = nil
        session = URLSession(configuration: c)
    }

    private func request(_ path: String, method: String = "GET", body: [String: Any]? = nil, withSession: Bool = false) -> URLRequest {
        var r = URLRequest(url: URL(string: path, relativeTo: Self.base)!)
        r.httpMethod = method
        if let token { r.setValue(token, forHTTPHeaderField: "X-Notch-Token") }
        if withSession, let sessionKey { r.setValue(sessionKey, forHTTPHeaderField: "X-Notch-Session") }
        if let body {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return r
    }

    @discardableResult
    func call(_ path: String, method: String = "GET", body: [String: Any]? = nil, withSession: Bool = false) async throws -> JSON {
        let (data, resp) = try await session.data(for: request(path, method: method, body: body, withSession: withSession))
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let j = JSON.parse(data) ?? .null
        if code >= 400 {
            if code == 401, j["locked"].bool { sessionKey = nil; sessionValidTo = 0 }
            throw APIFailure(code: code, json: j)
        }
        return j
    }

    // Server-Sent Events from /api/events: calls onEvent for every `data:` line, returns when the stream ends.
    func events(onEvent: @escaping @Sendable (JSON) -> Void) async throws {
        var r = request("/api/events"); r.timeoutInterval = .infinity
        r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, resp) = try await session.bytes(for: r)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code >= 400 { throw APIFailure(code: code, json: .null) }
        for try await line in bytes.lines {
            guard line.hasPrefix("data:") else { continue }
            let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
            if let j = JSON.parse(Data(payload.utf8)) { onEvent(j) }
        }
    }
}

struct APIFailure: LocalizedError {
    let code: Int
    let json: JSON
    var errorDescription: String? { json["error"].string ?? "HTTP \(code)" }
    var unpaired: Bool { code == 401 && json["unpaired"].bool }
    var locked: Bool { code == 401 && (json["locked"].bool || json["freshFaceId"].bool) }
}
