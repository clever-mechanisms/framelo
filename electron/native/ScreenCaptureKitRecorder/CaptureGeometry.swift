import CoreGraphics

/// A display with a frame in global points (`SCDisplay`).
protocol FramedDisplay {
	var frame: CGRect { get }
}

/// Where on a display a window or area capture crops, in points and pixels.
enum CaptureGeometry {
	/// `sourceRect` is in points relative to the display's top-left corner. Its edges
	/// sit on whole pixels and its size is an even number of pixels, so the recording
	/// gets the screen's own pixels instead of a resampled copy.
	static func sourceRect(for captureRect: CGRect, displayFrame: CGRect, scale: Int) -> CGRect {
		let pixelsPerPoint = CGFloat(scale)
		let local = captureRect.offsetBy(dx: -displayFrame.minX, dy: -displayFrame.minY)
		let left = (local.minX * pixelsPerPoint).rounded()
		let top = (local.minY * pixelsPerPoint).rounded()
		let width = max(2, Int((local.maxX * pixelsPerPoint).rounded() - left) & ~1)
		let height = max(2, Int((local.maxY * pixelsPerPoint).rounded() - top) & ~1)
		return CGRect(
			x: left / pixelsPerPoint,
			y: top / pixelsPerPoint,
			width: CGFloat(width) / pixelsPerPoint,
			height: CGFloat(height) / pixelsPerPoint
		)
	}

	/// The recorded pixel size of a crop.
	static func outputSize(of sourceRect: CGRect, scale: Int) -> (width: Int, height: Int) {
		(
			Int((sourceRect.width * CGFloat(scale)).rounded()),
			Int((sourceRect.height * CGFloat(scale)).rounded())
		)
	}

	/// The recorded pixel size of a whole display: every pixel, never less than 2.
	static func outputSize(ofDisplayBounds bounds: CGRect, scale: Int) -> (width: Int, height: Int) {
		(max(2, Int(bounds.width) * scale), max(2, Int(bounds.height) * scale))
	}

	static func rect(_ lhs: CGRect, isCloseTo rhs: CGRect) -> Bool {
		abs(lhs.minX - rhs.minX) < 0.5 && abs(lhs.minY - rhs.minY) < 0.5
			&& abs(lhs.width - rhs.width) < 0.5 && abs(lhs.height - rhs.height) < 0.5
	}

	/// The display holding the frame's centre, else the one it overlaps most.
	static func captureDisplay<Display: FramedDisplay>(for frame: CGRect, from displays: [Display]) -> Display? {
		let midpoint = CGPoint(x: frame.midX, y: frame.midY)
		return displays.first(where: { $0.frame.contains(midpoint) })
			?? displays.filter { $0.frame.intersects(frame) }.max {
				$0.frame.intersection(frame).width * $0.frame.intersection(frame).height
					< $1.frame.intersection(frame).width * $1.frame.intersection(frame).height
			}
	}

	/// The crop for a window that moved or resized: it keeps the accessibility inset
	/// measured at start by moving and growing with the window frame.
	static func followedCaptureFrame(initialCaptureFrame: CGRect, initialWindowFrame: CGRect, windowFrame: CGRect) -> CGRect {
		CGRect(
			x: initialCaptureFrame.minX + (windowFrame.minX - initialWindowFrame.minX),
			y: initialCaptureFrame.minY + (windowFrame.minY - initialWindowFrame.minY),
			width: max(2, initialCaptureFrame.width + (windowFrame.width - initialWindowFrame.width)),
			height: max(2, initialCaptureFrame.height + (windowFrame.height - initialWindowFrame.height))
		)
	}
}
