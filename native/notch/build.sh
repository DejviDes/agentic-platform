#!/bin/zsh
# Builds "Agentic Notch.app" into native/notch/build/ (release, Apple silicon). macOS only. Usage: ./build.sh [--open]
# Signing: the code signing identity named in NOTCH_SIGN_IDENTITY (default "Agentic Notch Local", a self-signed certificate
# made in Keychain Access) keeps the same signature across rebuilds, so the Keychain does not ask again after every build.
# Without it the app is signed ad hoc, which works too.
set -euo pipefail
cd "${0:A:h}"
[[ "$(uname)" == "Darwin" ]] || { echo "Agentic Notch builds only on macOS." >&2; exit 1; }
[[ -d /Applications/Xcode.app ]] && export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
swift build -c release --arch arm64
APP="build/Agentic Notch.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
BIN="$(swift build -c release --arch arm64 --show-bin-path)"
cp "$BIN/AgenticNotch" "$APP/Contents/MacOS/AgenticNotch"
cp Info.plist "$APP/Contents/Info.plist"
ID="${NOTCH_SIGN_IDENTITY:-Agentic Notch Local}"; security find-identity -p codesigning | grep -qF "\"$ID\"" || ID="-"
codesign --force --sign "$ID" --options runtime "$APP"
echo "OK: $PWD/$APP (signature: $ID)"
if [[ "${1:-}" == "--open" ]]; then pkill -x AgenticNotch 2>/dev/null || true; sleep 0.5; open "$APP"; fi
