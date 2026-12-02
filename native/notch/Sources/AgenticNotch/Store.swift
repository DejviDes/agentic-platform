import AppKit
import Combine
import Foundation
import ServiceManagement

enum NotchMode: Equatable { case idle, compact, open, over, flash }

// All state of the app. The server is the source of truth (/api/state, /api/events); cards waiting for the user are read
// from conversation details with the same rule as the mobile (public/mobile/app.js isPending).
@MainActor
final class Store: ObservableObject {
    static let shared = Store()
    let api = API()

    // server and pairing
    @Published var paired = Keys.token != nil
    @Published var connected = false
    @Published var serverError: String?
    @Published var pairingError: String?
    @Published var busy: Set<String> = []
    @Published var toast: String?

    // data
    @Published var convs: [String: Conv] = [:]
    @Published var items: [Item] = []          // waiting for the user, newest first
    @Published var workflows: [String: WFRun] = [:]
    @Published var h5: (p: Int, reset: Double?)? = nil
    private var floors: [String: (name: String, team: [String: String], lead: String?)] = [:]
    private var details: [String: JSON] = [:]   // conv id → messages
    private var refetch: [String: Task<Void, Never>] = [:]
    private var seen: Set<String> = []
    private var started = false

    // visibility and quiet
    @Published var serverVisibleUntil: Double = 0
    @Published var quietUntil: Date? = UserDefaults.standard.object(forKey: "quietUntil") as? Date
    @Published var focusOn = false
    @Published var sharingOn = false
    @Published var now = Date()

    // notch
    @Published var openItem: Item?
    @Published var hovering = false
    @Published var flashText: String?
    private var collapseTask: Task<Void, Never>?

    var running: [Conv] {
        convs.values.filter { c in c.status == "running" && !(c.parent.flatMap { convs[$0]?.status == "running" } ?? false) }
            .sorted { ($0.start ?? 0) < ($1.start ?? 0) }
    }
    var waiting: [Item] { items.filter { $0.kind != .done } }
    var runningWorkflows: [WFRun] { workflows.values.filter { $0.status == "running" }.sorted { ($0.start ?? 0) < ($1.start ?? 0) } }
    var runningCount: Int { running.count + runningWorkflows.count }
    // employees of a lead that are working right now (delegated conversations)
    func team(of c: Conv) -> Int { convs.values.filter { $0.parent == c.id && $0.status == "running" }.count }

    var quietManual: Bool { (quietUntil ?? .distantPast) > now }
    var privateMode: Bool { focusOn || sharingOn }       // menu shows only counts
    var cityVisible: Bool { serverVisibleUntil > now.timeIntervalSince1970 * 1000 || CityLink.isFrontmost() }
    // menu toggle "Notch also while the City is open": the notch works even when the City is on screen
    @Published var notchAlways = UserDefaults.standard.bool(forKey: "notchAlways") {
        didSet { UserDefaults.standard.set(notchAlways, forKey: "notchAlways") }
    }
    @Published var hoverOpen = false   // hovered long enough over the notch → panel like Boring Notch
    private var hoverTask: Task<Void, Never>?

    // notchAllowed = hover panel works; autoAllowed = the notch may also pop up by itself and show the compact strip (not in Quiet)
    var notchAllowed: Bool { notchOn && paired && connected && (notchAlways || !cityVisible) && !privateMode }
    var autoAllowed: Bool { notchAllowed && !quietManual }

