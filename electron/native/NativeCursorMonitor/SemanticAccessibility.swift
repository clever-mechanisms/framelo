import ApplicationServices
import Carbon
import Foundation

private let semanticQueue = DispatchQueue(label: "framelo.cursor.semantic-ax", qos: .userInitiated)
private let ownPid = getppid()
var typingQueries = TypingQuerySchedule()

private func readValue<T>(_ value: CFTypeRef?, type: AXValueType, into result: inout T) -> Bool {
	guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return false }
	let ax = unsafeBitCast(value, to: AXValue.self)
	guard AXValueGetType(ax) == type else { return false }
	return withUnsafeMutablePointer(to: &result) { AXValueGetValue(ax, type, $0) }
}

private func elementBounds(_ element: AXUIElement) -> CGRect? {
	var position = CGPoint.zero
	var size = CGSize.zero
	guard readValue(attributeValue(element, kAXPositionAttribute), type: .cgPoint, into: &position),
		  readValue(attributeValue(element, kAXSizeAttribute), type: .cgSize, into: &size),
		  size.width > 0, size.height > 0 else { return nil }
	return CGRect(origin: position, size: size)
}

private func caretBounds(_ element: AXUIElement?) -> CGRect? {
	guard let element, !IsSecureEventInputEnabled(),
		  let range = attributeValue(element, kAXSelectedTextRangeAttribute) else { return nil }
	var insertion = CFRange()
	guard readValue(range, type: .cfRange, into: &insertion) else { return nil }
	insertion.length = 0
	guard let caret = AXValueCreate(.cfRange, &insertion) else { return nil }
	var value: CFTypeRef?
	var rect = CGRect.zero
	guard AXUIElementCopyParameterizedAttributeValue(element, kAXBoundsForRangeParameterizedAttribute as CFString, caret, &value) == .success,
		  readValue(value, type: .cgRect, into: &rect) else { return nil }
	return rect
}

private func semanticNode(_ element: AXUIElement) -> SemanticNode? {
	guard let role = attributeString(element, kAXRoleAttribute) else { return nil }
	return SemanticNode(role: role, subrole: attributeString(element, kAXSubroleAttribute), bounds: elementBounds(element))
}

private func displayBounds(at point: CGPoint) -> CGRect {
	var display = CGMainDisplayID()
	var count: UInt32 = 0
	CGGetDisplaysWithPoint(point, 1, &display, &count)
	return CGDisplayBounds(count > 0 ? display : CGMainDisplayID())
}

private func emitJSON(_ prefix: String, _ fields: [String: Any]) {
	guard let line = telemetryLine(prefix, fields: fields) else { return }
	print(line)
	fflush(stdout)
}

func querySemanticTarget(at point: CGPoint?, time: Double) {
	semanticQueue.async {
		if point == nil && IsSecureEventInputEnabled() { return }
		let focused = focusedElement()
		let target = point.map { elementAtPosition($0) } ?? focused
		guard let target, let node = semanticNode(target) else { return }
		let parents = ancestorChain(startingAt: target, maxDepth: 8).dropFirst().map {
			semanticNode($0) ?? SemanticNode(role: "", subrole: nil, bounds: nil)
		}
		let window = relatedElement(target, kAXWindowAttribute)
		let reference = window.flatMap(elementBounds) ?? displayBounds(at: point ?? node.bounds?.origin ?? .zero)
		var pid: pid_t = 0
		let identified = AXUIElementGetPid(target, &pid) == .success
		var fields = semanticFields(node: node, ancestors: parents, reference: reference,
									caret: caretBounds(focused), pid: identified ? pid : nil, ownPid: ownPid)
		fields["trigger"] = point == nil ? "typing" : "mousedown"
		fields["monotonicMs"] = time
		emitJSON("SEMANTIC", fields)
	}
}

func queryActivatedWindow(pid: pid_t, name: String?, bundle: String?, time: Double) {
	semanticQueue.async {
		var fields: [String: Any] = ["monotonicMs": time]
		if let name, !name.isEmpty { fields["appName"] = name }
		if let bundle, !bundle.isEmpty { fields["bundleId"] = bundle }
		if let app = timedElement(AXUIElementCreateApplication(pid)),
		   let window = relatedElement(app, kAXFocusedWindowAttribute),
		   let title = attributeString(window, kAXTitleAttribute), !title.isEmpty {
			fields["windowTitle"] = title
		}
		emitJSON("APP_SWITCH", fields)
	}
}
