import Foundation
import CoreGraphics

private let stdoutLock = NSLock()

func writeStdoutLine(_ line: String) {
	stdoutLock.lock()
	defer { stdoutLock.unlock() }
	fputs("\(line)\n", stdout)
	fflush(stdout)
}

func monotonicTimestampMs() -> Double {
	Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
}

struct ScrollEventThrottler {
	static let windowMs = 60.0
	private var delta = CGPoint.zero
	private var firstMs: Double?
	private var lastMs = 0.0

	/// The first event arms one trailing flush, including for an isolated wheel tick.
	mutating func accumulate(dx: Double, dy: Double, time: Double) -> Bool {
		guard dx != 0 || dy != 0 else { return false }
		let needsTimer = firstMs == nil
		if needsTimer { firstMs = time }
		lastMs = time
		delta.x += dx
		delta.y += dy
		return needsTimer
	}

	mutating func flush(at time: Double) -> String? {
		guard let start = firstMs else { return nil }
		defer { self = ScrollEventThrottler() }
		guard delta != .zero else { return nil }
		let velocity = hypot(delta.x, delta.y) * 1000 / max(Self.windowMs, time - start)
		return String(format: "SCROLL:%.2f:%.2f:%.2f:%.1f", delta.x, delta.y, velocity, lastMs)
	}
}

private var scrollEvents = ScrollEventThrottler()

func recordScroll(_ event: CGEvent, at time: Double) {
	func delta(_ points: CGEventField, _ ticks: CGEventField) -> Double {
		let value = event.getDoubleValueField(points)
		return value == 0 ? Double(event.getIntegerValueField(ticks)) * 10 : value
	}
	let dx = delta(.scrollWheelEventPointDeltaAxis2, .scrollWheelEventDeltaAxis2)
	let dy = delta(.scrollWheelEventPointDeltaAxis1, .scrollWheelEventDeltaAxis1)
	guard scrollEvents.accumulate(dx: dx, dy: dy, time: time) else { return }
	DispatchQueue.main.asyncAfter(deadline: .now() + ScrollEventThrottler.windowMs / 1000) {
		if let line = scrollEvents.flush(at: monotonicTimestampMs()) {
			writeStdoutLine(line)
		}
	}
}