    // What shows the City on the Mac (menu › Settings › Show): the notch, the house in the bottom-right corner (House.swift) or both
    enum Display: String { case notch, house, both }
    @Published var display = Display(rawValue: UserDefaults.standard.string(forKey: "display") ?? "") ?? .notch {
        didSet { UserDefaults.standard.set(display.rawValue, forKey: "display") }
    }
    @Published var houseClosed = UserDefaults.standard.bool(forKey: "houseClosed") { didSet { UserDefaults.standard.set(houseClosed, forKey: "houseClosed") } }
    @Published var houseMini = UserDefaults.standard.bool(forKey: "houseMini") { didSet { UserDefaults.standard.set(houseMini, forKey: "houseMini") } }
    @Published var houseBubble: Item?   // a new card or "done" popped up above the house
    @Published var houseOver = false    // overview card above the house (hover or click)
    @Published var houseHover = false
    private var houseBubbleTask: Task<Void, Never>?
    private var houseHoverTask: Task<Void, Never>?
    var notchOn: Bool { display != .house }
    var houseOn: Bool { display != .notch }
    // the house stays on screen even with the City open (it is small); hidden only while sharing the screen
    var houseVisible: Bool { houseOn && !houseClosed && paired && !sharingOn }
    // bubbles pop up by themselves only when the City is not on screen (it shows the same cards), like the notch
    var houseAuto: Bool { houseVisible && !houseMini && !quietManual && !focusOn && (notchAlways || !cityVisible) }
    // what the bubble above the house shows: its own pop-up, or the same message the notch shows right now
    var houseCard: Item? { houseVisible && !houseMini ? houseBubble ?? (notchOn ? openItem : nil) : nil }
    var houseState: HouseState {
        if !waiting.isEmpty { return .waiting }
        if houseCard?.kind == .done { return .done }
        return runningCount > 0 ? .working : .idle
    }

    func showHouse() {
        if display == .notch { display = .both }
        houseClosed = false; houseMini = false
    }
    func closeHouse() { houseOver = false; houseBubble = nil; houseHover = false; houseClosed = true }

    // hover over the house or its card: after a short hold the overview opens (unless a card bubble is up), leaving closes it
    func setHouseHover(_ h: Bool) {
        houseHoverTask?.cancel()
        if h {
            houseHover = true; houseBubbleTask?.cancel()
            guard !houseOver else { return }
            houseHoverTask = Task {
                try? await Task.sleep(nanoseconds: 350_000_000)
                if Task.isCancelled { return }
                if houseCard == nil || houseCard?.kind == .done { houseBubble = nil; houseOver = true }
            }
        } else {
            houseHoverTask = Task {
                try? await Task.sleep(nanoseconds: 450_000_000)
                if Task.isCancelled { return }
                houseHover = false
                if NotchController.shared.typing { return }   // half-written reply stays
                houseOver = false; houseBubble = nil
            }
        }
    }

    var mode: NotchMode {
        guard notchAllowed else { return .idle }
        if flashText != nil { return .flash }
        if openItem != nil { return .open }
        if hoverOpen { return .over }
        if quietManual || (waiting.isEmpty && runningCount == 0) { return .idle }
        return .compact
    }

    // MARK: start

