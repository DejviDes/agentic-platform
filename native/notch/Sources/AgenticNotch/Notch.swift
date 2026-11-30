import AppKit
import Combine
import SwiftUI

// Same principle as Boring Notch (github.com/TheBoredTeam/boring.notch): a fixed-size transparent panel at the top edge,
// an always-present black shape exactly over the hardware notch (invisible, black on black) that catches hover via
// SwiftUI onHover and grows into the panel. No ignoresMouseEvents toggling: clicks on transparent pixels fall through
// to the menu bar. The hosting view accepts the first mouse click, so buttons work without activating the panel first.
final class NotchPanel: NSPanel {
    override var canBecomeKey: Bool { true }   // reply text field
    override var canBecomeMain: Bool { false }
}

final class FirstClickHostingView<V: View>: NSHostingView<V> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

struct Geometry {
    let screen: NSScreen
    let notchW: CGFloat
    let notchH: CGFloat
    var hasNotch: Bool { notchW > 0 }
    static func current() -> Geometry {
        let s = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens[0]
        var w: CGFloat = 0
        if let l = s.auxiliaryTopLeftArea, let r = s.auxiliaryTopRightArea { w = s.frame.width - l.width - r.width }
        let h = s.safeAreaInsets.top > 0 ? s.safeAreaInsets.top : NSStatusBar.system.thickness
        return Geometry(screen: s, notchW: w, notchH: h)
    }
}

@MainActor
final class NotchController {
    static let shared = NotchController()
    static let panelSize = NSSize(width: 760, height: 420)
    private var panel: NotchPanel!
    private var bag = Set<AnyCancellable>()
    let geo = GeoModel()
    var typing = false   // reply field has text → do not close on hover-out

    func start() {
        let p = NotchPanel(contentRect: NSRect(origin: .zero, size: Self.panelSize), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isFloatingPanel = true
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
        p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        p.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        p.isMovable = false; p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
        p.becomesKeyOnlyIfNeeded = true
        let host = FirstClickHostingView(rootView: NotchView().environmentObject(Store.shared).environmentObject(geo))
        host.frame = NSRect(origin: .zero, size: Self.panelSize)
        p.contentView = host
        panel = p
        NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in self?.geo.update(); self?.place() }.store(in: &bag)
        place()
        p.orderFrontRegardless()
    }

    private func place() {
        let f = geo.g.screen.frame, s = Self.panelSize
        panel.setFrame(NSRect(x: f.midX - s.width / 2, y: f.maxY - s.height, width: s.width, height: s.height), display: true)
    }

    func makeKey() { panel.makeKey() }
}

final class GeoModel: ObservableObject {
    @Published var g = Geometry.current()
    func update() { g = Geometry.current() }
}

// Flush with the top edge, concave "shoulders" at the top corners (grows out of the notch), rounded bottom.
struct NotchShape: Shape {
    var radius: CGFloat
    var ear: CGFloat
    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(radius, ear) }
        set { radius = newValue.first; ear = newValue.second }
    }
    func path(in r: CGRect) -> Path {
        let e = min(ear, r.width / 4), rad = max(0, min(radius, (r.height - e) / 2, (r.width - 2 * e) / 2))
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.minX + e, y: r.minY + e), control: CGPoint(x: r.minX + e, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + e, y: r.maxY - rad))
        p.addQuadCurve(to: CGPoint(x: r.minX + e + rad, y: r.maxY), control: CGPoint(x: r.minX + e, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - e - rad, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.maxX - e, y: r.maxY - rad), control: CGPoint(x: r.maxX - e, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - e, y: r.minY + e))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.maxX - e, y: r.minY))
        p.closeSubpath()
        return p
    }
}

