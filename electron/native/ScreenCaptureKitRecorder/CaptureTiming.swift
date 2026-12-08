import CoreMedia

let maxInlineAudioTailExtension = CMTime(seconds: 2.0, preferredTimescale: 600)
/// How long finalization waits for a backed-up encoder queue before giving up on
/// the optional tail frame: 100 polls x 10 ms = 1 s.
let writerReadinessPollAttempts = 100
let writerReadinessPollInterval: UInt64 = 10_000_000
/// While the screen is still, the last frame is written again this often.
let stillFrameInterval = CMTime(value: 1, timescale: 1)
/// Longest a captured frame takes to reach the recorder.
let stillFrameDeliveryAllowance = CMTime(value: 1, timescale: 10)

/// Maps host clock times onto the recording timeline: time zero is the first accepted
/// video frame, and paused time is left out. Lives on the recorder queue.
struct RecordingTimeline {
	/// Host time of the first accepted video frame; `.zero` until there is one.
	var firstSampleTime: CMTime = .zero
	private(set) var isPaused = false
	private(set) var pauseStartedHostTime: CMTime?
	/// Set by a resume until the next video frame anchors it.
	private(set) var pendingResumeAdjustment = false
	private(set) var accumulatedPausedDuration: CMTime = .zero

	mutating func pause(at hostTime: CMTime) {
		isPaused = true
		pauseStartedHostTime = hostTime
		pendingResumeAdjustment = false
	}

	mutating func resume() {
		isPaused = false
		pendingResumeAdjustment = true
	}

	/// The timeline time of a sample, or nil when it must be dropped: while paused, audio
	/// before the first video frame, and audio after a resume until video anchors it.
	mutating func presentationTime(for sampleTime: CMTime, isVideo: Bool) -> CMTime? {
		if isPaused {
			return nil
		}

		if pendingResumeAdjustment {
			// Audio and video callbacks share this queue but their timestamps can be
			// offset slightly. Anchor the post-countdown adjustment to video and drop
			// audio until that anchor exists; otherwise the first audio callback can
			// make the following video timestamp move backwards and fail the writer.
			guard isVideo, let pauseStartedHostTime else {
				return nil
			}
			let pauseGap = sampleTime - pauseStartedHostTime
			if pauseGap > .zero {
				accumulatedPausedDuration = accumulatedPausedDuration + pauseGap
			}
			self.pauseStartedHostTime = nil
			pendingResumeAdjustment = false
		}

		if isVideo {
			if firstSampleTime == .zero {
				firstSampleTime = sampleTime
			}
		}

		// Use video's first sample time as the common time base for ALL tracks.
		// This ensures audio files contain leading silence when audio hardware
		// delivers its first sample after the first video frame (e.g. iPhone mic
		// over Continuity Camera can lag 1-2 seconds behind).
		if firstSampleTime == .zero {
			// Video hasn't started yet — drop this audio sample to avoid
			// negative timestamps.
			return nil
		}

		return max(.zero, sampleTime - firstSampleTime - accumulatedPausedDuration)
	}

	/// Maps a host clock time onto the recording timeline, as `presentationTime(for:)`
	/// does for sample timestamps.
	func time(atHostTime hostTime: CMTime) -> CMTime? {
		guard firstSampleTime != .zero else { return nil }
		return max(.zero, hostTime - firstSampleTime - accumulatedPausedDuration)
	}

	/// Where the recording ends when stopped at `now`: now, or where it was paused. Nil
	/// before the first frame, and after a resume that no frame has anchored yet.
	func timeOfStop(now: CMTime) -> CMTime? {
		guard !pendingResumeAdjustment else { return nil }
		let stopHostTime = isPaused ? pauseStartedHostTime : now
		return stopHostTime.flatMap { time(atHostTime: $0) }
	}

	/// The screen file's time for a webcam frame at `hostTime`. Nil while paused, until
	/// the post-resume anchor exists, and before the first screen frame.
	func webcamFileTime(atHostTime hostTime: CMTime) -> CMTime? {
		guard !isPaused, !pendingResumeAdjustment, firstSampleTime != .zero else {
			return nil
		}
		let time = hostTime - firstSampleTime - accumulatedPausedDuration
		return time >= .zero ? time : nil
	}
}

/// The time to write the last frame again at, once the screen has been still for
/// `stillFrameInterval`, else nil. The repeat is stamped slightly in the past, so a real
/// frame still on its way stays newer than it.
func stillFrameRepeatTime(now: CMTime, lastVideoPresentationTime: CMTime) -> CMTime? {
	let repeatTime = now - stillFrameDeliveryAllowance
	guard CMTimeCompare(repeatTime - lastVideoPresentationTime, stillFrameInterval) >= 0 else { return nil }
	return repeatTime
}

/// A frame's duration: its own, else the previous frame's, else one frame at 60 fps.
func frameDuration(sampleDuration: CMTime, lastVideoDuration: CMTime) -> CMTime {
	if sampleDuration.isValid && sampleDuration > .zero {
		return sampleDuration
	}

	if lastVideoDuration.isValid && lastVideoDuration > .zero {
		return lastVideoDuration
	}

	return CMTime(value: 1, timescale: CMTimeScale(targetCaptureFPS))
}

/// Where the last offered audio sample ends, or `.invalid` before the first one.
func audioEndTime(lastPresentationTime: CMTime, lastDuration: CMTime) -> CMTime {
	guard lastPresentationTime.isValid else {
		return .invalid
	}

	if lastDuration.isValid && lastDuration > .zero {
		return lastPresentationTime + lastDuration
	}

	return lastPresentationTime
}

/// Where every file ends. The recording runs until the stop even when the screen has
/// been still since the last frame; without a stop time it ends with the video, or with
/// the inline audio when that runs on, by at most `maxInlineAudioTailExtension`.
func captureEndTime(stopTime: CMTime?, videoEndTime: CMTime, inlineAudioEndTime: CMTime) -> CMTime {
	if let stopTime {
		return max(stopTime, videoEndTime)
	}
	guard inlineAudioEndTime.isValid else {
		return videoEndTime
	}

	if CMTimeCompare(inlineAudioEndTime, videoEndTime) <= 0 {
		return videoEndTime
	}

	// Prevent a stray inline-audio timestamp from forcing finishWriting
	// to finalize an arbitrarily long tail.
	let tailExtension = CMTimeSubtract(inlineAudioEndTime, videoEndTime)
	return videoEndTime + CMTimeMinimum(tailExtension, maxInlineAudioTailExtension)
}
