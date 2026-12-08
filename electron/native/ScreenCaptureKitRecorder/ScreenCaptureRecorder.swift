import AVFoundation
import CoreGraphics
import Foundation
import ScreenCaptureKit

extension SCDisplay: FramedDisplay {}

/// Records the screen with ScreenCaptureKit into an MP4 with inline audio, plus the
/// system audio and microphone sidecars and the native webcam file. Start-up and pause
/// live here; sample writing, finalization and window tracking in the extension files.
final class ScreenCaptureRecorder: NSObject, SCStreamOutput, SCStreamDelegate {
	struct CaptureFinalizationResult {
		let recordingWasActive: Bool
		let outputResult: Result<String, Error>
		let interactiveStopParticipated: Bool
	}

	// Not private: the extension files share this state. Touched on `queue`, except
	// during start-up before the stream delivers anything.
	let queue = DispatchQueue(label: "framelo.screencapturekit.video")
	let audioQueue = DispatchQueue(label: "framelo.screencapturekit.audio")
	let audioSampleHandoff = AudioSampleHandoff()
	var assetWriter: AVAssetWriter?
	var videoInput: AVAssetWriterInput?
	/// The live filter and configuration, kept so a moving window can update `sourceRect`
	/// and so anchor frames are captured exactly as the stream would capture them.
	/// Window captures crop the display natively with `sourceRect`.
	var contentFilter: SCContentFilter?
	var streamConfiguration: SCStreamConfiguration?
	var captureFrame: CGRect?
	var captureDisplayId: CGDirectDisplayID?
	var trackedWindowInitialFrame: CGRect?
	var excludedProcessIds = Set<Int32>()
	var systemAudioWriter: AVAssetWriter?
	var systemAudioInput: AVAssetWriterInput?
	var microphoneOnlyWriter: AVAssetWriter?
	var microphoneOnlyInput: AVAssetWriterInput?
	var stream: SCStream?
	var stillFrameTimer: DispatchSourceTimer?
	var pendingFirstFrame: CMSampleBuffer?
	var timeline = RecordingTimeline()
	var firstSystemAudioSampleTime: CMTime?
	var firstMicrophoneSampleTime: CMTime?
	var lastSystemAudioPresentationTime: CMTime = .invalid
	var lastMicrophonePresentationTime: CMTime = .invalid
	var lastSampleBuffer: CMSampleBuffer?
	var lastVideoPresentationTime: CMTime = .zero
	var lastVideoDuration: CMTime = .zero
	var stopTimelineTime: CMTime?
	var lastInlineAudioPresentationTime: CMTime = .invalid
	var lastInlineAudioDuration: CMTime = .zero
	var isRecording = false
	var webcamRecorder: WebcamRecorder?
	var sessionStarted = false
	var dirtyRectTracker = DirtyRectTracker()
	var frameCount = 0
	var outputURL: URL?
	var microphoneOutputURL: URL?
	var trackedWindowId: UInt32?
	var windowValidationTask: Task<Void, Never>?
	var isFinalizing = false
	var interactiveStopParticipated = false
	var finalizationWaiters: [CheckedContinuation<CaptureFinalizationResult, Never>] = []
	var inlineAudioInput: AVAssetWriterInput?
	var firstInlineAudioSampleTime: CMTime?
	var audioSampleQueues: [ObjectIdentifier: AudioSampleQueue] = [:]
	var capturesSystemAudio = false
	var capturesMicrophone = false
	var writesSystemAudioToSeparateTrack = false
	var writesMicrophoneToSeparateTrack = false

	let microphoneOutputTypeRawValue = 2

