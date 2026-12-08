import CoreGraphics
import Foundation
import ScreenCaptureKit

func formatWindowBoundsLine(_ rect: CGRect) -> String {
	String(format: "WINDOW_BOUNDS:%.2f:%.2f:%.2f:%.2f", rect.minX, rect.minY, rect.width, rect.height)
}

private func emitWindowBounds(_ rect: CGRect) {
	print(formatWindowBoundsLine(rect))
	fflush(stdout)
}

extension ScreenCaptureRecorder {
	/// Follows the recorded window as it moves, resizes or changes display. The crop
	/// keeps the accessibility inset measured at start by moving with the window frame.
	/// Bounds come from the window server (~0.2 ms a query), polled at 30 Hz while the
	/// window moves and 4 Hz while it is still. Shareable content (~40 ms a query) is
	/// only fetched to switch displays and to confirm the window is gone.
	func startWindowValidationIfNeeded() {
		guard let trackedWindowId,
			  let initialWindowFrame = trackedWindowInitialFrame,
			  let initialCaptureFrame = captureFrame,
			  let initialDisplayId = captureDisplayId,
			  let streamConfiguration else {
			windowValidationTask?.cancel()
			windowValidationTask = nil
			return
		}

		windowValidationTask?.cancel()
		let visibleFrame = initialCaptureFrame.intersection(CGDisplayBounds(initialDisplayId))
		let initialBounds = visibleFrame.isEmpty ? initialCaptureFrame : visibleFrame
		emitWindowBounds(initialBounds)
		windowValidationTask = Task.detached(priority: .userInitiated) { [weak self] in
			var currentDisplayId = initialDisplayId
			var currentSourceRect = streamConfiguration.sourceRect
			var displays: [SCDisplay] = []
			var lastWindowFrame: CGRect? = initialWindowFrame
			var lastCaptureRect = initialBounds
			var stillPolls = 0
			while !Task.isCancelled {
				try? await Task.sleep(nanoseconds: stillPolls < 15 ? 33_000_000 : 250_000_000)
				if Task.isCancelled { return }
				guard let self, self.isRecording else { return }

				guard let windowFrame = Self.onScreenWindowFrame(trackedWindowId) else {
					guard let availableContent = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true),
						  !availableContent.windows.contains(where: { $0.windowID == trackedWindowId }) else {
						continue
					}
					print("WINDOW_UNAVAILABLE")
					fflush(stdout)
					let finalization = await self.finalizeCapture(interactive: false)
					if finalization.interactiveStopParticipated {
						return
					}
					do {
						let outputPath = try finalization.outputResult.get()
						print("Recording stopped. Output path: \(outputPath)")
						fflush(stdout)
						exit(0)
					} catch {
						fputs("Error stopping capture: \(error.localizedDescription)\n", stderr)
						fflush(stderr)
						exit(1)
					}
					return
				}

				if windowFrame == lastWindowFrame {
					stillPolls += 1
					if stillPolls > 15 && stillPolls.isMultiple(of: 4) {
						emitWindowBounds(lastCaptureRect)
					}
					continue
				}
				stillPolls = 0
				// Cleared until the crop is applied, so a failed update is retried.
				lastWindowFrame = nil

				let frame = CaptureGeometry.followedCaptureFrame(
					initialCaptureFrame: initialCaptureFrame,
					initialWindowFrame: initialWindowFrame,
					windowFrame: windowFrame
				)
				var availableContent: SCShareableContent?
				var display = CaptureGeometry.captureDisplay(for: windowFrame, from: displays)
				if display?.displayID != currentDisplayId {
					availableContent = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
					guard let availableContent else { continue }
					displays = availableContent.displays
					display = CaptureGeometry.captureDisplay(for: windowFrame, from: displays)
				}
				guard let display else { continue }
				let captureRect = frame.intersection(display.frame)
				guard captureRect.width > 0, captureRect.height > 0, let activeStream = self.stream else { continue }
				let sourceRect = CaptureGeometry.sourceRect(
					for: captureRect,
					displayFrame: display.frame,
					scale: Self.scaleFactor(for: display.displayID)
				)

				if currentDisplayId != display.displayID, let availableContent {
					let excludedApplications = availableContent.applications.filter {
						self.excludedProcessIds.contains($0.processID)
					}
					let filter = SCContentFilter(
						display: display,
						excludingApplications: excludedApplications,
						exceptingWindows: []
					)
					do {
						try await activeStream.updateContentFilter(filter)
						currentDisplayId = display.displayID
						self.contentFilter = filter
					} catch {
						continue
					}
				}

				if !CaptureGeometry.rect(sourceRect, isCloseTo: currentSourceRect) {
					streamConfiguration.sourceRect = sourceRect
					do {
						try await activeStream.updateConfiguration(streamConfiguration)
						currentSourceRect = sourceRect
					} catch {
						continue
					}
				}
				lastCaptureRect = captureRect
				emitWindowBounds(captureRect)
				lastWindowFrame = windowFrame
			}
		}
	}

	/// The window's frame in global points, or nil when it is not on screen.
	private static func onScreenWindowFrame(_ windowId: UInt32) -> CGRect? {
		guard let info = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(windowId)) as? [[String: Any]])?.first,
			  info[kCGWindowIsOnscreen as String] as? Bool == true,
			  let bounds = info[kCGWindowBounds as String] as? NSDictionary else {
			return nil
		}
		return CGRect(dictionaryRepresentation: bounds as CFDictionary)
	}
}
