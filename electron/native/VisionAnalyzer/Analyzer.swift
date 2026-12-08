import CoreGraphics
import Foundation
import ImageIO
import Vision

private func recognize(_ handler: VNImageRequestHandler, _ options: Options) throws -> [TextBlock] {
	guard options.maxText > 0 else { return [] }
	let request = VNRecognizeTextRequest()
	request.recognitionLevel = options.fast ? .fast : .accurate
	request.usesLanguageCorrection = !options.fast
	request.automaticallyDetectsLanguage = true
	try handler.perform([request])
	let blocks = (request.results ?? []).compactMap { observation -> TextBlock? in
		guard let best = observation.topCandidates(1).first, best.confidence >= options.minConfidence else { return nil }
		let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !text.isEmpty else { return nil }
		return TextBlock(text: text, confidence: best.confidence, rect: NormalizedRect(observation.boundingBox))
	}
	return Array(blocks.sorted {
		$0.rect.y == $1.rect.y ? $0.rect.x < $1.rect.x : $0.rect.y < $1.rect.y
	}.prefix(options.maxText))
}

private func detectRectangles(_ handler: VNImageRequestHandler, _ options: Options) throws -> [Rectangle] {
	guard options.maxRects > 0 else { return [] }
	let request = VNDetectRectanglesRequest()
	request.maximumObservations = options.maxRects
	request.minimumConfidence = options.minConfidence
	request.minimumAspectRatio = 0.15
	request.maximumAspectRatio = 1
	request.minimumSize = 0.08
	request.quadratureTolerance = 25
	try handler.perform([request])
	return (request.results ?? []).map {
		Rectangle(confidence: $0.confidence, rect: NormalizedRect($0.boundingBox))
	}.sorted {
		if $0.confidence != $1.confidence { return $0.confidence > $1.confidence }
		return $0.rect.width * $0.rect.height > $1.rect.width * $1.rect.height
	}
}

func analyze(_ path: String, _ options: Options) -> Frame {
	var frame = Frame(path: path)
	guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
		let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
		frame.error = "Unable to read image."
		return frame
	}
	let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
	let orientation = CGImagePropertyOrientation(rawValue: properties?[kCGImagePropertyOrientation] as? UInt32 ?? 1) ?? .up
	let rotated = orientation.rawValue >= 5
	frame.width = rotated ? image.height : image.width
	frame.height = rotated ? image.width : image.height
	do {
		let handler = VNImageRequestHandler(cgImage: image, orientation: orientation)
		let blocks = try recognize(handler, options)
		frame.rectangles = try detectRectangles(handler, options)
		frame.textBlocks = blocks
	} catch {
		frame.error = error.localizedDescription
	}
	return frame
}
