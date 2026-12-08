import CoreGraphics
import Foundation

struct NormalizedRect: Encodable {
	let x: Double
	let y: Double
	let width: Double
	let height: Double

	init(_ box: CGRect) {
		x = min(1, max(0, Double(box.origin.x)))
		y = min(1, max(0, Double(1 - box.origin.y - box.height)))
		width = min(1 - x, max(0, Double(box.width)))
		height = min(1 - y, max(0, Double(box.height)))
	}
}

struct TextBlock: Encodable {
	let text: String
	let confidence: Float
	let rect: NormalizedRect
}

struct Rectangle: Encodable {
	let confidence: Float
	let rect: NormalizedRect
}

struct Frame: Encodable {
	let path: String
	var width = 0
	var height = 0
	var textBlocks: [TextBlock] = []
	var rectangles: [Rectangle] = []
	var error: String?
}

struct Analysis: Encodable {
	let version = 1
	let frames: [Frame]
}

struct UsageError: LocalizedError {
	let message: String
	var errorDescription: String? { message }
}

struct Options {
	var paths: [String] = []
	var fast = false
	var maxRects = 12
	var maxText = 120
	var minConfidence: Float = 0.3

	init(_ args: [String]) throws {
		var tokens = args.makeIterator()
		while let token = tokens.next() {
			switch token {
			case "--fast": fast = true
			case "--max-rects": maxRects = try Self.count(tokens.next(), token, 64)
			case "--max-text": maxText = try Self.count(tokens.next(), token, 500)
			case "--min-confidence":
				guard let value = Float(tokens.next() ?? ""), (0...1).contains(value) else {
					throw UsageError(message: "Expected confidence between 0 and 1.")
				}
				minConfidence = value
			case "--":
				while let path = tokens.next() { paths.append(path) }
			default:
				guard !token.hasPrefix("-") else { throw UsageError(message: "Unknown option: " + token) }
				paths.append(token)
			}
		}
		guard !paths.isEmpty else { throw UsageError(message: "Provide at least one image path.") }
	}

	private static func count(_ token: String?, _ flag: String, _ limit: Int) throws -> Int {
		guard let value = Int(token ?? "") else { throw UsageError(message: "Expected integer for " + flag) }
		return min(limit, max(0, value))
	}
}