struct NotchView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var geo: GeoModel
    private let wing: CGFloat = 96

    var body: some View {
        let mode = store.mode, g = geo.g
        let big = mode == .open || mode == .over
        let ear: CGFloat = big ? 14 : 6
        let nw = max(g.notchW, 160)
        let width: CGFloat = mode == .idle ? nw + 2 * ear
            : big ? max(560, nw + 2 * wing + 160) + 2 * ear
            : nw + 2 * wing + 2 * ear
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                switch mode {
                case .idle: Color.clear.frame(height: g.notchH)
                case .compact: compact(g).transition(.blurFade)
                case .flash: flash(g).transition(.blurFade)
                case .over: expanded(g) { overview }.transition(.blurFade)
                case .open: expanded(g) { if let it = store.openItem { detail(it).id(it.id).transition(.blurFade) } }.transition(.blurFade)
                }
            }
            .padding(.horizontal, ear)
            .frame(width: width, alignment: .top)
            .background(
                NotchShape(radius: big ? 24 : 10, ear: ear).fill(.black)
                    .shadow(color: .black.opacity(big ? 0.55 : 0), radius: big ? 14 : 0, y: 4)
                    .opacity(mode == .idle && !g.hasNotch ? 0 : 1)
            )
            .clipShape(NotchShape(radius: big ? 24 : 10, ear: ear))
            .contentShape(NotchShape(radius: big ? 24 : 10, ear: ear))
            .onHover { store.setHover($0) }
            .scaleEffect(store.hovering && mode == .compact ? 1.04 : 1, anchor: .top)
            Spacer(minLength: 0)
        }
        .frame(width: NotchController.panelSize.width, height: NotchController.panelSize.height, alignment: .top)
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .animation(big ? .spring(response: 0.42, dampingFraction: 0.8) : .spring(response: 0.45, dampingFraction: 1.0), value: mode)
        .animation(.spring(response: 0.36, dampingFraction: 0.84), value: store.openItem?.id)
        .animation(.interactiveSpring(response: 0.38, dampingFraction: 0.8), value: store.hovering)
    }

    // strip around the notch: a spark + N waiting on the left, an orange dot + N running on the right
    private func compact(_ g: Geometry) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 5) {
                SparkIcon(size: 12, color: .white).modifier(Pulse(on: !store.waiting.isEmpty))
                if !store.waiting.isEmpty { Text(L("\(store.waiting.count) waiting", "čaká \(store.waiting.count)")).font(.system(size: 11, weight: .medium)).contentTransition(.numericText()) }
                Spacer(minLength: 0)
            }.padding(.leading, 10).frame(width: wing)
            Color.clear.frame(width: max(g.notchW, 160))
            HStack(spacing: 5) {
                Spacer(minLength: 0)
                if store.runningCount > 0 {
                    Dot().modifier(Pulse(on: true))
                    Text(L("\(store.runningCount) running", "\(store.runningCount) \(bezia(store.runningCount))")).font(.system(size: 11, weight: .medium)).contentTransition(.numericText())
                }
            }.padding(.trailing, 10).frame(width: wing)
        }
        .frame(height: g.notchH)
    }

    private func flash(_ g: Geometry) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 5) { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).symbolEffect(.bounce, value: store.flashText); Spacer(minLength: 0) }.padding(.leading, 10).frame(width: wing)
            Color.clear.frame(width: max(g.notchW, 160))
            HStack { Spacer(minLength: 0); Text(store.flashText ?? "").font(.system(size: 11, weight: .medium)) }.padding(.trailing, 10).frame(width: wing)
        }
        .frame(height: g.notchH)
    }

    // header row next to the notch (like Boring Notch): spark + "City" left, quick buttons right
    private func expanded<C: View>(_ g: Geometry, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                if store.mode == .open, store.openItem?.kind != .done {
                    Button { store.backToOverview() } label: { Image(systemName: "chevron.left").font(.system(size: 11, weight: .semibold)) }.buttonStyle(IconHover())
                }
                SparkIcon(size: 12, color: .white)
                Text(L("City", "Mesto")).font(.system(size: 12, weight: .semibold))
                Spacer(minLength: 0)
                Color.clear.frame(width: max(g.notchW, 160))
                Spacer(minLength: 0)
                Button { store.quietToggle() } label: { Image(systemName: store.quietManual ? "bell.slash" : "bell").font(.system(size: 11)) }.buttonStyle(IconHover()).help(L("Quiet for 1 h", "Ticho na 1 h"))
                Button { store.openInCity(nil) } label: { Image(systemName: "arrow.up.right.square").font(.system(size: 12)) }.buttonStyle(IconHover()).help(L("Open the City", "Otvoriť Mesto"))
            }
            .padding(.horizontal, 14).frame(height: g.notchH)
            content().padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 14)
        }
    }

    // Slovak plural of "is running" (2 to 4 = bežia)
    private func bezia(_ n: Int) -> String { (2...4).contains(n) ? "bežia" : "beží" }

    // over: two columns – waiting (left), running + 5 h usage (right)
    private var overview: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                label(L("WAITING FOR YOU", "ČAKÁ NA TEBA"), store.waiting.count)
                if store.waiting.isEmpty {
                    Text(L("Nothing is waiting.", "Nič nečaká.")).font(.system(size: 12)).foregroundStyle(.white.opacity(0.5)).padding(.vertical, 4)
                }
                ForEach(store.waiting.prefix(4)) { it in
                    Button { store.openItem = it; NotchController.shared.makeKey() } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(store.agentName(it.conv)).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                                Text(it.heading).font(.system(size: 11)).foregroundStyle(.white.opacity(0.55)).lineLimit(1)
                                Spacer(minLength: 0)
                                Text(ago(it.since, now: store.now)).font(.system(size: 10).monospacedDigit()).foregroundStyle(.white.opacity(0.4))
                            }
                            Text(it.why).font(.system(size: 11.5)).foregroundStyle(.white.opacity(0.8)).lineLimit(1)
                        }.padding(.vertical, 5).padding(.horizontal, 8).contentShape(Rectangle())
                    }.buttonStyle(RowHover())
                }
            }.frame(maxWidth: .infinity, alignment: .leading)

            Rectangle().fill(.white.opacity(0.1)).frame(width: 1)

            VStack(alignment: .leading, spacing: 4) {
                label(L("RUNNING", "BEŽÍ"), store.runningCount)
                if store.runningCount == 0 {
                    Text(L("Nobody is working.", "Nikto nepracuje.")).font(.system(size: 12)).foregroundStyle(.white.opacity(0.5)).padding(.vertical, 4)
                }
                ForEach(store.running.prefix(max(1, 4 - store.runningWorkflows.count))) { c in
                    Button { store.openInCity(c) } label: {
                        HStack(spacing: 7) {
                            Dot().modifier(Pulse(on: true))
                            VStack(alignment: .leading, spacing: 1) {
                                Text("\(store.agentName(c)) · \(store.floorName(c.floor))").font(.system(size: 12, weight: .semibold)).lineLimit(1)
                                Text((c.planStep ?? c.title) + (store.team(of: c) > 0 ? L(" · +\(store.team(of: c)) in the team", " · +\(store.team(of: c)) v tíme") : "")).font(.system(size: 11)).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                            Text(elapsed(c.start, now: store.now)).font(.system(size: 10).monospacedDigit()).foregroundStyle(.white.opacity(0.4))
                        }.padding(.vertical, 5).padding(.horizontal, 8).contentShape(Rectangle())
                    }.buttonStyle(RowHover())
                }
                ForEach(store.runningWorkflows.prefix(3)) { w in
                    Button { store.openInCity(floor: w.floor) } label: { WFRow(w: w, dark: true) }.buttonStyle(RowHover())
                }
                if let h = store.h5 {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(L("5 h window", "5 h okno")).font(.system(size: 10.5)).foregroundStyle(.white.opacity(0.5))
                            Spacer()
                            Text("\(h.p) %").font(.system(size: 10.5).monospacedDigit()).foregroundStyle(.white.opacity(0.7))
                        }
                        GeometryReader { gg in
                            ZStack(alignment: .leading) {
                                Capsule().fill(.white.opacity(0.12))
                                Capsule().fill(.white.opacity(0.8)).frame(width: gg.size.width * CGFloat(min(100, max(0, h.p))) / 100)
                            }
                        }.frame(height: 3)
                    }.padding(.horizontal, 8).padding(.top, 8)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func label(_ t: String, _ n: Int) -> some View {
        HStack(spacing: 5) {
            Text(t).font(.system(size: 10, weight: .semibold)).foregroundStyle(.white.opacity(0.45))
            if n > 0 { Text("\(n)").font(.system(size: 10, weight: .semibold)).foregroundStyle(.white.opacity(0.45)) }
        }.padding(.horizontal, 8)
    }

    // open: one event
    private func detail(_ it: Item) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Text(store.agentName(it.conv)).font(.system(size: 13, weight: .semibold))
                Text("\(store.floorName(it.conv.floor)) · \(it.conv.title)").font(.system(size: 12)).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
                Spacer(minLength: 8)
                Text("\(it.heading) · \(ago(it.since, now: store.now))").font(.system(size: 11)).foregroundStyle(.white.opacity(0.5)).lineLimit(1)
            }
            if !it.why.isEmpty { Text(it.why).font(.system(size: 12.5)).foregroundStyle(.white.opacity(0.92)).lineLimit(3).fixedSize(horizontal: false, vertical: true) }
            if let c = it.code { CodeBox(text: c, dark: true, lines: it.cardType == "delegGroup" ? 7 : 4) }
            HStack(alignment: .center) {
                ItemActions(item: it, dark: true)
                Spacer(minLength: 8)
                Button { store.openInCity(it.conv) } label: {
                    HStack(spacing: 3) { Text(L("Open in the City", "Otvoriť v Meste")); Image(systemName: "arrow.up.right") }.font(.system(size: 11)).foregroundStyle(.white.opacity(0.7))
                }.buttonStyle(.plain)
            }
            if let t = store.toast { Text(t).font(.system(size: 11)).foregroundStyle(Color(red: 1, green: 0.45, blue: 0.4)).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

extension AnyTransition {
    // content appears slightly after the shape starts growing, with a soft blur (like Boring Notch's blurReplace)
    static var blurFade: AnyTransition {
        .asymmetric(
            insertion: .modifier(active: BlurFade(r: 8, o: 0, s: 0.96), identity: BlurFade(r: 0, o: 1, s: 1)).animation(.easeOut(duration: 0.26).delay(0.07)),
            removal: .modifier(active: BlurFade(r: 6, o: 0, s: 0.98), identity: BlurFade(r: 0, o: 1, s: 1)).animation(.easeIn(duration: 0.12)))
    }
}

struct BlurFade: ViewModifier {
    var r: CGFloat; var o: Double; var s: CGFloat
    func body(content: Content) -> some View { content.blur(radius: r).opacity(o).scaleEffect(s, anchor: .top) }
}

// gentle breathing of the spark / running dot
struct Pulse: ViewModifier {
    var on: Bool
    @State private var phase = false
    func body(content: Content) -> some View {
        content.opacity(on && phase ? 0.45 : 1)
            .animation(on ? .easeInOut(duration: 1.1).repeatForever(autoreverses: true) : .default, value: phase)
            .onAppear { phase = on }
            .onChange(of: on) { _, v in phase = v }
    }
}

struct RowHover: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View { RowHoverBody(c: c) }
    private struct RowHoverBody: View {
        let c: ButtonStyleConfiguration
        @State private var over = false
        var body: some View {
            c.label.background(RoundedRectangle(cornerRadius: 8).fill(.white.opacity(c.isPressed ? 0.14 : over ? 0.08 : 0)))
                .onHover { over = $0 }.animation(.easeOut(duration: 0.12), value: over)
        }
    }
}

