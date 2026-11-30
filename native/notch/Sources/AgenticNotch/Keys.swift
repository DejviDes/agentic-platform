import CryptoKit
import Foundation
import LocalAuthentication
import Security

// Device token and the Secure Enclave key live in the login Keychain (this Mac only). The private key never leaves
// the Secure Enclave: the Keychain holds only its encrypted blob (dataRepresentation), usable only on this Mac.
// Signing a session challenge requires Touch ID (or the Mac password) – the server verifies the signature.
enum Keys {
    private static let service = "dev.agentic-platform.notch"
    // services of earlier private builds (a different name and bundle id); migrate() moves their pairing once
    private static let legacyServices: [String] = [
    ]

    static func read(_ account: String, service: String = service) -> Data? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    @discardableResult static func write(_ account: String, _ data: Data) -> Bool {
        delete(account)
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecValueData as String: data,
                                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func delete(_ account: String, service: String = service) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(q as CFDictionary)
    }

    // the first read of the token runs the migration (Store and API read it while the app starts, before the app delegate)
    private static let migrated: Void = migrate()
    static var token: String? { _ = migrated; return read("token").flatMap { String(data: $0, encoding: .utf8) } }

    // New key for pairing: Touch ID / password needed for every signature (the session then lasts until the Mac locks or 30 min idle).
    static func newKey() throws -> SecureEnclave.P256.Signing.PrivateKey {
        var err: Unmanaged<CFError>?
        guard let ac = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &err) else {
            throw err!.takeRetainedValue() as Error
        }
        return try SecureEnclave.P256.Signing.PrivateKey(accessControl: ac)
    }

    static func savePairing(token: String, key: SecureEnclave.P256.Signing.PrivateKey) {
        write("token", Data(token.utf8)); write("seKey", key.dataRepresentation)
    }

    // Pairing from an older build: the items of the previous service (the app was renamed and got a new bundle id) are
    // re-created under the current service and signature, then the old ones are deleted. macOS may ask once for the login
    // keychain password (the old items belong to the old app); if the user declines, the app simply asks to pair again.
    // The Secure Enclave key itself is not bound to the app, its blob works under the new name too.
    private static func migrate() {
        guard read("token") == nil, let old = legacyServices.first(where: { read("token", service: $0) != nil }) else { return }
        for a in ["token", "seKey", "session"] {
            if let d = read(a, service: old) { write(a, d) }
            delete(a, service: old)
        }
    }

    static func forget() { delete("token"); delete("seKey"); delete("session") }

    // Signs the server challenge; macOS shows the Touch ID sheet with `reason`.
    static func sign(_ challenge: Data, reason: String) throws -> Data {
        guard let blob = read("seKey") else { throw NotchError.message(L("The device key is missing, pair the Notch again.", "Chýba kľúč zariadenia, spáruj Notch znova.")) }
        let ctx = LAContext(); ctx.localizedReason = reason
        let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob, authenticationContext: ctx)
        return try key.signature(for: challenge).derRepresentation
    }
}

enum NotchError: LocalizedError {
    case message(String)
    case http(Int, String)
    var errorDescription: String? {
        switch self { case .message(let m): return m; case .http(let c, let m): return m.isEmpty ? "HTTP \(c)" : m }
    }
}