	func startCapture(configJSON: String) async throws {
		guard !isRecording else {
			throw NSError(domain: "FrameloCapture", code: 1, userInfo: [NSLocalizedDescriptionKey: "Recording is already in progress"])
		}

		guard let data = configJSON.data(using: .utf8) else {
			throw NSError(domain: "FrameloCapture", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid JSON input"])
		}

		let config = try JSONDecoder().decode(CaptureConfig.self, from: data)
		let availableContent = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
		let streamConfig = SCStreamConfiguration()
		capturesSystemAudio = config.capturesSystemAudio ?? false
		capturesMicrophone = config.capturesMicrophone ?? false
		let resolvedMicrophoneDeviceID = resolveMicrophone(config: config, streamConfig: streamConfig)
		writesSystemAudioToSeparateTrack = capturesSystemAudio
		writesMicrophoneToSeparateTrack = capturesSystemAudio && capturesMicrophone
		let requestedFPS = config.resolvedFPS
		configureStream(streamConfig, fps: requestedFPS, microphoneDeviceID: resolvedMicrophoneDeviceID)

		let target = try selectCaptureTarget(config: config, availableContent: availableContent, streamConfig: streamConfig)
		var outputWidth = target.width
		var outputHeight = target.height
		let encoding = encodableCaptureSize(width: outputWidth, height: outputHeight)
		if encoding.width != outputWidth || encoding.height != outputHeight {
			// No hardware encoder takes a display this large: ScreenCaptureKit scales it down
			// on the GPU instead of the CPU encoding every full-size frame in software.
			fputs("CAPTURE_DOWNSCALED \(outputWidth)x\(outputHeight) -> \(encoding.width)x\(encoding.height)\n", stderr)
			outputWidth = encoding.width
			outputHeight = encoding.height
			streamConfig.width = outputWidth
			streamConfig.height = outputHeight
		}
		contentFilter = target.filter
		streamConfiguration = streamConfig

		let assetWriter = try makeScreenWriter(
			config: config,
			width: outputWidth,
			height: outputHeight,
			fps: requestedFPS,
			hardwareCodec: encoding.hardwareCodec
		)
		try makeAudioSidecarWriters(config: config)
		try await startStream(filter: target.filter, configuration: streamConfig, config: config)

		guard assetWriter.startWriting() else {
			throw NSError(domain: "FrameloCapture", code: 8, userInfo: [NSLocalizedDescriptionKey: assetWriter.error?.localizedDescription ?? "Unable to start video writing"])
		}

		assetWriter.startSession(atSourceTime: .zero)
		sessionStarted = true
		isRecording = true
		timeline = RecordingTimeline()
		dirtyRectTracker = DirtyRectTracker()
		frameCount = 0
		lastVideoPresentationTime = .zero
		lastVideoDuration = .zero
		stopTimelineTime = nil
		queue.async {
			self.appendPendingFirstFrame(attemptsRemaining: 100)
		}
		startWindowValidationIfNeeded()
		startStillFrameTimer()
		if captureFrame != nil {
			Task { await self.appendAnchorFrame() }
		}
	}

	func stopCapture() async throws -> String {
		let finalization = await finalizeCapture(interactive: true)
		return try finalization.outputResult.get()
	}

	func pauseCapture() async -> Bool {
		await withCheckedContinuation { continuation in
			queue.async {
				guard self.isRecording, !self.timeline.isPaused else {
					continuation.resume(returning: self.isRecording && self.timeline.isPaused)
					return
				}
				self.timeline.pause(at: CMClockGetTime(CMClockGetHostTimeClock()))
				continuation.resume(returning: true)
			}
		}
	}

	func resumeCapture() async -> Bool {
		await withCheckedContinuation { continuation in
			queue.async {
				guard self.isRecording, self.timeline.isPaused else {
					continuation.resume(returning: self.isRecording && !self.timeline.isPaused)
					return
				}
				self.timeline.resume()
				continuation.resume(returning: true)
				// Resume is anchored to the next video frame; a still screen must not
				// leave the time after resuming counted as paused.
				Task { await self.appendAnchorFrame() }
			}
		}
	}

	/// Resolves the requested capture device up front so we can verify it before
	/// capture starts.  Chromium's deviceId is an opaque hash and can never match
	/// AVFoundation's uniqueID, so the localized name is the only bridge between
	/// the two.  When the caller asked for a specific device but we cannot match
	/// it, capture nothing natively instead of silently falling back to the
	/// system default (which may be a muted or blocked built-in microphone).
	/// The renderer then records the mic through getUserMedia, which honours the
	/// exact deviceId.
	private func resolveMicrophone(config: CaptureConfig, streamConfig: SCStreamConfiguration) -> String? {
		var resolvedMicrophoneDeviceID: String?
		if capturesMicrophone {
			if !supportsNativeMicrophoneCapture(streamConfig: streamConfig) {
				fputs("MICROPHONE_CAPTURE_UNAVAILABLE\n", stderr)
				fflush(stderr)
				capturesMicrophone = false
			} else {
				resolvedMicrophoneDeviceID = Self.resolveMicrophoneCaptureDeviceID(config: config)
				if config.requestsSpecificMicrophone && resolvedMicrophoneDeviceID == nil {
					fputs("MICROPHONE_DEVICE_UNAVAILABLE\n", stderr)
					fflush(stderr)
					capturesMicrophone = false
				}
			}
		}
		if config.capturesMicrophone == true {
			let deviceDescription = capturesMicrophone ? (resolvedMicrophoneDeviceID ?? "default") : "unavailable"
			print("MICROPHONE_DEVICE:\(deviceDescription)")
			fflush(stdout)
		}
		return resolvedMicrophoneDeviceID
	}

	/// Encoder-ready BT.709 video-range frames without the cursor, plus the audio asked for.
	private func configureStream(_ streamConfig: SCStreamConfiguration, fps: Int, microphoneDeviceID: String?) {
		streamConfig.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
		streamConfig.queueDepth = 6
		streamConfig.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
		streamConfig.colorSpaceName = CGColorSpace.sRGB
		streamConfig.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
		streamConfig.showsCursor = false
		streamConfig.capturesAudio = capturesSystemAudio || capturesMicrophone
		streamConfig.sampleRate = 48000
		streamConfig.channelCount = 2
		streamConfig.excludesCurrentProcessAudio = true

		if capturesMicrophone {
			streamConfig.setValue(true, forKey: "captureMicrophone")
			if let microphoneDeviceID {
				streamConfig.setValue(microphoneDeviceID, forKey: "microphoneCaptureDeviceID")
			}
		}
	}

	/// Points the stream at a window, an area of a display, or a whole display, and
	/// returns the filter and the recorded pixel size.
	private func selectCaptureTarget(
		config: CaptureConfig,
		availableContent: SCShareableContent,
		streamConfig: SCStreamConfiguration
	) throws -> (filter: SCContentFilter, width: Int, height: Int) {
		excludedProcessIds = Set(config.excludedProcessIds ?? [])
		let excludedApplications = availableContent.applications.filter {
			excludedProcessIds.contains($0.processID)
		}

		// A window or an area records the part of its display inside a frame, so menus
		// and popovers over a window are captured just as they appear on screen.
		let requestedFrame: CGRect?
		if let windowId = config.windowId {
			trackedWindowId = windowId
			guard let window = availableContent.windows.first(where: { $0.windowID == windowId }) else {
				throw NSError(domain: "FrameloCapture", code: 3, userInfo: [NSLocalizedDescriptionKey: "Window not found"])
			}

			trackedWindowInitialFrame = window.frame
			requestedFrame = config.visibleWindowFrame ?? window.frame
		} else if let regionFrame = config.regionFrame {
			trackedWindowId = nil
			trackedWindowInitialFrame = nil
			requestedFrame = regionFrame
		} else {
			requestedFrame = nil
		}

		if let visibleFrame = requestedFrame {
			let preferredDisplay = config.windowId == nil
				? config.displayId.flatMap { displayId in availableContent.displays.first(where: { $0.displayID == displayId }) }
				: nil
			guard let display = preferredDisplay ?? CaptureGeometry.captureDisplay(for: visibleFrame, from: availableContent.displays) else {
				throw NSError(domain: "FrameloCapture", code: 4, userInfo: [NSLocalizedDescriptionKey: "Window display not found"])
			}
			let scaleFactor = Self.scaleFactor(for: display.displayID)
			let captureRect = visibleFrame.intersection(display.frame)
			guard captureRect.width >= 2, captureRect.height >= 2 else {
				throw NSError(domain: "FrameloCapture", code: 18, userInfo: [NSLocalizedDescriptionKey: "Capture area is outside the display"])
			}
			let filter = SCContentFilter(
				display: display,
				excludingApplications: excludedApplications,
				exceptingWindows: []
			)
			// ScreenCaptureKit crops the display to the window natively, so menus and
			// popovers over the window are still captured as they appear on screen.
			let sourceRect = CaptureGeometry.sourceRect(for: captureRect, displayFrame: display.frame, scale: scaleFactor)
			streamConfig.sourceRect = sourceRect
			captureFrame = visibleFrame
			captureDisplayId = display.displayID
			let size = CaptureGeometry.outputSize(of: sourceRect, scale: scaleFactor)
			streamConfig.width = size.width
			streamConfig.height = size.height
			return (filter, size.width, size.height)
		}

		trackedWindowId = nil
		trackedWindowInitialFrame = nil
		captureFrame = nil
		captureDisplayId = nil
		let displayId = config.displayId ?? CGMainDisplayID()
		guard let display = availableContent.displays.first(where: { $0.displayID == displayId }) else {
			throw NSError(domain: "FrameloCapture", code: 4, userInfo: [NSLocalizedDescriptionKey: "Display not found"])
		}

		let filter = SCContentFilter(
			display: display,
			excludingApplications: excludedApplications,
			exceptingWindows: []
		)
		let size = CaptureGeometry.outputSize(
			ofDisplayBounds: CGDisplayBounds(display.displayID),
			scale: Self.scaleFactor(for: display.displayID)
		)
		streamConfig.width = size.width
		streamConfig.height = size.height
		return (filter, size.width, size.height)
	}

	/// The screen file's writer with its video input (HEVC where only that has hardware,
	/// else H.264) and the inline audio track.
	private func makeScreenWriter(
		config: CaptureConfig,
		width outputWidth: Int,
		height outputHeight: Int,
		fps: Int,
		hardwareCodec: AVVideoCodecType?
	) throws -> AVAssetWriter {
		let destinationURL: URL
		if let outputPath = config.outputPath, !outputPath.isEmpty {
			destinationURL = URL(fileURLWithPath: outputPath)
		} else {
			destinationURL = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
				.appendingPathComponent("output_\(Int(Date().timeIntervalSince1970)).mp4")
		}

		outputURL = destinationURL
		let outputFileType: AVFileType = destinationURL.pathExtension.lowercased() == "mp4" ? .mp4 : .mov
		let assetWriter = try makeCrashSafeWriter(url: destinationURL, fileType: outputFileType)
		self.assetWriter = assetWriter
		microphoneOutputURL = nil
		firstSystemAudioSampleTime = nil
		firstMicrophoneSampleTime = nil
		lastSystemAudioPresentationTime = .invalid
		lastMicrophonePresentationTime = .invalid

		let sourceVideoFormat = try CMVideoFormatDescription(
			videoCodecType: CMFormatDescription.MediaSubType(rawValue: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
			width: outputWidth,
			height: outputHeight
		)
		let outputSettings = videoOutputSettings(
			width: outputWidth,
			height: outputHeight,
			fps: fps,
			quality: config.resolvedVideoQuality,
			bitrateScale: config.resolvedBitrateScale
		)

		func makeVideoInput(_ settings: [String: Any]) -> AVAssetWriterInput {
			let input = AVAssetWriterInput(
				mediaType: .video,
				outputSettings: settings,
				sourceFormatHint: sourceVideoFormat
			)
			input.expectsMediaDataInRealTime = true
			return input
		}

		var videoCodec = hardwareCodec ?? .h264
		var videoInput = makeVideoInput(
			videoCodec == .hevc ? hevcVideoSettings(from: outputSettings) : outputSettings
		)
		if videoCodec == .hevc && !assetWriter.canAdd(videoInput) {
			// The writer refused HEVC: record H.264 as before rather than fail the recording.
			videoCodec = .h264
			videoInput = makeVideoInput(outputSettings)
		}
		guard assetWriter.canAdd(videoInput) else {
			throw NSError(domain: "FrameloCapture", code: 7, userInfo: [NSLocalizedDescriptionKey: "Unable to add video writer input"])
		}
		fputs("VIDEO_CODEC \(videoCodec.rawValue) \(outputWidth)x\(outputHeight)\n", stderr)
		fflush(stderr)

		assetWriter.add(videoInput)
		self.videoInput = videoInput

		// Add inline audio track directly to the video so the .mp4 always contains audio.
		// This eliminates the dependency on the post-recording ffmpeg mux step.
		if capturesSystemAudio || capturesMicrophone {
			let inlineAudio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioOutputSettings(bitRate: 192_000))
			inlineAudio.expectsMediaDataInRealTime = true
			if assetWriter.canAdd(inlineAudio) {
				assetWriter.add(inlineAudio)
				self.inlineAudioInput = inlineAudio
				assetWriter.metadata = inlineAudioMetadata(
					capturesSystemAudio: capturesSystemAudio,
					capturesMicrophone: capturesMicrophone
				)
			}
		}
		return assetWriter
	}

	/// The system audio and microphone files next to the recording, when both are captured
	/// (or system audio alone); they start writing straight away.
	private func makeAudioSidecarWriters(config: CaptureConfig) throws {
		if writesSystemAudioToSeparateTrack {
			guard let systemAudioOutputPath = config.systemAudioOutputPath, !systemAudioOutputPath.isEmpty else {
				throw NSError(domain: "FrameloCapture", code: 11, userInfo: [NSLocalizedDescriptionKey: "Missing system audio output path for audio capture"])
			}

			let systemAudioURL = URL(fileURLWithPath: systemAudioOutputPath)
			let systemAudioWriter = try makeCrashSafeWriter(url: systemAudioURL, fileType: .m4a)
			let systemAudioInput = AVAssetWriterInput(mediaType: .audio, outputSettings: audioOutputSettings(bitRate: 160_000))
			systemAudioInput.expectsMediaDataInRealTime = true

			guard systemAudioWriter.canAdd(systemAudioInput) else {
				throw NSError(domain: "FrameloCapture", code: 12, userInfo: [NSLocalizedDescriptionKey: "Unable to add system audio writer input"])
			}

			systemAudioWriter.add(systemAudioInput)
			self.systemAudioWriter = systemAudioWriter
			self.systemAudioInput = systemAudioInput

			guard systemAudioWriter.startWriting() else {
				throw NSError(domain: "FrameloCapture", code: 13, userInfo: [NSLocalizedDescriptionKey: systemAudioWriter.error?.localizedDescription ?? "Unable to start system audio writing"])
			}

			systemAudioWriter.startSession(atSourceTime: .zero)
		}

		if writesMicrophoneToSeparateTrack {
			guard let microphoneOutputPath = config.microphoneOutputPath, !microphoneOutputPath.isEmpty else {
				throw NSError(domain: "FrameloCapture", code: 14, userInfo: [NSLocalizedDescriptionKey: "Missing microphone output path for microphone capture"])
			}

			let microphoneURL = URL(fileURLWithPath: microphoneOutputPath)
			microphoneOutputURL = microphoneURL
			let microphoneWriter = try makeCrashSafeWriter(url: microphoneURL, fileType: .m4a)
			let microphoneInput = AVAssetWriterInput(mediaType: .audio, outputSettings: audioOutputSettings(bitRate: 128_000))
			microphoneInput.expectsMediaDataInRealTime = true

			guard microphoneWriter.canAdd(microphoneInput) else {
				throw NSError(domain: "FrameloCapture", code: 15, userInfo: [NSLocalizedDescriptionKey: "Unable to add microphone writer input"])
			}

			microphoneWriter.add(microphoneInput)
			self.microphoneOnlyWriter = microphoneWriter
			self.microphoneOnlyInput = microphoneInput

			guard microphoneWriter.startWriting() else {
				throw NSError(domain: "FrameloCapture", code: 16, userInfo: [NSLocalizedDescriptionKey: microphoneWriter.error?.localizedDescription ?? "Unable to start microphone audio writing"])
			}

			microphoneWriter.startSession(atSourceTime: .zero)
		}
	}

	/// Starts the stream with its screen and audio outputs, and the webcam just before it.
	private func startStream(filter: SCContentFilter, configuration streamConfig: SCStreamConfiguration, config: CaptureConfig) async throws {
		let stream = SCStream(filter: filter, configuration: streamConfig, delegate: self)
		self.stream = stream
		try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
		if capturesSystemAudio {
			try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: audioQueue)
		}
		if capturesMicrophone {
			guard let microphoneOutputType = SCStreamOutputType(rawValue: microphoneOutputTypeRawValue) else {
				throw NSError(
					domain: "FrameloCapture",
					code: 17,
					userInfo: [NSLocalizedDescriptionKey: "Microphone stream output type is unavailable"]
				)
			}
			try stream.addStreamOutput(self, type: microphoneOutputType, sampleHandlerQueue: audioQueue)
		}
		if let webcamOutputPath = config.webcamOutputPath, !webcamOutputPath.isEmpty {
			await startWebcam(config: config, outputPath: webcamOutputPath)
		}
		try await stream.startCapture()
	}