struct IconHover: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View { IconBody(c: c) }
    private struct IconBody: View {
        let c: ButtonStyleConfiguration
        @State private var over = false
        var body: some View {
            c.label.foregroundStyle(.white.opacity(over ? 1 : 0.7)).frame(width: 22, height: 22)
                .background(Circle().fill(.white.opacity(c.isPressed ? 0.18 : over ? 0.1 : 0)))
                .onHover { over = $0 }.animation(.easeOut(duration: 0.12), value: over)
        }
    }
}

// workflow run row: name · floor, current phase and agents done/started, elapsed, % of the 5 h window
struct WFRow: View {
    @EnvironmentObject var store: Store
    let w: WFRun
    let dark: Bool
    var body: some View {
        let sub: Color = dark ? .white.opacity(0.6) : .secondary
        HStack(spacing: 7) {
            Image(systemName: "point.3.connected.trianglepath.dotted").font(.system(size: 10)).foregroundStyle(Color.orange)
            VStack(alignment: .leading, spacing: 1) {
                Text("\(w.name) · \(store.floorName(w.floor))").font(.system(size: 12, weight: .semibold)).lineLimit(1)
                Text([w.phase, L("\(w.done)/\(w.started) agents", "\(w.done)/\(w.started) agentov"), w.runningAgents > 0 ? L("\(w.runningAgents) running", "\(w.runningAgents) beží") : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 11)).foregroundStyle(sub).lineLimit(1)
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 1) {
                Text(elapsed(w.start, now: store.now)).font(.system(size: 10).monospacedDigit()).foregroundStyle(dark ? .white.opacity(0.4) : .secondary)
                if w.pct > 0 { Text(String(format: "%.1f %%", w.pct)).font(.system(size: 10).monospacedDigit()).foregroundStyle(dark ? .white.opacity(0.4) : .secondary) }
            }
        }.padding(.vertical, 5).padding(.horizontal, 8).contentShape(Rectangle())
    }
}
