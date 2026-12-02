import AppKit
import Combine
import SwiftUI

// The house in the bottom-right corner (2026-12-01): a soft little building of the City, an alternative or addition to the notch
// (menu › Settings › Show: Notch / House / Both). Same Store as the notch: windows light up while agents run, it turns dark and
// opens its door when something waits for you, it hops when a conversation finishes. A new card pops up in a bubble above it,
// hover or click opens the overview (waiting + running). Minimise = a dot at the screen edge, close = hidden until the menu or
// the City (Settings › Mac › Show the house, link agentic-notch://house) shows it again.
// Cost: one small transparent panel; animations run only while working / waiting / done, the idle house is static.

@MainActor
final class HouseController {
    static let shared = HouseController()
    static let size = NSSize(width: 340, height: 600)
    private var panel: NotchPanel!
    private var bag = Set<AnyCancellable>()

    func start() {
        let p = NotchPanel(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isFloatingPanel = true
        p.level = .floating
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
        p.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        p.isMovable = false; p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
        p.becomesKeyOnlyIfNeeded = true
        let host = FirstClickHostingView(rootView: HouseRoot().environmentObject(Store.shared))
        host.frame = NSRect(origin: .zero, size: Self.size)
        p.contentView = host
        panel = p
        NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in self?.place() }.store(in: &bag)
        // @Published fires before the value is stored: read the store on the next run loop pass
        let s = Store.shared
        Publishers.CombineLatest4(s.$display, s.$houseClosed, s.$paired, s.$sharingOn)
            .receive(on: RunLoop.main).sink { [weak self] _ in self?.update() }.store(in: &bag)
        place()
    }

    private func place() {
        let vf = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame, s = Self.size
        panel.setFrame(NSRect(x: vf.maxX - s.width - 4, y: vf.minY + 4, width: s.width, height: s.height), display: true)
    }

    private func update() {
        if Store.shared.houseVisible { place(); panel.orderFrontRegardless() } else { panel.orderOut(nil) }
    }
}

enum HouseState { case idle, working, waiting, done }

struct HouseRoot: View {
    @EnvironmentObject var store: Store

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            Spacer(minLength: 0)
            if store.houseMini {
                mini.transition(.scale(scale: 0.4, anchor: .bottomTrailing).combined(with: .opacity))
            } else {
                Group {
                    if store.houseOver { HouseOverview().transition(.card) }
                    else if let it = store.houseCard { HouseBubble(item: it).id(it.id).transition(.card) }
                }
                .onHover { store.setHouseHover($0) }
                figure.transition(.scale(scale: 0.4, anchor: .bottomTrailing).combined(with: .opacity))
            }
        }
        .padding(.trailing, 14).padding(.bottom, 10)
        .frame(width: HouseController.size.width, height: HouseController.size.height, alignment: .bottomTrailing)
        .animation(.spring(response: 0.38, dampingFraction: 0.82), value: store.houseOver)
        .animation(.spring(response: 0.38, dampingFraction: 0.82), value: store.houseCard?.id)
        .animation(.spring(response: 0.42, dampingFraction: 0.8), value: store.houseMini)
    }

    private var figure: some View {
        HouseFigure(state: store.houseState, lit: store.houseState == .done ? 2 : min(store.runningCount, 2))
            .padding(.top, 14).padding(.leading, 30)   // room for the hover buttons
            .overlay(alignment: .topLeading) {
                if store.houseHover && !store.houseOver {
                    VStack(spacing: 5) {
                        tool("minus", L("Minimise", "Zbaliť")) { store.houseOver = false; store.houseBubble = nil; store.houseMini = true }
                        tool("xmark", L("Close (show it again from the menu or the City)", "Zavrieť (znova ho ukážeš z menu alebo z Mesta)")) { store.closeHouse() }
                    }.transition(.opacity)
                }
            }
            .contentShape(Rectangle())
            .onHover { store.setHouseHover($0) }
            .onTapGesture { store.houseBubble = nil; store.houseOver = true }
            .animation(.easeOut(duration: 0.15), value: store.houseHover)
            .help(L("Agentic Notch", "Agentic Notch"))
    }

    private func tool(_ icon: String, _ help: String, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            Image(systemName: icon).font(.system(size: 8, weight: .bold)).foregroundStyle(Color.primary.opacity(0.7))
                .frame(width: 18, height: 18)
                .background(Circle().fill(Color(nsColor: .windowBackgroundColor)))
                .overlay(Circle().stroke(Color.primary.opacity(0.12), lineWidth: 1))
                .shadow(color: .black.opacity(0.08), radius: 3, y: 1)
        }.buttonStyle(.plain).help(help)
    }

    // minimised: a soft dot at the edge, dark with a count when something waits, a small orange dot while agents run
    private var mini: some View {
        let n = store.waiting.count
        return Button { store.houseMini = false } label: {
            ZStack {
                Circle().fill(HouseFigure.fill(dark: n > 0)).frame(width: 20, height: 20)
                    .shadow(color: .black.opacity(0.14), radius: 4, y: 2)
                if n > 0 { Text("\(n)").font(.system(size: 10, weight: .semibold).monospacedDigit()).foregroundStyle(.white) }
            }
            .overlay(alignment: .topTrailing) { if store.runningCount > 0 && n == 0 { Dot().offset(x: 2, y: -2) } }
            .padding(6).contentShape(Rectangle())
        }.buttonStyle(.plain).help(L("Show the house", "Ukázať domček"))
    }
}

