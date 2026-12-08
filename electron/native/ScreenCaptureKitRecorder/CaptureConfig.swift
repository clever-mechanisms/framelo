import CoreGraphics
import Foundation

/// The JSON the app starts the helper with (`buildNativeCaptureConfig` in
/// electron/ipc/recording/nativeCaptureConfig.ts).
struct CaptureConfig: Codable {
	let fps: Int?
	/// Recording quality preset from Preferences: the constant-quality level, and the
	/// factor on the average bitrate where constant quality is unavailable.
	let videoQuality: Double?
	let videoBitrateScale: Double?
	let displayId: CGDirectDisplayID?
	let windowId: UInt32?
	let windowX: Double?
	let windowY: Double?
	let windowWidth: Double?
	let windowHeight: Double?
	/// A fixed area of `displayId` in global display points (top-left origin).
	let regionX: Double?
	let regionY: Double?
	let regionWidth: Double?
	let regionHeight: Double?
	let outputPath: String?
	let capturesSystemAudio: Bool?
	let capturesMicrophone: Bool?
	let systemAudioOutputPath: String?
	let microphoneDeviceId: String?
	let microphoneLabel: String?
	let microphoneOutputPath: String?
	let excludedProcessIds: [Int32]?
	/// When set, the camera is recorded natively to this file (see WebcamRecorder).
	let webcamOutputPath: String?
	let webcamDeviceId: String?
	let webcamLabel: String?
}

let targetCaptureFPS = 60
/// Constant-quality level for the H.264 encoder. 0.75 measured 47-48 dB luma PSNR on
/// scrolling and typing screen content at roughly a quarter of the previous 4K preset's size.
let constantQualityEncodingLevel = 0.75

extension CaptureConfig {
	/// The requested frame rate, or 60 when it is missing or out of range.
	var resolvedFPS: Int {
		fps.flatMap { (1...Int(Int32.max)).contains($0) ? $0 : nil } ?? targetCaptureFPS
	}

	var resolvedVideoQuality: Double {
		videoQuality.flatMap { (0.1...1).contains($0) ? $0 : nil } ?? constantQualityEncodingLevel
	}

	var resolvedBitrateScale: Double {
		videoBitrateScale.flatMap { (0.25...4).contains($0) ? $0 : nil } ?? 1
	}

	/// The window's visible frame as the app measured it (Accessibility reports the
	/// visible frame at the native border), or nil when it is incomplete or empty.
	var visibleWindowFrame: CGRect? {
		guard let x = windowX,
			  let y = windowY,
			  let width = windowWidth,
			  let height = windowHeight,
			  width > 0,
			  height > 0 else { return nil }
		return CGRect(x: x, y: y, width: width, height: height)
	}

	/// The fixed display area to record, or nil when it is incomplete or empty.
	var regionFrame: CGRect? {
		guard let x = regionX,
			  let y = regionY,
			  let width = regionWidth,
			  let height = regionHeight,
			  width > 0,
			  height > 0 else { return nil }
		return CGRect(x: x, y: y, width: width, height: height)
	}

	/// True when the app asked for one particular microphone (by label or device ID).
	var requestsSpecificMicrophone: Bool {
		let requestedLabel = microphoneLabel?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
		let requestedDeviceID = microphoneDeviceId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
		return !requestedLabel.isEmpty || !requestedDeviceID.isEmpty
	}
}

/// Resolves the app's microphone choice to an AVFoundation device. Chromium's deviceId is
/// an opaque hash and can never match AVFoundation's uniqueID, so the localized name is
/// the main bridge between the two.
enum MicrophoneMatching {
	/// Matches a unique exact label first, then a known device ID, and only then the
	/// label without its transport suffix, because that last step is a name
	/// heuristic and must not override a precise identifier. Ambiguous names never
	/// select the first device; the browser can resolve its exact opaque device ID.
	static func matchMicrophoneDeviceID(
		label: String?,
		deviceId: String?,
		devices: [(name: String, uniqueID: String)]
	) -> String? {
		let label = label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
		let exactMatches = label.isEmpty ? [] : devices.filter { $0.name == label }
		if exactMatches.count == 1 { return exactMatches[0].uniqueID }

		let deviceId = deviceId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
		if !deviceId.isEmpty, devices.contains(where: { $0.uniqueID == deviceId }) {
			return deviceId
		}

		// An ambiguous full name must not resolve to a different device just
		// because part of its real name resembles a Chromium transport suffix.
		if exactMatches.count > 1 { return nil }

		if let undecoratedName = undecoratedMicrophoneName(forLabel: label) {
			let matches = devices.filter { $0.name == undecoratedName }
			if matches.count == 1 { return matches[0].uniqueID }
		}

		return nil
	}

	/// The label comes from Chromium's `enumerateDevices()`, which appends a
	/// transport suffix to the CoreAudio name — "Shure MV7 (14ed:1012)",
	/// "MacBook Pro Microphone (Built-in)", "BlackHole 16ch (Virtual)" — so it
	/// rarely equals `localizedName` as-is.  Without the undecorated name the
	/// selection is silently ignored and the system default input is recorded.
	static func undecoratedMicrophoneName(forLabel label: String) -> String? {
		guard label.hasSuffix(")"), let suffixStart = label.range(of: " (", options: .backwards) else {
			return nil
		}
		let undecoratedName = label[..<suffixStart.lowerBound].trimmingCharacters(in: .whitespaces)
		return undecoratedName.isEmpty ? nil : undecoratedName
	}
}
