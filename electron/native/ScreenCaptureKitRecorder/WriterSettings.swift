import AVFoundation
import Foundation
import VideoToolbox

let fallbackBitsPerPixel = 0.08

/// How often every capture file gets a movie fragment. Without fragments the sample
/// tables are written only by `finishWriting()`, so a killed helper (or a crashed or
/// powered-off Mac) leaves an mdat with no moov atom that nothing can open. With them,
/// at most the last couple of seconds are lost, and Electron remuxes the file into a
/// regular MP4 on the next launch. A clean `finishWriting()` still writes a full moov.
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/recording/src/output_pipeline/macos_fragmented_m4s.rs
let crashSafeMovieFragmentInterval = CMTime(seconds: 2, preferredTimescale: 600)

/// Every capture file (screen, both audio sidecars, webcam) is made here, so each one
/// gets movie fragments before it starts writing.
func makeCrashSafeWriter(url: URL, fileType: AVFileType) throws -> AVAssetWriter {
	let writer = try AVAssetWriter(url: url, fileType: fileType)
	writer.movieFragmentInterval = crashSafeMovieFragmentInterval
	return writer
}

/// True when a hardware encoder can open a session for `codec` at this exact size.
/// Apple's H.264 hardware encoders stop at 4096 px wide, so a 4112 x 2658 Retina display
/// has no H.264 hardware; HEVC hardware goes higher.
func hardwareVideoEncoderAvailable(_ codec: CMVideoCodecType, width: Int, height: Int) -> Bool {
	var session: VTCompressionSession?
	let status = VTCompressionSessionCreate(
		allocator: nil,
		width: Int32(width),
		height: Int32(height),
		codecType: codec,
		encoderSpecification: [
			kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: true,
		] as CFDictionary,
		imageBufferAttributes: nil,
		compressedDataAllocator: nil,
		outputCallback: nil,
		refcon: nil,
		compressionSessionOut: &session
	)
	if let session {
		VTCompressionSessionInvalidate(session)
	}
	return status == noErr
}

/// H.264 when the hardware encoder takes this size. Otherwise HEVC when its hardware
/// encoder does, because software H.264 at full Retina size uses several CPU cores
/// and drops frames. H.264 in software stays the last resort.
func preferredVideoCodec(width: Int, height: Int) -> AVVideoCodecType {
	hardwareVideoCodec(width: width, height: height) ?? .h264
}

/// The codec `preferredVideoCodec` picks when a hardware encoder takes this size, else nil.
func hardwareVideoCodec(width: Int, height: Int) -> AVVideoCodecType? {
	if hardwareVideoEncoderAvailable(kCMVideoCodecType_H264, width: width, height: height) {
		return .h264
	}
	if hardwareVideoEncoderAvailable(kCMVideoCodecType_HEVC, width: width, height: height) {
		return .hevc
	}
	return nil
}

/// Apple's H.264 hardware encoders stop at 4096 px on either side.
let h264MaxDimension = 4096

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/recording/src/resolution_limits.rs
/// The largest even size within `maxDimension` on both sides with the same aspect ratio,
/// or nil when `width` x `height` already fits.
func gpuCompatibleCaptureSize(width: Int, height: Int, maxDimension: Int) -> (width: Int, height: Int)? {
	guard width > maxDimension || height > maxDimension, width > 0, height > 0 else { return nil }
	let aspectRatio = Double(width) / Double(height)
	var targetWidth: Int
	var targetHeight: Int
	if width >= height {
		targetWidth = min(maxDimension, width)
		targetHeight = Int((Double(targetWidth) / aspectRatio).rounded())
		if targetHeight > maxDimension {
			targetHeight = maxDimension
			targetWidth = min(maxDimension, Int((Double(targetHeight) * aspectRatio).rounded()))
		}
	} else {
		targetHeight = min(maxDimension, height)
		targetWidth = Int((Double(targetHeight) * aspectRatio).rounded())
		if targetWidth > maxDimension {
			targetWidth = maxDimension
			targetHeight = min(maxDimension, Int((Double(targetWidth) / aspectRatio).rounded()))
		}
	}
	return (max(2, targetWidth & ~1), max(2, targetHeight & ~1))
}

/// The size to record at and its hardware codec. Only when no hardware encoder takes the
/// full size does ScreenCaptureKit scale it down, on the GPU, instead of the CPU encoding
/// every full-size frame in software.
func encodableCaptureSize(width: Int, height: Int) -> (width: Int, height: Int, hardwareCodec: AVVideoCodecType?) {
	let hardwareCodec = hardwareVideoCodec(width: width, height: height)
	guard hardwareCodec == nil,
		  let limited = gpuCompatibleCaptureSize(width: width, height: height, maxDimension: h264MaxDimension) else {
		return (width, height, hardwareCodec)
	}
	return (limited.width, limited.height, hardwareVideoCodec(width: limited.width, height: limited.height))
}