// The soft house (same geometry as the approved sketch: rounded roof square turned by 45°, body, two windows, door).
struct HouseFigure: View {
    let state: HouseState
    let lit: Int
    @State private var hops = 0

    static func fill(dark: Bool) -> RadialGradient {
        RadialGradient(colors: dark ? [Color(white: 0.33), Color(white: 0.13), Color(white: 0.07)]
                                    : [.white, Color(red: 0.925, green: 0.922, blue: 0.906), Color(red: 0.84, green: 0.827, blue: 0.8)],
                       center: UnitPoint(x: 0.3, y: 0.22), startRadius: 0, endRadius: 62)
    }
    private static let light = Color(red: 0.953, green: 0.835, blue: 0.541)

    var body: some View {
        let dark = state == .waiting
        ZStack {
            Ellipse().fill(.black.opacity(0.1)).frame(width: 62, height: 8).blur(radius: 2).position(x: 35, y: 76)
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Self.fill(dark: dark))
                    .frame(width: 43, height: 43).rotationEffect(.degrees(45)).position(x: 35, y: 26)
                RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Self.fill(dark: dark))
                    .frame(width: 58, height: 46).position(x: 35, y: 51)
            }
            .compositingGroup().shadow(color: .black.opacity(0.1), radius: 7, y: 5)
            window(on: lit >= 1, dark: dark).position(x: 25.5, y: 42)
            window(on: lit >= 2, dark: dark).modifier(Flicker(on: state == .working && lit >= 2)).position(x: 44.5, y: 42)
            UnevenRoundedRectangle(topLeadingRadius: 6, topTrailingRadius: 6, style: .continuous)
                .fill(dark ? Color.white : Color.black.opacity(0.1)).frame(width: 12, height: 16).position(x: 35, y: 66)
        }
        .frame(width: 70, height: 80)
        .animation(.easeInOut(duration: 0.35), value: dark)
        .animation(.easeInOut(duration: 0.35), value: lit)
        .modifier(Nudge(on: state == .waiting))
        .keyframeAnimator(initialValue: 0.0, trigger: hops) { c, y in c.offset(y: y) } keyframes: { _ in
            KeyframeTrack {
                CubicKeyframe(-12, duration: 0.22); CubicKeyframe(0, duration: 0.2)
                CubicKeyframe(-9, duration: 0.2); CubicKeyframe(0, duration: 0.2)
            }
        }
        .onChange(of: state) { _, s in if s == .done { hops += 1 } }
    }

    private func window(on: Bool, dark: Bool) -> some View {
        RoundedRectangle(cornerRadius: 3.5, style: .continuous)
            .fill(on ? Self.light : dark ? Color.white.opacity(0.12) : Color.black.opacity(0.07))
            .frame(width: 11, height: 10)
            .shadow(color: on ? Self.light.opacity(0.9) : .clear, radius: 4)
    }
}

// waiting for you: a short hop every 1.6 s
private struct Nudge: ViewModifier {
    let on: Bool
    func body(content: Content) -> some View {
        if on {
            content.phaseAnimator([0.0, 0.0, -5.0, 0.0]) { c, y in c.offset(y: y) } animation: { y in
                y == -5 ? .easeOut(duration: 0.16) : y == 0 ? .easeIn(duration: 0.4) : .linear(duration: 0.6)
            }
        } else { content }
    }
}

