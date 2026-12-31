// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import SwiftUI
import UIKit

/// An invisible text field that hands every key to the Mac. It keeps nothing.
struct KeyboardCapture: UIViewRepresentable {
    let session: RemoteSession
    let active: Bool
    let ended: () -> Void

    func makeUIView(context: Context) -> CaptureTextField {
        let field = CaptureTextField()
        field.tintColor = .clear
        field.backgroundColor = .clear
        field.keyboardAppearance = .dark
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.spellCheckingType = .no
        field.smartQuotesType = .no
        field.smartDashesType = .no
        field.smartInsertDeleteType = .no
        field.inlinePredictionType = .no
        field.textContentType = nil
        field.accessibilityLabel = "Tippen auf dem Mac"
        field.accessibilityIdentifier = "remoteTyping"
        field.inputAssistantItem.leadingBarButtonGroups = []
        field.inputAssistantItem.trailingBarButtonGroups = []
        field.onText = { [session] in session.type($0) }
        field.onDelete = { [session] in session.key(RemoteKey.backspace) }
        field.onReturn = { [session] in session.key(RemoteKey.returnKey) }
        field.onHardwareKey = { [session] in session.key($1, with: $0) }
        field.onEnd = ended
        field.installInputBridge()
        field.setKeyboardActive(active)
        return field
    }

    func updateUIView(_ field: CaptureTextField, context: Context) { field.setKeyboardActive(active) }
}

/// Keys from an attached keyboard that do not arrive as plain text.
enum HardwareKey {
    static func translate(_ key: UIKey) -> ([RemoteModifier], UInt32)? {
        translate(
            code: key.keyCode,
            flags: key.modifierFlags,
            characters: key.charactersIgnoringModifiers
        )
    }

    static func translate(
        code: UIKeyboardHIDUsage,
        flags: UIKeyModifierFlags,
        characters: String
    ) -> ([RemoteModifier], UInt32)? {
        var held: [RemoteModifier] = []
        if flags.contains(.command) { held.append(.command) }
        if flags.contains(.alternate) { held.append(.option) }
        if flags.contains(.control) { held.append(.control) }
        if flags.contains(.shift) { held.append(.shift) }

        if let special = special[code] { return (held, special) }
        // Option alone types accented characters, which arrive as text.
        guard flags.contains(.command) || flags.contains(.control),
              let scalar = characters.lowercased().unicodeScalars.first,
              characters.unicodeScalars.count == 1 else { return nil }
        return (held, RemoteKey.character(scalar))
    }

    static func isArrow(_ k: UInt32) -> Bool { (RemoteKey.left...RemoteKey.down).contains(k) }

    private static let special: [UIKeyboardHIDUsage: UInt32] = {
        var keys: [UIKeyboardHIDUsage: UInt32] = [
            .keyboardEscape: RemoteKey.escape,
            .keyboardTab: RemoteKey.tab,
            .keyboardLeftArrow: RemoteKey.left,
            .keyboardRightArrow: RemoteKey.right,
            .keyboardUpArrow: RemoteKey.up,
            .keyboardDownArrow: RemoteKey.down,
            .keyboardHome: RemoteKey.home,
            .keyboardEnd: RemoteKey.end,
            .keyboardPageUp: RemoteKey.pageUp,
            .keyboardPageDown: RemoteKey.pageDown,
            .keyboardDeleteForward: RemoteKey.forwardDelete
        ]
        for number in 1...12 {
            if let code = UIKeyboardHIDUsage(rawValue: UIKeyboardHIDUsage.keyboardF1.rawValue + number - 1) {
                keys[code] = RemoteKey.function(UInt32(number))
            }
        }
        return keys
    }()
}

/// The return key never reaches `insertText`: a text field asks its delegate instead.
private final class ReturnKeyRelay: NSObject, UITextFieldDelegate {
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        (textField as? CaptureTextField)?.onReturn?()
        return false
    }
}

