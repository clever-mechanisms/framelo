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

	print("INTERACTION:\(action):\(button)")
	fflush(stdout)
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

	let action: String
	switch type {
	case .keyDown:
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

	let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
	print("KEY:\(action):\(keyCode):\(event.flags.rawValue)")
	fflush(stdout)
	return Unmanaged.passUnretained(event)
}
