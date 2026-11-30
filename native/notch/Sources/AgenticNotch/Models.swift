import Foundation

// Loose JSON value: the City server sends rich objects, the app reads only a few fields.
enum JSON: Decodable, Equatable {
    case null, bool(Bool), number(Double), string(String), array([JSON]), object([String: JSON])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSON].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }

    static func parse(_ data: Data) -> JSON? { try? JSONDecoder().decode(JSON.self, from: data) }

    subscript(_ key: String) -> JSON { if case .object(let o) = self { return o[key] ?? .null }; return .null }
    subscript(_ i: Int) -> JSON { if case .array(let a) = self, i >= 0, i < a.count { return a[i] }; return .null }
    var string: String? { switch self { case .string(let s): return s; case .number(let n): return n == n.rounded() ? String(Int(n)) : String(n); default: return nil } }
    var str: String { string ?? "" }
    var double: Double? { if case .number(let n) = self { return n }; return nil }
    var int: Int? { double.map { Int($0) } }
    var bool: Bool { switch self { case .bool(let b): return b; case .number(let n): return n != 0; case .string(let s): return !s.isEmpty; default: return false } }
    var array: [JSON] { if case .array(let a) = self { return a }; return [] }
    var isNull: Bool { if case .null = self { return true }; return false }
}

struct Conv: Identifiable, Equatable {
    let id: String
    var floor: String
    var agent: String
    var title: String
    var parent: String?
    var status: String
    var start: Double?
    var changed: Double?
    var planStep: String?

    init(_ j: JSON) {
        id = j["id"].str; floor = j["floor"].str; agent = j["agent"].string ?? "lead"; title = j["title"].str
        parent = j["parent"].string; status = j["status"].string ?? "none"; start = j["start"].double; changed = j["changed"].double
        let p = j["plan"]
        planStep = p.isNull ? nil : (p["step"].string ?? p["h"].string)
    }
}

enum ItemKind: String { case approve, restart, questions, reply, memory, hire, generic, done }

// One thing waiting for the user (or a short "done" notice) – what the strip and the menu show.
struct Item: Identifiable, Equatable {
    let id: String           // conv:cardId (or conv:reply / conv:done)
    let kind: ItemKind
    let conv: Conv
    let cardId: String?
    var heading: String      // type label ("Tool approval", …)
    var why: String          // one sentence why
    var code: String?        // command / file in a mono box
    var options: [String] = []   // questions: single question, single choice
    var multiQuestion = false
    var cardType: String = ""
    var since: Date

    static func == (a: Item, b: Item) -> Bool { a.id == b.id && a.why == b.why && a.code == b.code && a.kind == b.kind }
}

// Workflow run (server/workflow-runs.js summary): only what the notch shows
struct WFRun: Identifiable, Equatable {
    let id: String
    var floor: String
    var name: String
    var status: String
    var start: Double?
    var started: Int
    var done: Int
    var runningAgents: Int
    var phase: String?
    var pct: Double

    init(_ j: JSON) {
        id = j["id"].str; floor = j["floor"].str; name = j["name"].string ?? j["id"].str; status = j["status"].string ?? "running"
        start = j["start"].double; started = j["started"].int ?? 0; done = j["done"].int ?? 0; runningAgents = j["running"].int ?? 0
        phase = j["phases"].array.last { ($0["running"].int ?? 0) > 0 }?["title"].string
        pct = j["pct"].double ?? 0
    }
}
