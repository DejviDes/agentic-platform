import AppKit
import SwiftUI

// Claude-like spark drawn with thin rays (no emoji, single color).
struct Spark: Shape {
    var rays = 8
    func path(in r: CGRect) -> Path {
        var p = Path(); let c = CGPoint(x: r.midX, y: r.midY), R = min(r.width, r.height) / 2
        for i in 0..<rays {
            let a = Double(i) / Double(rays) * .pi * 2 - .pi / 2, inner = R * 0.18, outer = R * (i % 2 == 0 ? 1 : 0.78)
            p.move(to: CGPoint(x: c.x + cos(a) * inner, y: c.y + sin(a) * inner))
            p.addLine(to: CGPoint(x: c.x + cos(a) * outer, y: c.y + sin(a) * outer))
        }
        return p
    }
}

struct SparkIcon: View {
    var size: CGFloat = 13
    var color: Color = .primary
    var body: some View { Spark().stroke(color, style: StrokeStyle(lineWidth: max(1.2, size / 9), lineCap: .round)).frame(width: size, height: size) }
}

enum MenuIcon {
    // template image for the menu bar
    static let image: NSImage = {
        let s = NSSize(width: 16, height: 16)
        let img = NSImage(size: s, flipped: false) { r in
            let p = NSBezierPath(); let c = NSPoint(x: r.midX, y: r.midY), R = 7.0
            for i in 0..<8 {
                let a = Double(i) / 8 * .pi * 2 - .pi / 2, outer = R * (i % 2 == 0 ? 1 : 0.78)
                p.move(to: NSPoint(x: c.x + cos(a) * 1.3, y: c.y + sin(a) * 1.3)); p.line(to: NSPoint(x: c.x + cos(a) * outer, y: c.y + sin(a) * outer))
            }
            p.lineWidth = 1.6; p.lineCapStyle = .round; NSColor.black.setStroke(); p.stroke(); return true
        }
        img.isTemplate = true; return img
    }()
}

func ago(_ d: Date, now: Date) -> String {
    let s = max(0, Int(now.timeIntervalSince(d)))
    if s < 60 { return L("\(s) s ago", "pred \(s) s") }
    if s < 3600 { return L("\(s / 60) min ago", "pred \(s / 60) min") }
    return L("\(s / 3600) h ago", "pred \(s / 3600) h")
}

func elapsed(_ startMs: Double?, now: Date) -> String {
    guard let st = startMs else { return "" }
    let s = max(0, Int(now.timeIntervalSince1970 - st / 1000))
    return s < 60 ? "\(s) s" : s < 3600 ? "\(s / 60) min" : "\(s / 3600) h \(s % 3600 / 60) min"
}

// Button styles. dark = inside the black notch (approve white filled, reject thin border);
// light = in the menu (approve black with white text, reject white with border), like .btn.ok / .btn.no.
struct PillButton: ButtonStyle {
    enum Kind { case ok, no }
    var kind: Kind
    var dark: Bool
    func makeBody(configuration c: Configuration) -> some View {
        let fill: Color = kind == .ok ? (dark ? .white : Color(nsColor: .labelColor)) : .clear
        let fg: Color = kind == .ok ? (dark ? .black : Color(nsColor: .windowBackgroundColor)) : (dark ? .white : .primary)
        return c.label.font(.system(size: 12, weight: .medium)).lineLimit(1)
            .padding(.horizontal, 11).padding(.vertical, 5)
            .foregroundStyle(fg)
            .background(RoundedRectangle(cornerRadius: 7).fill(fill))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(kind == .no ? (dark ? Color.white.opacity(0.35) : Color.primary.opacity(0.25)) : .clear, lineWidth: 1))
            .opacity(c.isPressed ? 0.7 : 1).contentShape(Rectangle())
    }
}

// Actions for one waiting item, shared by the notch strip and the menu.
struct ItemActions: View {
    @EnvironmentObject var store: Store
    let item: Item
    let dark: Bool
    @State private var reply = ""

