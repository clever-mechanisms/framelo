import AVFoundation
import Foundation
import ScreenCaptureKit

/// Stopping: one shared finalization for a manual stop, a closed window and a stream
/// error, which ends every file at the same time and reports a half-written one.
extension ScreenCaptureRecorder {
	func stream(_ stream: SCStream, didStopWithError error: Error) {
		let reason = error.localizedDescription.replacingOccurrences(of: "\n", with: " ")
		fputs("STREAM_STOPPED: \(reason)\n", stderr)
		fflush(stderr)

		Task { [weak self] in
			guard let self else { return }
			let finalization = await self.finalizeCapture(interactive: false)
			// A late delegate error must not terminate a successfully stopped session.
			guard finalization.recordingWasActive else { return }
			if finalization.interactiveStopParticipated {
				return
			}
			if case let .success(outputPath) = finalization.outputResult {
				print("Recording stopped. Output path: \(outputPath)")
				fflush(stdout)
			}
			exit(1)
		}
	}

	/// Starts one finalization operation after all previously delivered samples on
	/// the recorder queue have drained. Manual stop and automatic window-close
	/// detection join the same operation instead of racing the asset writers.
	func finalizeCapture(interactive: Bool) async -> CaptureFinalizationResult {
		// Schedule every already-delivered audio buffer before the stop block.
		// Callers run in async tasks, never on either sample-handler queue.
		audioQueue.sync {}
		return await withCheckedContinuation { continuation in
			queue.async {
				if self.isFinalizing {
					self.interactiveStopParticipated = self.interactiveStopParticipated || interactive
					self.finalizationWaiters.append(continuation)
					return
				}

				guard self.isRecording else {
					continuation.resume(returning: CaptureFinalizationResult(
						recordingWasActive: false,
						outputResult: .failure(NSError(
							domain: "FrameloCapture",
							code: 9,
							userInfo: [NSLocalizedDescriptionKey: "No recording in progress"]
						)),
						interactiveStopParticipated: interactive
					))
					return
				}

				self.isFinalizing = true
				self.interactiveStopParticipated = interactive
				self.isRecording = false
				self.stillFrameTimer?.cancel()
				self.stillFrameTimer = nil
				self.stopTimelineTime = self.timeline.timeOfStop(now: CMClockGetTime(CMClockGetHostTimeClock()))
				self.windowValidationTask = nil
				self.trackedWindowId = nil
				self.finalizationWaiters.append(continuation)

				Task {
					let outputResult: Result<String, Error>
					do {
						outputResult = .success(try await self.finishCapture())
					} catch {
						outputResult = .failure(error)
					}

					self.queue.async {
						let finalizationResult = CaptureFinalizationResult(
							recordingWasActive: true,
							outputResult: outputResult,
							interactiveStopParticipated: self.interactiveStopParticipated
						)
						let waiters = self.finalizationWaiters
						self.finalizationWaiters.removeAll()
						self.isFinalizing = false
						self.interactiveStopParticipated = false
						for waiter in waiters {
							waiter.resume(returning: finalizationResult)
						}
					}
				}
			}
		}
	}