/// Switches the H.264 recording settings to HEVC. It keeps the quality or bit rate,
/// key frame interval and frame rate, so files stay about the same size.
func hevcVideoSettings(from h264Settings: [String: Any]) -> [String: Any] {
	var settings = h264Settings
	settings[AVVideoCodecKey] = AVVideoCodecType.hevc
	var compression = settings[AVVideoCompressionPropertiesKey] as? [String: Any] ?? [:]
	compression.removeValue(forKey: AVVideoH264EntropyModeKey)
	compression[AVVideoProfileLevelKey] = kVTProfileLevel_HEVC_Main_AutoLevel as String
	settings[AVVideoCompressionPropertiesKey] = compression
	return settings
}

/// H.264 at a constant quality: static or slowly changing screen content costs a
/// fraction of an average-bitrate target, and text stays sharp after scrolling or
/// window switches. Without B-frames and with a keyframe at least every 60 frames,
/// an editor seek decodes at most ~1 s of motion (p90 ~70 ms at 3440x1440); still
/// content, which ScreenCaptureKit delivers as few frames, keeps 2 s keyframes.
func videoOutputSettings(width: Int, height: Int, fps: Int, quality: Double, bitrateScale: Double) -> [String: Any] {
	var compression: [String: Any] = [
		AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
		AVVideoH264EntropyModeKey: AVVideoH264EntropyModeCABAC,
		AVVideoExpectedSourceFrameRateKey: fps,
		AVVideoMaxKeyFrameIntervalKey: targetCaptureFPS,
		AVVideoMaxKeyFrameIntervalDurationKey: 2.0,
		AVVideoAllowFrameReorderingKey: false,
	]
	if supportsConstantQualityEncoding(width: width, height: height) {
		compression[AVVideoQualityKey] = quality
	} else {
		compression[AVVideoAverageBitRateKey] = Int(Double(width * height * fps) * fallbackBitsPerPixel * bitrateScale)
	}
	return [
		AVVideoCodecKey: AVVideoCodecType.h264,
		AVVideoWidthKey: width,
		AVVideoHeightKey: height,
		AVVideoColorPropertiesKey: [
			AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
			AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
			AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
		],
		AVVideoEncoderSpecificationKey: [
			kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder as String: true,
		],
		AVVideoCompressionPropertiesKey: compression,
	]
}

/// Apple silicon's media engine honours `Quality` for H.264; older encoders fall
/// back to an average bitrate comparable to the previous 4K preset.
func supportsConstantQualityEncoding(width: Int, height: Int) -> Bool {
	#if arch(arm64)
	// Every Apple silicon encoder supports it, and asking VideoToolbox instantiates
	// an encoder: 60-80 ms on the record-start path.
	return true
	#else
	var encoderID: CFString?
	var properties: CFDictionary?
	let specification = [
		kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: true,
	] as CFDictionary
	guard VTCopySupportedPropertyDictionaryForEncoder(
		width: Int32(width),
		height: Int32(height),
		codecType: kCMVideoCodecType_H264,
		encoderSpecification: specification,
		encoderIDOut: &encoderID,
		supportedPropertiesOut: &properties
	) == noErr, let properties = properties as? [String: Any] else {
		return false
	}
	return properties[kVTCompressionPropertyKey_Quality as String] != nil
	#endif
}

func audioOutputSettings(bitRate: Int) -> [String: Any] {
	[
		AVFormatIDKey: kAudioFormatMPEG4AAC,
		AVSampleRateKey: 48_000,
		AVNumberOfChannelsKey: 2,
		AVEncoderBitRateKey: bitRate,
	]
}

/// Without system audio the inline track holds only the microphone (no sidecar is
/// written then). The comment says so, so the editor can treat that track as the
/// microphone ("Clean up voice"); see `hasInlineMicrophoneAudio` in inlineAudioSource.ts.
func inlineAudioMetadata(capturesSystemAudio: Bool, capturesMicrophone: Bool) -> [AVMetadataItem] {
	guard capturesMicrophone && !capturesSystemAudio else { return [] }
	let value = "framelo:inline-audio=microphone"

	// Standard iTunes comment (`moov/udta/meta/ilst/©cmt`): written by AVAssetWriter on
	// `.mov` across all macOS versions and on `.mp4` starting in macOS 26.
	let iTunesComment = AVMutableMetadataItem()
	iTunesComment.identifier = .iTunesMetadataUserComment
	iTunesComment.value = value as NSString

	// ISO user-data `©cmt` (`moov/udta/©cmt`): macOS 14/15's AVAssetWriter silently drops
	// `.iTunes` metadata on `.mp4`, but writes `.isoUserData` raw 4CC boxes, which FFmpeg
	// also reads as `comment` and preserves across crash-recovery remuxes.
	let isoComment = AVMutableMetadataItem()
	isoComment.keySpace = .isoUserData
	isoComment.key = NSNumber(value: 0xA9636D74 as UInt32)
	isoComment.dataType = kCMMetadataBaseDataType_RawData as String
	isoComment.value = Data(value.utf8) as NSData

	return [iTunesComment, isoComment]
}
