# Agentic Notch (macOS)

**English** · [Slovenčina](sk/NOTCH.md)

A small native macOS app for when the city is not on screen. It sits in the menu bar and in a strip around the notch: it shows what waits for you and which agents are working, and lets you approve agent cards (tools, plans, server restart, questions with one choice, notes, new employees, delegation) or send a short reply. Every approval is signed on your Mac and unlocked with Touch ID.

macOS only. On Linux and Windows the **Settings › Mac** category (with the Agentic Notch row) is hidden and the app is not needed.

## Requirements

- macOS 15 or newer on Apple silicon
- Swift 6 (Xcode, or the Command Line Tools: `xcode-select --install`)
- the city running on this Mac (`http://127.0.0.1:4747`)

## Build

```sh
cd native/notch
./build.sh          # builds native/notch/build/Agentic Notch.app
./build.sh --open   # builds and starts it
```

Copy `Agentic Notch.app` to `/Applications` if you like. The app is signed ad hoc. To keep the same signature across rebuilds (so the Keychain does not ask again after each build), create a self-signed code signing certificate named **Agentic Notch Local** in Keychain Access (Certificate Assistant › Create a Certificate, type Code Signing), or set `NOTCH_SIGN_IDENTITY` to the name of your own identity.

## Pair

1. In the city open **Settings › Mac › Agentic Notch** and click **Pair**. A 6-digit code appears, valid for 5 minutes.
2. Click the Agentic Notch icon in the menu bar, type the code and click **Pair**.
3. The first approval asks for Touch ID (or your Mac password). The unlocked session lasts until the Mac locks or after 30 minutes without use.

The device key is created in the Secure Enclave and never leaves the Mac; the server keeps only its public key (`data/notch.json`). Paired apps are listed under the row in Settings, where you can remove them.

## Use

- The strip around the notch shows how many cards wait and how many agents run. Hover over the notch to open the overview, click a card to decide.
- By default the notch stays quiet while the city is on screen; turn on **Pop up also while the City is open** in the menu to change that.
- **House instead of the notch:** menu › Settings › **Show: Notch / House / Both**. The house sits in the bottom-right corner (also on Macs without a notch and on an external display): its windows light up while agents run, it turns dark and opens its door when a card waits for you, and it hops when a conversation finishes. New cards pop up in a bubble above it; hover or click opens the overview. Hover shows two small buttons: minimise (a dot at the edge) and close. A closed house comes back from the menu or from the city: Settings › Mac › **Show the house** (the link `agentic-notch://house`).
- **Quiet for 1 h** silences it. With Focus on (needs Full Disk Access to detect) or while sharing your screen in Zoom, the menu shows only counts.
- **Open in the City** brings the city to the front at that conversation.
- The texts follow the city language (Settings › Appearance › Language / Jazyk).

Errors of actions are logged to `~/Library/Logs/AgenticNotch.log`.
