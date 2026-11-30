import Foundation

// Texts follow the City language (world.json `language`, sent by the server in /api/world and in the `language` event):
// English by default, Slovak when the City is in Slovak. The last known language is kept in UserDefaults, so the pairing
// screen (shown before the first connection) already matches it.
enum L10n {
    static var sk = UserDefaults.standard.string(forKey: "language") == "sk"

    // returns true when the language changed (the store then republishes so the views redraw)
    @discardableResult static func set(_ language: String?) -> Bool {
        guard let language, language == "en" || language == "sk" else { return false }
        let v = language == "sk"
        guard v != sk else { return false }
        sk = v; UserDefaults.standard.set(language, forKey: "language")
        return true
    }
}

// L("English", "Slovenčina"): the text in the current City language
func L(_ en: String, _ sk: String) -> String { L10n.sk ? sk : en }