final class CaptureTextField: UITextField {
    var onText: ((String) -> Void)?
    var onDelete: (() -> Void)?
    var onReturn: (() -> Void)?
    var onHardwareKey: (([RemoteModifier], UInt32) -> Void)?
    /// The keyboard went by the system's own key (iPad).
    var onEnd: (() -> Void)?
    private let returnKeyRelay = ReturnKeyRelay()
    private var isFlushingBufferedText = false
    private var keyboardRequested = false
    private var activationAttempt = 0

    func setKeyboardActive(_ active: Bool) {
        keyboardRequested = active

        guard active else {
            activationAttempt += 1
            if isFirstResponder {
                resignFirstResponder()
            }
            return
        }

        requestKeyboardWhenReady()
    }

    override func resignFirstResponder() -> Bool {
        letGo()
        let went = super.resignFirstResponder()
        if went, keyboardRequested, window != nil, UIApplication.shared.applicationState == .active { onEnd?() }
        return went
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if keyboardRequested {
            requestKeyboardWhenReady()
        }
    }

    private func requestKeyboardWhenReady() {
        guard keyboardRequested, !isFirstResponder else { return }

        activationAttempt += 1
        let attempt = activationAttempt
        DispatchQueue.main.async { [weak self] in
            guard let self,
                  self.keyboardRequested,
                  self.activationAttempt == attempt else { return }

            guard self.window != nil else { return }
            if !self.becomeFirstResponder() {
                // A button action and SwiftUI's representable update can land in
                // the same UIKit transaction. One short retry handles that race
                // without leaving a polling loop behind.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
                    guard let self,
                          self.keyboardRequested,
                          !self.isFirstResponder,
                          self.activationAttempt == attempt else { return }
                    self.becomeFirstResponder()
                }
            }
        }
    }

    func installInputBridge() {
        delegate = returnKeyRelay
        addTarget(self, action: #selector(flushBufferedText), for: .editingChanged)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(textDidChange(_:)),
            name: UITextField.textDidChangeNotification,
            object: self
        )
    }

    /// Reporting text keeps the delete key repeating while it is held, even though
    /// this field never stores anything.
    override var hasText: Bool { true }

    // Nothing here is worth selecting, and the menu would cover the remote screen.
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        var unhandled = presses
        for press in presses {
            guard let key = press.key, let (modifiers, keysym) = HardwareKey.translate(key) else { continue }
            onHardwareKey?(modifiers, keysym)
            holdDown(key.keyCode, modifiers, keysym)
            unhandled.remove(press)
        }
        if !unhandled.isEmpty { super.pressesBegan(unhandled, with: event) }
    }

    // iPadOS repeats letters by itself, but not the keys handled here.
    private var held: UIKeyboardHIDUsage?
    private var repeater: Timer?
    private func holdDown(_ code: UIKeyboardHIDUsage, _ m: [RemoteModifier], _ k: UInt32) {
        letGo()
        guard k != RemoteKey.escape, !m.contains(.command) || HardwareKey.isArrow(k) else { return }
        held = code
        repeater = .scheduledTimer(withTimeInterval: 0.4, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.repeater = .scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
                    MainActor.assumeIsolated { self?.onHardwareKey?(m, k) }
                }
            }
        }
    }
    func letGo() { held = nil; repeater?.invalidate(); repeater = nil }

    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if presses.contains(where: { $0.key?.keyCode == held }) { letGo() }
        super.pressesEnded(presses, with: event)
    }

    override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        letGo()
        super.pressesCancelled(presses, with: event)
    }

    override func insertText(_ text: String) {
        if text == "\n" || text == "\r" {
            onReturn?()
            return
        }
        onText?(text)
    }

    override func deleteBackward() {
        onDelete?()
    }

    @objc private func textDidChange(_ notification: Notification) {
        flushBufferedText()
    }

    @objc private func flushBufferedText() {
        guard !isFlushingBufferedText, let value = text, !value.isEmpty else { return }
        isFlushingBufferedText = true
        text = ""
        isFlushingBufferedText = false
        onText?(value)
    }

}
