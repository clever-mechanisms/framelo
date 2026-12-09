import AVFoundation
import Foundation
import ScreenCaptureKit

func decodeDirtyRects(_ raw: Any?) -> [CGRect] {
	guard let items = raw as? [Any], !items.isEmpty else { return [] }
	return items.compactMap { item in
		if let value = item as? NSValue {
			return value.rectValue
		}
		if let dict = item as? NSDictionary {
			return CGRect(dictionaryRepresentation: dict as CFDictionary)
		}
		return nil
	}
}

/// Writing what the stream delivers: video frames (with the anchor, first and still
/// frames) and the audio tracks. Everything here runs on the recorder queue.
extension ScreenCaptureRecorder {
	/// ScreenCaptureKit reports a cropped (`sourceRect`) stream, and a still display, as
	/// idle until something changes, so no frame would start the recording or anchor a
	/// resume while the captured content is still, and narration over it would be cut.
	/// A screenshot through the same filter and configuration stands in for that frame.
	func appendAnchorFrame() async {
		guard let filter = contentFilter, let configuration = streamConfiguration else { return }
		let captureTime = CMClockGetTime(CMClockGetHostTimeClock())
		guard let screenshot = try? await SCScreenshotManager.captureSampleBuffer(
			contentFilter: filter,
			configuration: configuration
		) else { return }
		let timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: captureTime, decodeTimeStamp: .invalid)
		guard let frame = try? CMSampleBuffer(copying: screenshot, withNewTiming: [timing]),
			  let attachments = CMSampleBufferGetSampleAttachmentsArray(frame, createIfNecessary: true),
			  CFArrayGetCount(attachments) > 0 else { return }
		let attachment = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: NSMutableDictionary.self)
		attachment[SCStreamFrameInfo.status.rawValue] = SCFrameStatus.complete.rawValue
		queue.async {
			// Frames already appended after `captureTime` make this one stale; the
			// callback's monotonic-time check drops it.
			guard let stream = self.stream else { return }
			self.stream(stream, didOutputSampleBuffer: frame, of: .screen)
		}
	}

	func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of outputType: SCStreamOutputType) {
		if outputType != .screen {
			audioSampleHandoff.enqueue(sampleBuffer, type: outputType.rawValue, on: queue) { [weak self] ownedSample in
				self?.handleSampleBuffer(ownedSample, of: outputType)
			}
			return
		}
		handleSampleBuffer(sampleBuffer, of: outputType)
	}

	/// Recorder state and writers are accessed only on the recorder queue.
	private func handleSampleBuffer(_ sampleBuffer: CMSampleBuffer, of outputType: SCStreamOutputType) {
		guard sampleBuffer.isValid else { return }

		if outputType == .screen {
			guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
					  let attachment = attachments.first,
					  let statusRawValue = attachment[SCStreamFrameInfo.status] as? Int,
					  let status = SCFrameStatus(rawValue: statusRawValue),
					  status == .complete else {
				return
			}

			guard sessionStarted, isRecording,
				  let videoInput = videoInput,
				  assetWriter?.status == .writing,
				  videoInput.isReadyForMoreMediaData else {
				// A still screen sends one complete frame and then nothing until it
				// changes, so keep the newest frame until the writer can take it.
				if frameCount == 0 && !isFinalizing {
					pendingFirstFrame = sampleBuffer
				}
				return
			}

			// Only a complete frame that the writer can accept may establish time zero.
			guard let presentationTime = timeline.presentationTime(for: sampleBuffer.presentationTimeStamp, isVideo: true) else { return }
			appendVideoFrame(sampleBuffer, at: presentationTime, to: videoInput)
			return
		}

		guard sessionStarted, isRecording else { return }
		guard frameCount > 0,
			  let presentationTime = timeline.presentationTime(for: sampleBuffer.presentationTimeStamp, isVideo: false) else { return }

		if outputType == .audio {
			guard let systemAudioInput else { return }
			appendAudioSampleBuffer(sampleBuffer, to: systemAudioInput, of: systemAudioWriter, firstSampleTime: &firstSystemAudioSampleTime, lastPresentationTime: &lastSystemAudioPresentationTime, presentationTime: presentationTime)
			// Also write system audio to the inline video track
			if let inlineAudioInput {
				appendAudioSampleBuffer(sampleBuffer, to: inlineAudioInput, of: assetWriter, firstSampleTime: &firstInlineAudioSampleTime, lastPresentationTime: &lastInlineAudioPresentationTime, presentationTime: presentationTime)
			}
			return
		}

		if outputType.rawValue == microphoneOutputTypeRawValue {
			if let microphoneOnlyInput {
				appendAudioSampleBuffer(sampleBuffer, to: microphoneOnlyInput, of: microphoneOnlyWriter, firstSampleTime: &firstMicrophoneSampleTime, lastPresentationTime: &lastMicrophonePresentationTime, presentationTime: presentationTime)
			}
			// Write mic to inline video track only if there's no system audio (avoids double-writing)
			if !capturesSystemAudio, let inlineAudioInput {
				appendAudioSampleBuffer(sampleBuffer, to: inlineAudioInput, of: assetWriter, firstSampleTime: &firstInlineAudioSampleTime, lastPresentationTime: &lastInlineAudioPresentationTime, presentationTime: presentationTime)
			}
			return
		}

		return
	}

	/// Appends one complete frame at its timeline time. Runs on the video queue.
	private func appendVideoFrame(_ sampleBuffer: CMSampleBuffer, at presentationTime: CMTime, to videoInput: AVAssetWriterInput) {
		if frameCount > 0 && CMTimeCompare(presentationTime, lastVideoPresentationTime) <= 0 {
			return
		}

		lastSampleBuffer = sampleBuffer
		let timing = CMSampleTimingInfo(duration: sampleBuffer.duration, presentationTimeStamp: presentationTime, decodeTimeStamp: sampleBuffer.decodeTimeStamp)
		let appended: Bool
		if let retimed = try? CMSampleBuffer(copying: sampleBuffer, withNewTiming: [timing]) {
			appended = videoInput.append(retimed)
		} else {
			appended = false
		}
		if appended {
			recordDamage(sampleBuffer, at: presentationTime)
			pendingFirstFrame = nil
			lastVideoPresentationTime = presentationTime
			lastVideoDuration = sampleBuffer.duration
			frameCount += 1
			if frameCount == 1 {
				// Signal readiness only after AVAssetWriter has accepted a
				// real frame, so countdown warm-start cannot pause too early.
				// Anchor to the timeline origin, not queue/pipe delivery or the
				// original PTS of a pending still frame retimed during startup.
				let now = CMClockGetTime(CMClockGetHostTimeClock())
				let captureLatency = max(0, CMTimeGetSeconds(now - timeline.firstSampleTime))
				let captureEpochMs = Int((Date().timeIntervalSince1970 * 1000).rounded() - captureLatency * 1000)
				writeStdoutLine("Recording started \(captureEpochMs)")
			}
		} else if frameCount == 0 {
			// A failed append must not leave an empty interval before frame one.
			timeline.firstSampleTime = .zero
		}
	}

	private func recordDamage(_ buffer: CMSampleBuffer, at time: CMTime) {
		guard let info = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]] else { return }
		let rects = decodeDirtyRects(info.first?[.dirtyRects])
		guard !rects.isEmpty else { return }
		let image = CMSampleBufferGetImageBuffer(buffer)
		let width = image.map(CVPixelBufferGetWidth) ?? streamConfiguration?.width ?? 0
		let height = image.map(CVPixelBufferGetHeight) ?? streamConfiguration?.height ?? 0
		dirtyRectTracker.recordFrame(timeMs: CMTimeGetSeconds(time) * 1000,
									 dirtyRects: rects,
									 frameWidth: Double(width), frameHeight: Double(height))
	}

	/// Writes the frame that arrived before the writer was ready, so recording a still
	/// window starts without waiting for something on screen to change. The frame shows
	/// the screen as it is now, so it starts the timeline now. Runs on the video queue
	/// and retries until the writer accepts a frame.
	func appendPendingFirstFrame(attemptsRemaining: Int) {
		guard isRecording, frameCount == 0 else { return }
		if let pendingFirstFrame,
		   let videoInput,
		   assetWriter?.status == .writing,
		   videoInput.isReadyForMoreMediaData,
		   let presentationTime = timeline.presentationTime(for: CMClockGetTime(CMClockGetHostTimeClock()), isVideo: true) {
			appendVideoFrame(pendingFirstFrame, at: presentationTime, to: videoInput)
		}
		guard frameCount == 0, attemptsRemaining > 0 else { return }
		queue.asyncAfter(deadline: .now() + .milliseconds(50)) {
			self.appendPendingFirstFrame(attemptsRemaining: attemptsRemaining - 1)
		}
	}

	/// ScreenCaptureKit sends no frames while the screen does not change, so a still
	/// stretch would end the video early and cut off the audio recorded over it.
	func startStillFrameTimer() {
		stillFrameTimer?.cancel()
		let timer = DispatchSource.makeTimerSource(queue: queue)
		timer.schedule(deadline: .now() + stillFrameInterval.seconds / 2, repeating: stillFrameInterval.seconds / 2)
		timer.setEventHandler { [weak self] in
			self?.appendStillFrameIfIdle()
		}
		timer.resume()
		stillFrameTimer = timer
	}

	/// Writes the last frame again once the screen has been still for a second (see
	/// `stillFrameRepeatTime`). Runs on the recorder queue.
	private func appendStillFrameIfIdle() {
		guard isRecording, frameCount > 0, !timeline.isPaused, !timeline.pendingResumeAdjustment,
			  let lastSampleBuffer,
			  let videoInput,
			  assetWriter?.status == .writing,
			  videoInput.isReadyForMoreMediaData,
			  let now = timeline.time(atHostTime: CMClockGetTime(CMClockGetHostTimeClock())),
			  let repeatTime = stillFrameRepeatTime(now: now, lastVideoPresentationTime: lastVideoPresentationTime) else { return }
		let timing = CMSampleTimingInfo(duration: lastSampleBuffer.duration, presentationTimeStamp: repeatTime, decodeTimeStamp: lastSampleBuffer.decodeTimeStamp)
		guard let repeated = try? CMSampleBuffer(copying: lastSampleBuffer, withNewTiming: [timing]) else { return }
		let appended = videoInput.append(repeated)
		if appended {
			lastVideoPresentationTime = repeatTime
		}
	}

	private func appendAudioSampleBuffer(_ sampleBuffer: CMSampleBuffer, to input: AVAssetWriterInput, of writer: AVAssetWriter?, firstSampleTime: inout CMTime?, lastPresentationTime: inout CMTime, presentationTime: CMTime) {
		guard let writer, writer.status == .writing else { return }
		guard !lastPresentationTime.isValid || CMTimeCompare(presentationTime, lastPresentationTime) > 0 else { return }
		let key = ObjectIdentifier(input)
		let samples: AudioSampleQueue
		if let existing = audioSampleQueues[key] {
			samples = existing
		} else {
			samples = AudioSampleQueue(
				isReady: { [weak writer] in writer?.status == .writing && input.isReadyForMoreMediaData },
				canWrite: { [weak writer] in writer?.status == .writing },
				append: { [weak writer] sample in
					guard writer?.status == .writing, input.isReadyForMoreMediaData else { return false }
					return input.append(sample)
				})
			audioSampleQueues[key] = samples
		}
		samples.enqueue(sampleBuffer, at: presentationTime)
		if firstSampleTime == nil { firstSampleTime = presentationTime }
		// Track offered time, including queued samples, when calculating the MP4 tail.
		lastPresentationTime = presentationTime
		if input === inlineAudioInput { lastInlineAudioDuration = sampleBuffer.duration }
	}
}
