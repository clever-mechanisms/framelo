import Foundation
import CoreGraphics

struct TypingQuerySchedule {
	private var lastKey = -Double.infinity
	private var lastQuery = -Double.infinity

	mutating func shouldQuery(at time: Double, keyCode: Int64) -> Bool {
		// Right Command through Fn are modifier keys in the macOS virtual key table.
		guard !(54...63).contains(keyCode) else { return false }
		defer { lastKey = time }
		guard time - lastKey >= 800 || time - lastQuery >= 1500 else { return false }
		lastQuery = time
		return true
	}
}

struct SemanticNode {
	let role: String
	let subrole: String?
	let bounds: CGRect?
}

private let priorityContainers: Set<String> = ["AXPopover", "AXSheet", "AXMenu", "AXDialog", "AXToolbar"]

func semanticContainer(in ancestors: [SemanticNode], reference: CGRect) -> SemanticNode? {
	let visible = ancestors.filter { $0.bounds != nil }
	if let priority = visible.first(where: { priorityContainers.contains($0.role) || priorityContainers.contains($0.subrole ?? "") }) {
		return priority
	}
	let area = reference.width * reference.height
	guard area > 0 else { return nil }
	return visible.first { node in
		guard node.role == "AXGroup", let bounds = node.bounds else { return false }
		return (0.10...0.65).contains(bounds.width * bounds.height / area)
	}
}

func semanticNoise(role: String, ancestors: [SemanticNode], pid: pid_t?, ownPid: pid_t) -> Bool {
	pid == ownPid || role == "AXScrollBar" || role == "AXGrowArea" ||
		ancestors.prefix(2).contains { $0.role == "AXScrollBar" }
}

func rectFields(_ rect: CGRect, caret: Bool = false) -> [String: CGFloat]? {
	let size = rect.size
	guard rect.origin.x.isFinite, rect.origin.y.isFinite, size.width.isFinite, size.height.isFinite,
		  size.height > 0, caret ? size.width >= 0 : size.width > 0 else { return nil }
	return ["x": rect.origin.x, "y": rect.origin.y, "width": size.width, "height": size.height]
}

func telemetryLine(_ prefix: String, fields: [String: Any]) -> String? {
	guard let data = try? JSONSerialization.data(withJSONObject: fields),
		  let json = String(data: data, encoding: .utf8) else { return nil }
	return prefix + ":" + json
}

func semanticFields(node: SemanticNode, ancestors: [SemanticNode], reference: CGRect,
					caret: CGRect?, pid: pid_t?, ownPid: pid_t) -> [String: Any] {
	var fields: [String: Any] = ["role": node.role]
	fields["subrole"] = node.subrole
	fields["bounds"] = node.bounds.flatMap { rectFields($0) }
	fields["pid"] = pid
	if let container = semanticContainer(in: ancestors, reference: reference), let rect = container.bounds {
		fields["containerRole"] = priorityContainers.contains(container.subrole ?? "") ? container.subrole : container.role
		fields["containerBounds"] = rectFields(rect)
	}
	fields["caretBounds"] = caret.flatMap { rectFields($0, caret: true) }
	if semanticNoise(role: node.role, ancestors: ancestors, pid: pid, ownPid: ownPid) { fields["isNoise"] = true }
	return fields
}