// working: the second window flickers like someone inside moves around
private struct Flicker: ViewModifier {
    let on: Bool
    func body(content: Content) -> some View {
        if on { content.phaseAnimator([1.0, 0.55]) { c, o in c.opacity(o) } animation: { _ in .easeInOut(duration: 0.5) } }
        else { content }
    }
}

// card above the house: light, rounded, a soft shadow
private struct HouseCard<C: View>: View {
    @ViewBuilder let content: C
    var body: some View {
        content
            .padding(10)
            .frame(width: 300, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(nsColor: .windowBackgroundColor)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.primary.opacity(0.08), lineWidth: 1))
            .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
    }
}

// a new card or a finished conversation, popped up by itself
struct HouseBubble: View {
    @EnvironmentObject var store: Store
    let item: Item
    var body: some View {
        HouseCard {
            if item.kind == .done {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Dot(color: .green)
                        Text(L("Done", "Hotovo")).font(.system(size: 12, weight: .semibold))
                        Text("· \(store.agentName(item.conv)) · \(store.floorName(item.conv.floor))").font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    if !item.why.isEmpty { Text(item.why).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(2) }
                }
                .contentShape(Rectangle())
                .onTapGesture { store.openInCity(item.conv) }
            } else {
                MenuItemRow(item: item)
            }
        }
    }
}

// hover / click: what waits for you and who is working
struct HouseOverview: View {
    @EnvironmentObject var store: Store
    var body: some View {
        HouseCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    SparkIcon(size: 12)
                    Text(L("City", "Mesto")).font(.system(size: 12, weight: .semibold))
                    Spacer()
                    Button { store.quietToggle() } label: { Image(systemName: store.quietManual ? "bell.slash" : "bell").font(.system(size: 11)) }
                        .buttonStyle(.plain).help(L("Quiet for 1 h", "Ticho na 1 h"))
                    Button { store.openInCity(nil) } label: { Image(systemName: "arrow.up.right.square").font(.system(size: 12)) }
                        .buttonStyle(.plain).help(L("Open the City", "Otvoriť Mesto"))
                }
                if !store.connected {
                    Text(store.serverError ?? L("Connecting to the City…", "Pripájam sa k Mestu…")).font(.system(size: 12)).foregroundStyle(.secondary)
                } else if store.waiting.isEmpty && store.runningCount == 0 {
                    Text(L("Nobody is working and nothing is waiting.", "Nikto nepracuje a nič nečaká.")).font(.system(size: 12)).foregroundStyle(.secondary)
                }
                if !store.waiting.isEmpty {
                    title(L("Waiting for you", "Čaká na teba"), store.waiting.count)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 8) { ForEach(store.waiting.prefix(6)) { MenuItemRow(item: $0) } }
                    }.frame(maxHeight: 300).fixedSize(horizontal: false, vertical: true)
                }
                if store.runningCount > 0 {
                    title(L("Running", "Beží"), store.runningCount)
                    ForEach(store.running.prefix(4)) { c in
                        Button { store.openInCity(c) } label: {
                            HStack(spacing: 7) {
                                Dot()
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("\(store.agentName(c)) · \(store.floorName(c.floor))").font(.system(size: 12, weight: .semibold)).lineLimit(1)
                                    Text(c.planStep ?? c.title).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer(minLength: 0)
                                Text(elapsed(c.start, now: store.now)).font(.system(size: 10).monospacedDigit()).foregroundStyle(.secondary)
                            }.padding(.vertical, 3).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    }
                    ForEach(store.runningWorkflows.prefix(2)) { w in
                        Button { store.openInCity(floor: w.floor) } label: { WFRow(w: w, dark: false) }.buttonStyle(.plain)
                    }
                }
                if let t = store.toast { Text(t).font(.system(size: 11)).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true) }
            }
        }
    }

    private func title(_ t: String, _ n: Int) -> some View {
        HStack(spacing: 5) {
            Text(t).font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).textCase(.uppercase)
            Text("\(n)").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
        }
    }
}

extension AnyTransition {
    static var card: AnyTransition {
        .asymmetric(insertion: .modifier(active: BlurFade(r: 6, o: 0, s: 0.96), identity: BlurFade(r: 0, o: 1, s: 1)),
                    removal: .opacity.animation(.easeIn(duration: 0.12)))
    }
}