    var body: some View {
        let busy = store.busy.contains(item.id)
        Group {
            switch item.kind {
            case .approve: pair(L("Approve", "Schváliť"), L("Reject", "Zamietnuť"))
            case .restart: pair(L("Restart", "Reštartovať"), L("Later", "Neskôr"))
            case .memory: pair(L("Add", "Doplniť"), L("No", "Nie"))
            case .hire: pair(L("Hire", "Prijať"), L("No", "Nie"))
            case .questions:
                FlowRow {
                    ForEach(item.options, id: \.self) { o in
                        Button(o) { store.decide(item, .answer(o)) }.buttonStyle(PillButton(kind: .ok, dark: dark))
                    }
                    Button(L("Something else, in the City", "Inak, v Meste")) { store.openInCity(item.conv) }.buttonStyle(PillButton(kind: .no, dark: dark))
                }
            case .reply:
                HStack(spacing: 6) {
                    TextField(L("Reply and press Enter", "Odpovedz a stlač Enter"), text: $reply)
                        .textFieldStyle(.plain).font(.system(size: 12))
                        .padding(.horizontal, 8).padding(.vertical, 5)
                        .foregroundStyle(dark ? .white : .primary)
                        .background(RoundedRectangle(cornerRadius: 7).fill(dark ? Color.white.opacity(0.1) : Color.primary.opacity(0.05)))
                        .overlay(RoundedRectangle(cornerRadius: 7).stroke(dark ? Color.white.opacity(0.25) : Color.primary.opacity(0.2), lineWidth: 1))
                        .onSubmit { send() }
                        .onChange(of: reply) { _, v in NotchController.shared.typing = !v.isEmpty }
                    Button(L("Send", "Odoslať")) { send() }.buttonStyle(PillButton(kind: .ok, dark: dark)).disabled(reply.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            case .generic:
                if ["cap", "delegProposal", "delegGroup"].contains(item.cardType) { pair(item.cardType == "cap" ? L("Continue", "Pokračovať") : L("Start", "Spustiť"), L("No", "Nie")) }
                else if ["newSession", "app"].contains(item.cardType) {
                    Button(L("Open in the City", "Otvoriť v Meste")) { store.openInCity(item.conv) }.buttonStyle(PillButton(kind: .ok, dark: dark))
                }
            case .done: EmptyView()
            }
        }
        .disabled(busy).opacity(busy ? 0.5 : 1)
    }

    private func send() {
        let t = reply.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return }
        store.decide(item, .reply(t)); reply = ""; NotchController.shared.typing = false
    }

    private func pair(_ yes: String, _ no: String) -> some View {
        HStack(spacing: 6) {
            Button(yes) { store.decide(item, .yes) }.buttonStyle(PillButton(kind: .ok, dark: dark))
            Button(no) { store.decide(item, .no) }.buttonStyle(PillButton(kind: .no, dark: dark))
        }
    }
}

// Simple wrapping row for question options.
struct FlowRow: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 400; var x: CGFloat = 0, y: CGFloat = 0, h: CGFloat = 0
        for s in subviews { let z = s.sizeThatFits(.unspecified); if x + z.width > w, x > 0 { x = 0; y += h + spacing; h = 0 }; x += z.width + spacing; h = max(h, z.height) }
        return CGSize(width: w, height: y + h)
    }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = b.minX, y = b.minY, h: CGFloat = 0
        for s in subviews { let z = s.sizeThatFits(.unspecified); if x + z.width > b.maxX, x > b.minX { x = b.minX; y += h + spacing; h = 0 }; s.place(at: CGPoint(x: x, y: y), proposal: .unspecified); x += z.width + spacing; h = max(h, z.height) }
    }
}

struct CodeBox: View {
    let text: String
    let dark: Bool
    var lines = 4
    var body: some View {
        Text(text).font(.system(size: 11, design: .monospaced)).lineLimit(lines).truncationMode(.tail)
            .foregroundStyle(dark ? Color.white.opacity(0.85) : .primary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 6).fill(dark ? Color.white.opacity(0.08) : Color.primary.opacity(0.05)))
            .textSelection(.enabled)
    }
}

struct Dot: View {
    var color: Color = .orange
    var body: some View { Circle().fill(color).frame(width: 6, height: 6) }
}

// ~/Library/Logs/AgenticNotch.log – errors of actions (for debugging without a console)
enum Log {
    static func write(_ s: String) {
        let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/AgenticNotch.log")
        let line = "\(Date().formatted(.iso8601)) \(s)\n"
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() }
        else { try? Data(line.utf8).write(to: url) }
    }
}