    func start() {
        guard !started else { return }; started = true
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in Task { @MainActor in self.tick() } }
        let dnc = DistributedNotificationCenter.default()
        dnc.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in Task { @MainActor in self.macLocked() } }
        Task { await self.loop() }
    }

    private func tick() {
        now = Date()
        if let q = quietUntil, q <= now { quietUntil = nil; UserDefaults.standard.removeObject(forKey: "quietUntil") }
        if Int(now.timeIntervalSince1970) % 5 == 0 { focusOn = Quiet.focusActive(); sharingOn = Quiet.screenSharing() }
    }

    private func loop() async {
        var wait: UInt64 = 1
        while true {
            if !paired { try? await Task.sleep(nanoseconds: 2_000_000_000); continue }
            do {
                try await loadAll()
                connected = true; serverError = nil; wait = 1
                try await api.events { j in Task { @MainActor in self.onEvent(j) } }
                connected = false
            } catch let e as APIFailure where e.unpaired {
                connected = false; unpair(local: true); serverError = L("This device is not paired.", "Zariadenie nie je spárované.")
            } catch {
                connected = false; serverError = (error as? APIFailure)?.errorDescription ?? L("The City server is not running", "Server Mesta nebeží")
            }
            try? await Task.sleep(nanoseconds: wait * 1_000_000_000); wait = min(wait * 2, 30)
        }
    }

    private func loadAll() async throws {
        let st = try await api.call("/api/state")
        var m: [String: Conv] = [:]
        for c in st["conversations"].array { let k = Conv(c); m[k.id] = k }
        convs = m
        readLimits(st["limits"])
        if let w = try? await api.call("/api/world") { readWorld(w) }
        if let r = try? await api.call("/api/workflows") { workflows = Dictionary(r["runs"].array.map { let x = WFRun($0); return (x.id, x) }, uniquingKeysWith: { a, _ in a }) }
        if let p = try? await api.call("/notch/api/presence") { serverVisibleUntil = p["visible"].bool ? (p["until"].double ?? 0) : 0 }
        for k in m.values where ["pending", "reply"].contains(k.status) { await fetchDetail(k.id) }
        // finished conversations of the last 12 h can still hold a launch card (run_in_new_session / run_in_claude_app does not wait)
        let recent = Date().timeIntervalSince1970 * 1000 - 12 * 3600e3
        for k in m.values where k.status == "done" && k.parent == nil && (k.changed ?? 0) > recent { await fetchDetail(k.id) }
        rebuild(announce: false)
    }

    private func readLimits(_ l: JSON) {
        if let p = l["h5"]["p"].int { h5 = (p, l["h5"]["reset"].double) }
    }

    private func readWorld(_ w: JSON) {
        setLanguage(w["language"].string)
        var f: [String: (name: String, team: [String: String], lead: String?)] = [:]
        func team(_ t: JSON) -> [String: String] { Dictionary(t.array.map { ($0["k"].str, clean($0["name"].str)) }, uniquingKeysWith: { a, _ in a }) }
        for b in w["buildings"].array { for p in b["floors"].array { f[p["id"].str] = (p["n"].string ?? p["title"].str, team(p["team"]), nil) } }
        for (id, key) in [("brain", "brain"), ("control-center", "controlCenter")] where !w[key].isNull {
            f[id] = (w[key]["n"].string ?? w[key]["title"].string ?? id, team(w[key]["team"]), nil)
        }
        for p in w["home"].array { f[p["id"].str] = (p["n"].str, [:], p["lead"]["name"].string.map(clean)) }
        floors = f
    }

    // City language (L10n.swift): the views redraw on the change; card headings are rebuilt in the new language
    private func setLanguage(_ l: String?) {
        guard L10n.set(l) else { return }
        objectWillChange.send(); rebuild(announce: false)
    }

    private func clean(_ s: String) -> String {
        s.unicodeScalars.filter { !($0.properties.isEmojiPresentation || $0.value >= 0x1F000) && $0.value != 0xFE0F && $0.value != 0x200D }.map(String.init).joined().trimmingCharacters(in: .whitespaces)
    }

    func floorName(_ id: String) -> String { floors[id]?.name ?? id.split(separator: "/").last.map(String.init) ?? id }
    func agentName(_ c: Conv) -> String {
        if c.agent == "lead" || c.agent.isEmpty { return floors[c.floor]?.lead ?? L("Lead", "Vedúci") }
        return floors[c.floor]?.team[c.agent] ?? c.agent
    }

    // MARK: events

    private func onEvent(_ e: JSON) {
        let kind = e["kind"].string ?? e["type"].str
        switch kind {
        case "conv":
            let k = Conv(e["conv"]), old = convs[k.id]
            convs[k.id] = k
            if ["pending", "reply"].contains(k.status) { scheduleFetch(k.id) }
            else if k.status == "done", k.parent == nil, old?.status != "done" || details[k.id] != nil { scheduleFetch(k.id) } // a launch card may stay after the turn
            else { details[k.id] = nil; rebuild(announce: true) }
            if k.status == "done", let o = old, o.status == "running" || o.status == "pending", k.parent == nil { announceDone(k) }
        case "message", "edit", "trimmed":
            let id = e["id"].str
            if let k = convs[id], ["pending", "reply"].contains(k.status) || details[id] != nil { scheduleFetch(id) }
        case "deleted":
            for id in e["ids"].array.compactMap(\.string) { convs[id] = nil; details[id] = nil }
            rebuild(announce: false)
        case "limits": readLimits(e["limits"])
        case "workflows":
            let floor = e["floor"].str
            workflows = workflows.filter { $0.value.floor != floor }
            for r in e["runs"].array { let x = WFRun(r); workflows[x.id] = x }
        case "presence": serverVisibleUntil = e["visible"].bool ? (e["until"].double ?? (Date().timeIntervalSince1970 * 1000 + 8000)) : 0
        case "team": Task { if let w = try? await api.call("/api/world") { readWorld(w) } }
        case "language": setLanguage(e["language"].string)
        default: break
        }
    }

    private func scheduleFetch(_ id: String) {
        refetch[id]?.cancel()
        refetch[id] = Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if Task.isCancelled { return }
            await fetchDetail(id); rebuild(announce: true)
        }
    }

    private func fetchDetail(_ id: String) async {
        guard let d = try? await api.call("/api/conversation?id=" + (id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id)) else { return }
        details[id] = d["messages"]
        if !d["conv"].isNull { let k = Conv(d["conv"]); convs[k.id] = k }
    }

    private static let proposalTypes: Set<String> = ["memory", "cap", "delegProposal", "delegGroup", "questions", "app", "newSession"]
    private static let launchTypes: Set<String> = ["newSession", "app"]   // started only by a click in the City (server.js onlyClick)
    private static func isPending(_ s: JSON) -> Bool {
        let t = s["type"].str
        if t == "approve" { return !s["resolved"].bool }
        if proposalTypes.contains(t) { return s["status"].str == "proposed" }
        if t == "hire" { return !s["cancelled"].bool && s["candidates"].array.contains { $0["status"].str == "proposed" } }
        return false
    }

    private func rebuild(announce: Bool) {
        var out: [Item] = []
        for k in convs.values {
            guard let msgs = details[k.id] else { continue }
            let list = msgs.array
            if k.status == "pending" {
                // a card above the user's newer message is stale (an interrupted tool call leaves it "proposed" on the server)
                let lastUser = list.lastIndex { $0["type"].str == "user" } ?? -1
                for (i, s) in list.enumerated() where i > lastUser && Self.isPending(s) { if let it = makeItem(k, s) { out.append(it) } }
            } else {
                // launch cards do not keep the conversation pending: show them until clicked in the City
                let lastUser = list.lastIndex { $0["type"].str == "user" } ?? -1
                let before = out.count
                for (i, s) in list.enumerated() where i > lastUser && Self.launchTypes.contains(s["type"].str) && Self.isPending(s) { if let it = makeItem(k, s) { out.append(it) } }
                if out.count == before && k.status != "reply" { details[k.id] = nil }   // nothing to show: do not keep (nor refetch) it
            }
            if k.status == "reply" {
                let last = list.last { $0["type"].str == "assistant" }?["text"].str ?? ""
                out.append(Item(id: k.id + ":reply", kind: .reply, conv: k, cardId: nil, heading: L("Waiting for your reply", "Čaká na odpoveď"),
                                why: snippet(last, 220), code: nil, since: date(k.changed)))
            }
        }
        out.sort { $0.since > $1.since }
        let done = items.filter { $0.kind == .done }
        let fresh = out.filter { !seen.contains($0.id) }
        for it in out { seen.insert(it.id) }
        items = out + done
        if let o = openItem, o.kind != .done, !out.contains(where: { $0.id == o.id }) { openItem = nil }
        if let o = houseBubble, o.kind != .done, !out.contains(where: { $0.id == o.id }) { houseBubble = nil }
        if announce, let first = fresh.first { show(first, for: 9) }
    }

    private func makeItem(_ k: Conv, _ s: JSON) -> Item? {
        let t = s["type"].str, cid = s["id"].string ?? s["i"].string ?? "?"
        let id = k.id + ":" + cid, since = date(s["time"].double ?? k.changed)
        switch t {
        case "approve":
            let restart = s["tool"].str == "mcp__agentic__restart_server"
            let content = s["content"].str
            let code = restart ? nil : (s["plan"].bool ? snippet(content, 300) : content.split(separator: "\n").prefix(6).joined(separator: "\n"))
            return Item(id: id, kind: restart ? .restart : .approve, conv: k, cardId: cid,
                        heading: restart ? L("Server restart", "Reštart servera") : s["plan"].bool ? L("Plan approval", "Schválenie plánu") : L("Tool approval", "Schválenie nástroja"),
                        why: [s["what"].str, restart ? s["reason"].str : s["where"].str].filter { !$0.isEmpty }.joined(separator: " · "),
                        code: (code?.isEmpty ?? true) ? nil : code, cardType: t, since: since)
        case "questions":
            let qs = s["questions"].array, q = qs.first ?? .null
            let single = qs.count == 1 && !q["more"].bool
            var it = Item(id: id, kind: .questions, conv: k, cardId: cid, heading: L("Question", "Otázka"),
                          why: q["question"].str + (qs.count > 1 ? " (+\(qs.count - 1))" : ""), code: nil, cardType: t, since: since)
            it.options = single ? q["options"].array.map { $0["t"].string ?? $0.str }.filter { !$0.isEmpty } : []
            it.multiQuestion = !single
            return it
        case "memory":
            let notes = s["target"].str == "notes"
            return Item(id: id, kind: .memory, conv: k, cardId: cid, heading: notes ? L("To notes", "Do poznámok") : L("New rule", "Nové pravidlo"),
                        why: snippet(s["text"].str, 240), code: s["path"].string ?? (notes ? nil : "CLAUDE.md"), cardType: t, since: since)
        case "hire":
            let names = s["candidates"].array.filter { $0["status"].str == "proposed" }.map { clean($0["name"].str) }
            return Item(id: id, kind: .hire, conv: k, cardId: cid, heading: L("New employee", "Nový zamestnanec"),
                        why: names.joined(separator: ", "), code: nil, cardType: t, since: since)
        case "delegProposal", "delegGroup":
            // who does what, model · effort (the group card has no title/reason, only tasks)
            let team = floors[k.floor]?.team ?? [:]
            func who(_ w: String) -> String { team[w] ?? w }
            let me = [s["model"].string, s["effort"].string].compactMap { $0 }.joined(separator: " · ")
            if t == "delegGroup" {
                let tasks = s["tasks"].array
                let lines = tasks.map { "\(who($0["who"].str)): \($0["title"].str)" }
                return Item(id: id, kind: .generic, conv: k, cardId: cid, heading: L("Delegation · \(tasks.count) tasks", "Delegovanie · \(tasks.count) úloh"),
                            why: me, code: lines.isEmpty ? nil : lines.joined(separator: "\n"), cardType: t, since: since)
            }
            return Item(id: id, kind: .generic, conv: k, cardId: cid, heading: L("Delegation", "Delegovanie"),
                        why: [who(s["who"].str) + ": " + s["title"].str, me].filter { !$0.isEmpty }.joined(separator: " · "),
                        code: snippet(s["assignment"].str, 300), cardType: t, since: since)
        default:
            let label = ["cap": L("Usage cap", "Strop spotreby"), "delegProposal": L("Delegation", "Delegovanie"), "delegGroup": L("Delegation", "Delegovanie"), "app": L("Task in the Claude app", "Úloha v Claude appke"), "newSession": L("New conversation", "Nová konverzácia")][t] ?? t
            let why = s["title"].string ?? s["reason"].string ?? s["assignment"].string ?? ""
            return Item(id: id, kind: .generic, conv: k, cardId: cid, heading: label, why: snippet(why, 200), code: nil, cardType: t, since: since)
        }
    }

    private func announceDone(_ k: Conv) {
        let last = details[k.id]?.array.last { $0["type"].str == "assistant" }?["text"].str ?? ""
        let it = Item(id: k.id + ":done:\(Int(Date().timeIntervalSince1970))", kind: .done, conv: k, cardId: nil, heading: L("Done", "Hotovo"),
                      why: last.isEmpty ? k.title : snippet(last, 160), code: nil, since: Date())
        if openItem == nil || openItem?.kind == .done { show(it, for: 4.5) }
    }

    private func date(_ ms: Double?) -> Date { ms.map { Date(timeIntervalSince1970: $0 / 1000) } ?? Date() }
    private func snippet(_ s: String, _ n: Int) -> String {
        let one = s.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
        return one.count > n ? "…" + one.suffix(n) : one
    }

    // MARK: notch timing

    func show(_ it: Item, for seconds: Double) {
        if houseAuto, !houseOver {
            houseBubble = it
            houseBubbleTask?.cancel()
            houseBubbleTask = Task {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
                if Task.isCancelled || houseHover { return }
                houseBubble = nil
            }
        }
        guard autoAllowed else { return }
        openItem = it
        scheduleCollapse(seconds)
    }

    func scheduleCollapse(_ seconds: Double) {
        collapseTask?.cancel()
        collapseTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
            if Task.isCancelled { return }
            if hovering { return }
            openItem = nil
        }
    }

    // Like Boring Notch: hover over the notch opens the panel after a short hold (with a haptic tick),
    // leaving closes it after 0.1 s. An event opened by itself (without hover) keeps its own timer.
    func setHover(_ h: Bool) {
        guard h != hovering else { return }
        hovering = h
        hoverTask?.cancel()
        if h {
            guard notchAllowed else { return }
            collapseTask?.cancel()
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
            guard openItem == nil, !hoverOpen else { return }
            hoverTask = Task {
                try? await Task.sleep(nanoseconds: 250_000_000)
                if Task.isCancelled || !hovering { return }
                hoverOpen = true
            }
        } else {
            hoverTask = Task {
                try? await Task.sleep(nanoseconds: 120_000_000)
                if Task.isCancelled || hovering { return }
                hoverOpen = false
                if openItem?.kind == .reply, NotchController.shared.typing { return }   // half-written reply stays
                openItem = nil
            }
        }
    }

    func backToOverview() { openItem = nil; hoverOpen = true }

    func flash(_ text: String) {
        openItem = nil; flashText = text
        Task { try? await Task.sleep(nanoseconds: 1_000_000_000); flashText = nil }
    }

    // MARK: actions

    func ensureSession() async throws {
        if api.sessionKey != nil, api.sessionValidTo > Date().timeIntervalSince1970 * 1000 { return }
        let ch = try await api.call("/notch/api/challenge", method: "POST", body: [:])
        guard let c64 = ch["challenge"].string, let data = Data(base64Encoded: c64) else { throw NotchError.message(L("The server sent no challenge", "Server neposlal výzvu")) }
        let sig = try await Task.detached { try Keys.sign(data, reason: L("approve agent steps in the City", "schváliť kroky agentov v Meste")) }.value
        let s = try await api.call("/notch/api/session", method: "POST", body: ["challenge": c64, "signature": sig.base64EncodedString()])
        api.sessionKey = s["session"].string; api.sessionValidTo = s["validTo"].double ?? 0
    }

    private func post(_ path: String, _ body: [String: Any]) async throws {
        try await ensureSession()
        do { try await api.call(path, method: "POST", body: body, withSession: true) }
        catch let e as APIFailure where e.locked {
            api.sessionKey = nil; try await ensureSession()
            try await api.call(path, method: "POST", body: body, withSession: true)
        }
        api.sessionValidTo = Date().timeIntervalSince1970 * 1000 + 30 * 60e3
    }

    enum Decision { case yes, no, answer(String), reply(String) }

    func decide(_ it: Item, _ d: Decision) {
        guard !busy.contains(it.id) else { return }
        busy.insert(it.id)
        Task {
            defer { busy.remove(it.id) }
            do {
                // decision endpoints, same as the mobile (public/mobile/app.js): approvals vs. other cards
                let permission = "/api/" + "permission", card = "/api/" + "card"
                switch (it.kind, d) {
                case (.approve, .yes), (.restart, .yes): try await post(permission, ["id": it.cardId ?? "", "decision": "allow"])
                case (.approve, .no), (.restart, .no): try await post(permission, ["id": it.cardId ?? "", "decision": "reject"])
                case (.questions, .answer(let a)): try await post(card, ["id": it.cardId ?? "", "yes": true, "answers": [a]])
                case (.hire, .yes): try await post(card, ["id": it.cardId ?? "", "yes": true, "who": "*"])
                case (.hire, .no): try await post(card, ["id": it.cardId ?? "", "yes": false, "who": "*"])
                case (_, .reply(let text)): try await post("/api/message", ["id": it.conv.id, "text": text])
                case (_, .yes): try await post(card, ["id": it.cardId ?? "", "yes": true])
                case (_, .no): try await post(card, ["id": it.cardId ?? "", "yes": false])
                default: return
                }
                items.removeAll { $0.id == it.id }
                if houseBubble?.id == it.id { houseBubble = nil }
                if case .no = d { if openItem?.id == it.id { openItem = nil } }
                else if case .reply = d { flash(L("Sent", "Odoslané")) } else { flash(it.kind == .restart ? L("Restarting", "Reštartuje sa") : L("Approved", "Schválené")) }
                if openItem?.id == it.id { openItem = nil }
            } catch {
                toast = error.localizedDescription
                Log.write("decide \(it.kind) \(it.id): \(error)")
                Task { try? await Task.sleep(nanoseconds: 4_000_000_000); toast = nil }
            }
        }
    }

    func dismissDone() { if openItem?.kind == .done { openItem = nil } }

    func openInCity(floor: String) {
        openItem = nil; hoverOpen = false
        Task { await CityLink.open(api: api, floor: floor, conv: nil) }
    }

    func openInCity(_ c: Conv?) {
        openItem = nil; hoverOpen = false
        Task { await CityLink.open(api: api, floor: c?.floor, conv: c?.id) }
    }

    func quietToggle() {
        if quietManual { quietUntil = nil; UserDefaults.standard.removeObject(forKey: "quietUntil") }
        else { quietUntil = Date().addingTimeInterval(3600); UserDefaults.standard.set(quietUntil, forKey: "quietUntil"); if !hovering { openItem = nil } }
    }

    private func macLocked() {
        guard api.sessionKey != nil else { return }
        Task { try? await api.call("/notch/api/lock", method: "POST", body: [:], withSession: true); api.sessionKey = nil; api.sessionValidTo = 0 }
    }

    // MARK: pairing

    func pair(code: String) {
        pairingError = nil
        Task {
            do {
                let key = try Keys.newKey()
                let name = (Host.current().localizedName ?? "Mac") + " · Notch"
                api.token = nil
                let r = try await api.call("/notch/api/pair/confirm", method: "POST",
                                           body: ["code": code.trimmingCharacters(in: .whitespaces), "name": name, "publicKey": key.publicKey.x963Representation.base64EncodedString()])
                guard let token = r["token"].string else { throw NotchError.message(L("The server returned no token", "Server nevrátil token")) }
                Keys.savePairing(token: token, key: key)
                api.token = token; paired = true
            } catch { pairingError = error.localizedDescription }
        }
    }

    func unpair(local: Bool = false) {
        Keys.forget(); api.token = nil; api.sessionKey = nil; paired = false; convs = [:]; items = []; details = [:]; openItem = nil
    }

    // MARK: login item

    var launchAtLogin: Bool {
        get { SMAppService.mainApp.status == .enabled }
        set {
            do { if newValue { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } }
            catch { toast = "Login Items: \(error.localizedDescription)" }
            objectWillChange.send()
        }
    }
}
