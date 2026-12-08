import Carbon
import CoreGraphics
import Foundation

// Event tap callbacks: clicks, and keystrokes when they are recorded (see main.swift).

func mouseInteractionCallback(
	proxy: CGEventTapProxy,
	type: CGEventType,
	event: CGEvent,
	refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
	if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
		if let mouseEventTap { CGEvent.tapEnable(tap: mouseEventTap, enable: true) }
		return Unmanaged.passUnretained(event)
	}
	let location = event.location
	let ts = monotonicTimestampMs()
	if type == .scrollWheel {
		recordScroll(event, at: ts)
		return Unmanaged.passUnretained(event)
	}
	let action: String
	let button: Int
	switch type {
	case .leftMouseDown:
		action = "mousedown"
		button = 1
	case .leftMouseUp:
		action = "mouseup"
		button = 1
	case .rightMouseDown:
		action = "mousedown"
		button = 2
	case .rightMouseUp:
		action = "mouseup"
		button = 2
	case .otherMouseDown:
		guard event.getIntegerValueField(.mouseEventButtonNumber) == 2 else {
			return Unmanaged.passUnretained(event)
		}
		action = "mousedown"
		button = 3
	case .otherMouseUp:
		guard event.getIntegerValueField(.mouseEventButtonNumber) == 2 else {
			return Unmanaged.passUnretained(event)
		}
		action = "mouseup"
		button = 3
	default:
		return Unmanaged.passUnretained(event)
	}

	print(String(format: "INTERACTION:%@:%d:%.2f:%.2f:%.1f", action, button, location.x, location.y, ts))
	fflush(stdout)
	if action == "mousedown" { querySemanticTarget(at: location, time: ts) }
	return Unmanaged.passUnretained(event)
}

func keyboardInteractionCallback(
	proxy: CGEventTapProxy,
	type: CGEventType,
	event: CGEvent,
	refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
	if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
		if let keyboardEventTap {
			CGEvent.tapEnable(tap: keyboardEventTap, enable: true)
		}
		// Releases may have been missed while the tap was off; forget held keys so a
		// stuck key is not mistaken for auto-repeat later.
		print("KEY:reset")
		fflush(stdout)
		return Unmanaged.passUnretained(event)
	}

	// Never report keys typed while secure input is on (password fields, secure terminals).
	// Held-key state is reset because releases during secure input are not reported either.
	if IsSecureEventInputEnabled() {
		if !secureInputWasEnabled {
			secureInputWasEnabled = true
			print("KEY:reset")
			fflush(stdout)
		}
		return Unmanaged.passUnretained(event)
	}
	secureInputWasEnabled = false
	let keyCode = event.getIntegerValueField(.keyboardEventKeycode)

	let action: String
	switch type {
	case .keyDown:
		let now = monotonicTimestampMs()
		if typingQueries.shouldQuery(at: now, keyCode: keyCode) { querySemanticTarget(at: nil, time: now) }
		guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0 else {
			return Unmanaged.passUnretained(event)
		}
		action = "down"
	case .keyUp:
		action = "up"
	case .flagsChanged:
		action = "flags"
	default:
		return Unmanaged.passUnretained(event)
	}

	print("KEY:\(action):\(keyCode):\(event.flags.rawValue)")
	fflush(stdout)
	return Unmanaged.passUnretained(event)
}