	private func finishCapture() async throws -> String {

		if let activeStream = stream {
			do {
				try await activeStream.stopCapture()
			} catch {
				// Stream may have already been stopped by the system — continue with file finalization
			}
		}
		stream = nil
		let delivery = audioSampleHandoff.statistics
		if delivery.dropped > 0 {
			fputs("AUDIO_DELIVERY_GAPS: droppedBuffers=\(delivery.dropped) peakBytes=\(delivery.peakBytes)\n", stderr)
			fflush(stderr)
		}

		// The recording runs until the stop even when the screen has been still since
		// the last frame, so the tail frame holds that frame up to the stop.
		let videoEndTime = lastVideoPresentationTime + (lastSampleBuffer.map { duration(of: $0) } ?? .zero)
		let endTime = captureEndTime(
			stopTime: stopTimelineTime,
			videoEndTime: videoEndTime,
			inlineAudioEndTime: audioEndTime(lastPresentationTime: lastInlineAudioPresentationTime, lastDuration: lastInlineAudioDuration)
		)

		// The tail frame only gives the last captured frame its full duration, so
		// it must never put the file at risk.  Appending to an input whose encoder
		// queue is still backed up — routine after a long high-resolution capture —
		// raises an Objective-C exception that Swift cannot catch, aborting the
		// helper before `finishWriting()` and leaving an mdat with no moov atom:
		// an unplayable recording.  Wait briefly for the queue to drain, then skip
		// the frame rather than lose the recording.
		if let originalBuffer = lastSampleBuffer,
		   let videoInput = videoInput,
		   await waitUntilReady(videoInput, of: assetWriter) {
			let tailDuration = duration(of: originalBuffer)
			let additionalTime = max(lastVideoPresentationTime + tailDuration, endTime - tailDuration)
			let timing = CMSampleTimingInfo(duration: tailDuration, presentationTimeStamp: additionalTime, decodeTimeStamp: originalBuffer.decodeTimeStamp)
			if let additionalSampleBuffer = try? CMSampleBuffer(copying: originalBuffer, withNewTiming: [timing]) {
				videoInput.append(additionalSampleBuffer)
			}
		}

		// `endSession`, `markAsFinished` and `finishWriting` all raise when the
		// writer is no longer in the `.writing` state (a mid-capture failure, for
		// example a full disk), which would abort the helper the same way.
		var audioFailure: Error?
		for samples in audioSampleQueues.values {
			if let error = await samples.finish(at: endTime) { audioFailure = audioFailure ?? error }
			if samples.droppedBuffers > 0 || samples.silenceFrames > 0 {
				fputs("AUDIO_GAPS: droppedBuffers=\(samples.droppedBuffers) silenceFramesInserted=\(samples.silenceFrames)\n", stderr)
				fflush(stderr)
			}
		}
		audioSampleQueues.removeAll()

		if let webcamRecorder {
			self.webcamRecorder = nil
			if let offset = await webcamRecorder.finish(screenEndTime: endTime) {
				let offsetMs = Int((CMTimeGetSeconds(offset) * 1000).rounded())
				print("WEBCAM_OUTPUT \(webcamRecorder.outputURL.path) OFFSET_MS \(offsetMs)")
			} else {
				print("WEBCAM_OUTPUT_FAILED")
			}
			fflush(stdout)
		}
		if let assetWriter, assetWriter.status == .writing {
			assetWriter.endSession(atSourceTime: endTime)
			videoInput?.markAsFinished()
			inlineAudioInput?.markAsFinished()
			await assetWriter.finishWriting()
		}

		if let systemAudioWriter, systemAudioWriter.status == .writing {
			systemAudioInput?.markAsFinished()
			await systemAudioWriter.finishWriting()
		}

		if let microphoneOnlyWriter, microphoneOnlyWriter.status == .writing {
			microphoneOnlyInput?.markAsFinished()
			await microphoneOnlyWriter.finishWriting()
		}

		let finalizeFailure: Error? = [assetWriter, systemAudioWriter, microphoneOnlyWriter]
			.compactMap { $0 }
			.compactMap { writer in
				writer.status == .completed
					? nil
					: (writer.error ?? unfinalizedWriterError(status: writer.status))
			}
			.first ?? audioFailure
		let path = outputURL?.path ?? ""
		if finalizeFailure == nil, let outputURL {
			do { try dirtyRectTracker.writeActivitySidecar(forVideoURL: outputURL) }
			catch { fputs("Unable to save frame activity: \(error)\n", stderr) }
		}
		resetAfterFinish()

		// Report a half-written file as a failure instead of handing the editor a
		// path it cannot decode.
		if let finalizeFailure {
			throw finalizeFailure
		}

		return path
	}

	/// Forgets the finished recording, so the next one starts from a clean state.
	private func resetAfterFinish() {
		assetWriter = nil
		videoInput = nil
		contentFilter = nil
		streamConfiguration = nil
		captureFrame = nil
		captureDisplayId = nil
		trackedWindowInitialFrame = nil
		pendingFirstFrame = nil
		excludedProcessIds.removeAll()
		systemAudioWriter = nil
		systemAudioInput = nil
		microphoneOnlyWriter = nil
		microphoneOnlyInput = nil
		inlineAudioInput = nil
		outputURL = nil
		microphoneOutputURL = nil
		sessionStarted = false
		timeline = RecordingTimeline()
		firstSystemAudioSampleTime = nil
		firstMicrophoneSampleTime = nil
		lastSystemAudioPresentationTime = .invalid
		lastMicrophonePresentationTime = .invalid
		firstInlineAudioSampleTime = nil
		lastSampleBuffer = nil
		lastVideoPresentationTime = .zero
		lastVideoDuration = .zero
		stopTimelineTime = nil
		lastInlineAudioPresentationTime = .invalid
		lastInlineAudioDuration = .zero
		dirtyRectTracker = DirtyRectTracker()
		frameCount = 0
		capturesSystemAudio = false
		capturesMicrophone = false
		writesSystemAudioToSeparateTrack = false
		writesMicrophoneToSeparateTrack = false
	}

	private func duration(of sampleBuffer: CMSampleBuffer) -> CMTime {
		frameDuration(sampleDuration: sampleBuffer.duration, lastVideoDuration: lastVideoDuration)
	}

	/// Waits briefly for an input's encoder queue to drain.  Returns false when the
	/// input stays backed up or its writer is no longer accepting data, in which
	/// case the caller must skip the append: `AVAssetWriterInput.append` raises an
	/// uncatchable Objective-C exception in both cases.
	private func waitUntilReady(_ input: AVAssetWriterInput, of writer: AVAssetWriter?) async -> Bool {
		guard let writer else { return false }

		var attemptsRemaining = writerReadinessPollAttempts
		while writer.status == .writing {
			if input.isReadyForMoreMediaData {
				return true
			}
			guard attemptsRemaining > 0 else { return false }
			attemptsRemaining -= 1
			do {
				try await Task.sleep(nanoseconds: writerReadinessPollInterval)
			} catch is CancellationError {
				return false
			} catch {
				return false
			}
		}

		return false
	}

	private func unfinalizedWriterError(status: AVAssetWriter.Status) -> Error {
		NSError(domain: "FrameloCapture", code: 10, userInfo: [
			NSLocalizedDescriptionKey: "Recording could not be finalized (writer status \(status.rawValue))",
		])
	}
}
