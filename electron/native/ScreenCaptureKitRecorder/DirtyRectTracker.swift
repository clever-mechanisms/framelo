import Foundation
import CoreGraphics

private struct DamageRect: Encodable {
	let x: CGFloat
	let y: CGFloat
	let width: CGFloat
	let height: CGFloat

	init(_ rect: CGRect) {
		x = rect.minX
		y = rect.minY
		width = rect.width
		height = rect.height
	}

	var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

private struct DamageBucket: Encodable {
	let timeMs: Double
	var rects: [DamageRect]
	var totalCoverage: CGFloat
	var isFullScreenTransition: Bool
}

private struct FrameActivity: Encodable {
	let version = 1
	let dirtyRects: [DamageBucket]
}

private let unitFrame = CGRect(x: 0, y: 0, width: 1, height: 1)

private func normalizedDamage(_ rect: CGRect, width: Double, height: Double) -> CGRect? {
	guard rect.origin.x.isFinite, rect.origin.y.isFinite, rect.size.width.isFinite, rect.size.height.isFinite,
		  rect.size.width > 0, rect.size.height > 0 else { return nil }
	let normalized = CGRect(x: rect.minX / width, y: rect.minY / height,
							width: rect.width / width, height: rect.height / height)
	let clipped = normalized.intersection(unitFrame)
	return clipped.minX < clipped.maxX && clipped.minY < clipped.maxY ? clipped : nil
}

private func area(_ rect: CGRect) -> CGFloat { rect.width * rect.height }

/// A sweep over x edges counts overlapping y intervals once. Updating one rectangle
/// costs O(log n) even for a frame with many small damage tiles.
private struct CoveredHeight {
	let edges: [CGFloat]
	var counts: [Int]
	var lengths: [CGFloat]

	init(edges: [CGFloat]) {
		self.edges = edges
		counts = Array(repeating: 0, count: edges.count * 4)
		lengths = Array(repeating: 0, count: counts.count)
	}

	mutating func update(_ range: Range<Int>, by delta: Int, node: Int, lower: Int, upper: Int) {
		if range.lowerBound <= lower && upper <= range.upperBound {
			counts[node] += delta
		} else {
			let mid = (lower + upper) / 2
			if range.lowerBound < mid { update(range, by: delta, node: node * 2, lower: lower, upper: mid) }
			if range.upperBound > mid { update(range, by: delta, node: node * 2 + 1, lower: mid, upper: upper) }
		}
		if counts[node] > 0 {
			lengths[node] = edges[upper] - edges[lower]
		} else {
			lengths[node] = upper - lower == 1 ? 0 : lengths[node * 2] + lengths[node * 2 + 1]
		}
	}
}

private func coverage(_ rects: [CGRect]) -> CGFloat {
	guard rects.count > 1 else { return rects.first.map(area) ?? 0 }
	let edges = Set(rects.flatMap { [$0.minY, $0.maxY] }).sorted()
	let indices = Dictionary(uniqueKeysWithValues: edges.enumerated().map { ($1, $0) })
	var events: [(x: CGFloat, range: Range<Int>, delta: Int)] = []
	for rect in rects {
		let range = indices[rect.minY]!..<indices[rect.maxY]!
		events.append((rect.minX, range, 1))
		events.append((rect.maxX, range, -1))
	}
	var height = CoveredHeight(edges: edges)
	var previousX: CGFloat = 0
	var result: CGFloat = 0
	for event in events.sorted(by: { $0.x < $1.x }) {
		result += height.lengths[1] * (event.x - previousX)
		height.update(event.range, by: event.delta, node: 1, lower: 0, upper: edges.count - 1)
		previousX = event.x
	}
	return min(1, result)
}

private func nearby(_ first: CGRect, _ second: CGRect) -> Bool {
	let gapX = max(first.minX - second.maxX, second.minX - first.maxX)
	let gapY = max(first.minY - second.maxY, second.minY - first.maxY)
	// Normalization can put touching boundaries one floating-point step apart.
	return hypot(max(0, gapX), max(0, gapY)) <= 0.02 + CGFloat.ulpOfOne
}

private func envelopes(_ rects: [CGRect]) -> [DamageRect] {
	var merged: [CGRect] = []
	for rect in rects {
		var envelope = rect
		while let index = merged.firstIndex(where: { nearby($0, envelope) }) {
			envelope = envelope.union(merged.remove(at: index))
		}
		merged.append(envelope)
	}
	return merged.sorted { area($0) > area($1) }.prefix(8).map(DamageRect.init)
}

struct DirtyRectTracker {
	private var buckets: [DamageBucket] = []

	mutating func recordFrame(timeMs: Double, dirtyRects: [CGRect], frameWidth: Double, frameHeight: Double) {
		guard timeMs >= 0, timeMs.isFinite, frameWidth > 0, frameHeight > 0 else { return }
		let bucketTime = floor(timeMs / 100) * 100
		let coalescing = buckets.last?.timeMs == bucketTime
		guard coalescing || buckets.count < 12_000 else { return }
		let normalized = dirtyRects.compactMap { normalizedDamage($0, width: frameWidth, height: frameHeight) }
		let significant = normalized.filter { area($0) >= 0.005 }
		if significant.isEmpty && normalized.reduce(0, { $0 + area($1) }) <= 0.70 { return }
		let total = coverage(normalized)
		let transition = total > 0.70
		guard !significant.isEmpty || transition else { return }
		if coalescing {
			let i = buckets.count - 1
			buckets[i].rects = envelopes(buckets[i].rects.map(\.rect) + significant)
			buckets[i].totalCoverage = max(buckets[i].totalCoverage, total)
			buckets[i].isFullScreenTransition = buckets[i].isFullScreenTransition || transition
		} else {
			buckets.append(DamageBucket(timeMs: bucketTime, rects: envelopes(significant),
										totalCoverage: total, isFullScreenTransition: transition))
		}
	}

	func writeActivitySidecar(forVideoURL videoURL: URL) throws {
		guard !buckets.isEmpty else { return }
		let data = try JSONEncoder().encode(FrameActivity(dirtyRects: buckets))
		try data.write(to: videoURL.appendingPathExtension("activity.json"), options: .atomic)
	}
}
