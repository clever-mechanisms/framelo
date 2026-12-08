import Foundation
import AppKit
import ApplicationServices
import Carbon

// Force AppKit initialization so cursor images are populated in CLI context
let _ = NSApplication.shared

let signatureAcceptanceThreshold = 12000
let relaxedSignatureAcceptanceThresholds: [String: Int] = [
	"text": 28000,
	"crosshair": 32000,
]
let strictSignatureAcceptanceThresholds: [String: Int] = [
	"open-hand": 3200,
	"closed-hand": 3200,
]

let systemWideElement = AXUIElementCreateSystemWide()
AXUIElementSetMessagingTimeout(systemWideElement, 0.05)
let axEditableAttribute = "AXEditable"
let axLinkRole = "AXLink"

let knownCursorSignatures: [(String, CursorSignature)] = knownCursorCandidates().compactMap { entry in
	guard let cursorSignature = signature(for: entry.1) else {
		return nil
	}

	return (entry.0, cursorSignature)
}

// NSCursor.currentSystem returns a new object on every call, so identity cannot tell
// whether the cursor changed. Hash the cursor bitmap instead and skip rendering and
// signature matching while it stays the same. Only touched from the timer handler.
var lastCursorImageKey: Int?
var lastCursorImageType = "arrow"

if CommandLine.arguments.contains("--export-images") {
	exportCursorImages()
	exit(0)
}

print("CLOCK_SYNC:\(Date().timeIntervalSince1970 * 1000):\(monotonicTimestampMs())")
fflush(stdout)
let activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
	forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { notification in
	guard let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
	queryActivatedWindow(pid: app.processIdentifier, name: app.localizedName,
						 bundle: app.bundleIdentifier, time: monotonicTimestampMs())
}

let mouseEventTypes: [CGEventType] = [
	.leftMouseDown,
	.leftMouseUp,
	.rightMouseDown,
	.rightMouseUp,
	.otherMouseDown,
	.otherMouseUp,
	.scrollWheel,
]
let mouseEventMask = mouseEventTypes.reduce(CGEventMask(0)) { mask, type in
	mask | (CGEventMask(1) << type.rawValue)
}
let mouseEventTap = CGEvent.tapCreate(
	tap: .cgSessionEventTap,
	place: .headInsertEventTap,
	options: .listenOnly,
	eventsOfInterest: mouseEventMask,
	callback: mouseInteractionCallback,
	userInfo: nil
)
if let mouseEventTap,
	let eventTapSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, mouseEventTap, 0) {
	CFRunLoopAddSource(CFRunLoopGetMain(), eventTapSource, .commonModes)
	CGEvent.tapEnable(tap: mouseEventTap, enable: true)
} else {
	fputs("Mouse interaction event tap unavailable; click telemetry disabled\n", stderr)
	fflush(stderr)
}

// Keystroke telemetry (opt-in "Record keystrokes"): only with --keyboard. Emits
// KEY:<down|up|flags>:<virtual key code>:<CGEventFlags raw value>; the app maps codes and
// tracks held keys. A keyboard tap needs Input Monitoring permission; without it only
// clicks are reported.
let keyboardCaptureRequested = CommandLine.arguments.contains("--keyboard")
var keyboardEventTap: CFMachPort?
var secureInputWasEnabled = false

if keyboardCaptureRequested {
	let keyboardEventTypes: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
	let keyboardEventMask = keyboardEventTypes.reduce(CGEventMask(0)) { mask, type in
		mask | (CGEventMask(1) << type.rawValue)
	}
	keyboardEventTap = CGEvent.tapCreate(
		tap: .cgSessionEventTap,
		place: .headInsertEventTap,
		options: .listenOnly,
		eventsOfInterest: keyboardEventMask,
		callback: keyboardInteractionCallback,
		userInfo: nil
	)
	if let keyboardEventTap,
		let keyboardTapSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, keyboardEventTap, 0) {
		CFRunLoopAddSource(CFRunLoopGetMain(), keyboardTapSource, .commonModes)
		CGEvent.tapEnable(tap: keyboardEventTap, enable: true)
	} else {
		fputs("Keyboard event tap unavailable; keystroke telemetry disabled\n", stderr)
		fflush(stderr)
	}
}

var lastState = ""
func emitStateIfNeeded() {
	let state = currentSystemCursorType()
	if state != lastState {
		lastState = state
		print("STATE:\(state)")
		fflush(stdout)
	}
}

let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
timer.schedule(deadline: .now(), repeating: .milliseconds(50))
timer.setEventHandler {
	emitStateIfNeeded()
}
timer.resume()

DispatchQueue.global(qos: .utility).async {
	while let line = readLine(strippingNewline: true)?.lowercased() {
		if line == "stop" {
			exit(0)
		}
	}
	exit(0)
}

RunLoop.main.run()