	/// Starts native webcam capture. A camera problem never fails the screen recording: it
	/// prints WEBCAM_CAPTURE_UNAVAILABLE and the app records the webcam the old way.
	private func startWebcam(config: CaptureConfig, outputPath: String) async {
		func unavailable(_ reason: String) {
			print("WEBCAM_CAPTURE_UNAVAILABLE \(reason)")
			fflush(stdout)
		}
		guard await WebcamRecorder.cameraAccessGranted() else {
			return unavailable("camera access denied")
		}
		guard let device = WebcamRecorder.resolveDevice(label: config.webcamLabel, uniqueID: config.webcamDeviceId) else {
			return unavailable("camera not found")
		}
		let recorder = WebcamRecorder(device: device, outputURL: URL(fileURLWithPath: outputPath), queue: queue) { [unowned self] hostTime in
			self.webcamFileTime(hostTime: hostTime)
		}
		do {
			try recorder.start()
		} catch {
			return unavailable(error.localizedDescription)
		}
		webcamRecorder = recorder
		print("WEBCAM_CAPTURE_STARTED \(device.localizedName)")
		fflush(stdout)
	}

	/// The screen file's time for a webcam frame at `hostTime`, on `queue`.
	private func webcamFileTime(hostTime: CMTime) -> CMTime? {
		guard isRecording else { return nil }
		return timeline.webcamFileTime(atHostTime: hostTime)
	}

	private static func resolveMicrophoneCaptureDeviceID(config: CaptureConfig) -> String? {
		let audioDevices = AVCaptureDevice.devices(for: .audio).map {
			(name: $0.localizedName, uniqueID: $0.uniqueID)
		}
		return MicrophoneMatching.matchMicrophoneDeviceID(
			label: config.microphoneLabel,
			deviceId: config.microphoneDeviceId,
			devices: audioDevices
		)
	}

	private func supportsNativeMicrophoneCapture(streamConfig: SCStreamConfiguration) -> Bool {
		let supportsConfigSelector = streamConfig.responds(to: Selector(("setCaptureMicrophone:")))
		let supportsDeviceSelector = streamConfig.responds(to: Selector(("setMicrophoneCaptureDeviceID:")))
		let supportsOutputType = SCStreamOutputType(rawValue: microphoneOutputTypeRawValue) != nil
		return supportsConfigSelector && supportsDeviceSelector && supportsOutputType
	}

	static func scaleFactor(for displayId: CGDirectDisplayID) -> Int {
		guard let mode = CGDisplayCopyDisplayMode(displayId) else {
			return 1
		}
		return max(1, mode.pixelWidth / max(1, mode.width))
	}
}
