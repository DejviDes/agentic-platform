import SwiftUI

struct MenuLabel: View {
    @EnvironmentObject var store: Store
    var body: some View {
        let n = store.waiting.count
        HStack(spacing: 3) {
            Image(nsImage: MenuIcon.image)
            if n > 0 { Text("\(n)").monospacedDigit() }
        }
    }
}

struct MenuView: View {
    @EnvironmentObject var store: Store
    @State private var code = ""
    @State private var settings = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            if !store.paired { pairing } else {
                if store.privateMode { privateSummary } else {
                    waitingSection
                    runningSection
                }
                usage
            }
            if let t = store.toast { Text(t).font(.system(size: 11)).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true) }
            Divider()
            footer
        }
        .padding(12).frame(width: 360)
        .fixedSize(horizontal: false, vertical: true)
        .background(WindowFit())
    }

    private var header: some View {
        HStack(spacing: 7) {
            SparkIcon(size: 14)
            Text(L("City", "Mesto")).font(.system(size: 13, weight: .semibold))
            Spacer()
            Dot(color: store.connected ? .green : (store.paired ? .red : .secondary))
            Text(store.connected ? L("Server running", "Server beží") : store.paired ? (store.serverError ?? L("Connecting…", "Pripájam…")) : L("Not paired", "Nespárované"))
                .font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
        }
    }

    private var pairing: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(L("In the City open Settings › Mac › Agentic Notch, click Pair and enter the code here.", "V Meste otvor Nastavenia › Mac › Agentic Notch, klikni Spárovať a sem zadaj kód.")).font(.system(size: 12)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                TextField(L("Code (6 digits)", "Kód (6 číslic)"), text: $code).textFieldStyle(.roundedBorder).font(.system(size: 13, design: .monospaced)).onSubmit { store.pair(code: code) }
                Button(L("Pair", "Spárovať")) { store.pair(code: code) }.buttonStyle(PillButton(kind: .ok, dark: false)).disabled(code.count < 6)
            }
            if let e = store.pairingError { Text(e).font(.system(size: 11)).foregroundStyle(.red) }
        }
    }

    private var privateSummary: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(L("Waiting for you \(store.waiting.count) · Running \(store.runningCount)", "Čaká na teba \(store.waiting.count) · Beží \(store.runningCount)")).font(.system(size: 13, weight: .medium))
            Text(store.sharingOn ? L("You are sharing your screen, details are hidden.", "Zdieľaš obrazovku, detaily sú skryté.") : L("Focus is on, details are hidden.", "Focus je zapnutý, detaily sú skryté.")).font(.system(size: 11)).foregroundStyle(.secondary)
        }
    }

    private var waitingSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionTitle(L("Waiting for you", "Čaká na teba"), store.waiting.count)
            if store.waiting.isEmpty { Text(L("Nothing is waiting.", "Nič nečaká.")).font(.system(size: 12)).foregroundStyle(.secondary) } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) { ForEach(store.waiting) { MenuItemRow(item: $0) } }
                }.frame(maxHeight: 380).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var runningSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            sectionTitle(L("Running", "Beží"), store.runningCount)
            ForEach(store.runningWorkflows) { w in
                Button { store.openInCity(floor: w.floor) } label: { WFRow(w: w, dark: false) }.buttonStyle(.plain)
            }
            ForEach(store.running.prefix(8)) { c in
                Button { store.openInCity(c) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Dot().alignmentGuide(.firstTextBaseline) { $0[.bottom] }
                        VStack(alignment: .leading, spacing: 1) {
                            Text("\(store.agentName(c)) · \(store.floorName(c.floor))").font(.system(size: 12, weight: .medium)).lineLimit(1)
                            Text((c.planStep ?? c.title) + (store.team(of: c) > 0 ? L(" · +\(store.team(of: c)) in the team", " · +\(store.team(of: c)) v tíme") : "")).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer()
                        Text(elapsed(c.start, now: store.now)).font(.system(size: 11).monospacedDigit()).foregroundStyle(.secondary)
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder private var usage: some View {
        if let h = store.h5 {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(L("5 h window usage", "Spotreba 5 h okna")).font(.system(size: 11)).foregroundStyle(.secondary)
                    Spacer()
                    Text("\(h.p) %" + (h.reset.map { L(" · until ", " · do ") + Date(timeIntervalSince1970: $0 / 1000).formatted(date: .omitted, time: .shortened) } ?? ""))
                        .font(.system(size: 11).monospacedDigit()).foregroundStyle(.secondary)
                }
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.primary.opacity(0.08))
                        Capsule().fill(Color.primary.opacity(0.7)).frame(width: g.size.width * CGFloat(min(100, max(0, h.p))) / 100)
                    }
                }.frame(height: 4)
            }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Button(L("Open the City", "Otvoriť Mesto")) { store.openInCity(nil) }.buttonStyle(PillButton(kind: .no, dark: false))
                Button(store.quietManual ? L("End quiet", "Zrušiť ticho") : L("Quiet for 1 h", "Ticho na 1 h")) { store.quietToggle() }.buttonStyle(PillButton(kind: .no, dark: false))
                Spacer()
                Button { settings.toggle() } label: { Image(systemName: "gearshape").font(.system(size: 13)) }.buttonStyle(.plain).help(L("Settings", "Nastavenia"))
            }
            if store.quietManual, let q = store.quietUntil { Text(L("Quiet until ", "Ticho do ") + q.formatted(date: .omitted, time: .shortened)).font(.system(size: 11)).foregroundStyle(.secondary) }
            if settings {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text(L("Show", "Zobraziť")).font(.system(size: 12))
                        Spacer()
                        ForEach([(Store.Display.notch, L("Notch", "Notch")), (.house, L("House", "Domček")), (.both, L("Both", "Oboje"))], id: \.0) { d, t in
                            Button(t) { store.display = d; if d != .notch { store.houseClosed = false } }
                                .buttonStyle(PillButton(kind: store.display == d ? .ok : .no, dark: false))
                        }
                    }
                    if store.houseOn && (store.houseClosed || store.houseMini) {
                        Button(L("Show the house", "Ukázať domček")) { store.showHouse() }.buttonStyle(PillButton(kind: .no, dark: false))
                    }
                    Toggle(L("Pop up also while the City is open", "Vyskakovať aj pri otvorenom Meste"), isOn: $store.notchAlways).font(.system(size: 12))
                    Toggle(L("Launch at login", "Spustiť pri prihlásení"), isOn: Binding(get: { store.launchAtLogin }, set: { store.launchAtLogin = $0 })).font(.system(size: 12))
                    HStack {
                        if store.paired { Button(L("Unpair", "Odpárovať")) { store.unpair() }.buttonStyle(PillButton(kind: .no, dark: false)) }
                        Spacer()
                        Button(L("Quit", "Ukončiť")) { NSApp.terminate(nil) }.buttonStyle(PillButton(kind: .no, dark: false))
                    }
                }.padding(.top, 2)
            }
        }
    }

    private func sectionTitle(_ t: String, _ n: Int) -> some View {
        HStack(spacing: 5) {
            Text(t).font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).textCase(.uppercase)
            if n > 0 { Text("\(n)").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary) }
        }
    }
}

struct MenuItemRow: View {
    @EnvironmentObject var store: Store
    let item: Item
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                SparkIcon(size: 11)
                Text(store.agentName(item.conv)).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                Text("· \(store.floorName(item.conv.floor))").font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                Spacer()
                Button { store.openInCity(item.conv) } label: { Image(systemName: "arrow.up.right").font(.system(size: 11)) }.buttonStyle(.plain).help(L("Open in the City", "Otvoriť v Meste"))
            }
            Text("\(item.heading) · \(ago(item.since, now: store.now))").font(.system(size: 11)).foregroundStyle(.secondary)
            if !item.why.isEmpty { Text(item.why).font(.system(size: 12)).lineLimit(3).fixedSize(horizontal: false, vertical: true) }
            if let c = item.code { CodeBox(text: c, dark: false, lines: item.cardType == "delegGroup" ? 7 : 3) }
            ItemActions(item: item, dark: false)
        }
        .padding(9)
        .background(RoundedRectangle(cornerRadius: 9).fill(Color.primary.opacity(0.04)))
    }
}

/// MenuBarExtra(.window) grows with its content but never shrinks back, so the panel stays tall with the content
/// centred in it. This keeps the window at the content's fitting size, with its top edge under the menu bar.
struct WindowFit: NSViewRepresentable {
    final class Probe: NSView {
        private var pending = false
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); schedule() }
        override func layout() { super.layout(); schedule() }
        private func schedule() {
            guard !pending else { return }
            pending = true
            DispatchQueue.main.async { [weak self] in self?.pending = false; self?.fit() }
        }
        private func fit() {
            guard let w = window, let content = w.contentView else { return }
            let h = ceil(content.fittingSize.height)
            guard h > 0, abs(w.contentLayoutRect.height - h) > 0.5 else { return }
            var f = w.frame
            let chrome = f.height - w.contentLayoutRect.height
            let top = f.maxY
            f.size.height = h + chrome
            f.origin.y = top - f.size.height
            w.setFrame(f, display: true)
        }
    }
    func makeNSView(context: Context) -> NSView { Probe() }
    func updateNSView(_ v: NSView, context: Context) { v.needsLayout = true }
}
