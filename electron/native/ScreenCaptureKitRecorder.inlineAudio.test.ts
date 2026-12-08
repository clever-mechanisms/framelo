import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasInlineMicrophoneAudio } from "../ipc/recording/inlineAudioSource";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

// Compile the production metadata function into a tiny AVAssetWriter program, so the
// helper's tag and the editor's reader are checked against each other on a real MP4.
describe.skipIf(!swiftcAvailable)("recorder inline audio metadata", () => {
	let probe: SwiftProbe | undefined;
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"inline-audio",
			["WriterSettings.swift", "CaptureConfig.swift"],
			`
import AVFoundation
import Foundation
enum Recorder {
	static func write(to path: String, system: Bool, microphone: Bool) throws {
		let url = URL(fileURLWithPath: path)
		let writer = try makeCrashSafeWriter(url: url, fileType: .mp4)
		let input = AVAssetWriterInput(mediaType: .audio, outputSettings: audioOutputSettings(bitRate: 192_000))
		input.expectsMediaDataInRealTime = true
		writer.add(input)
		writer.metadata = inlineAudioMetadata(capturesSystemAudio: system, capturesMicrophone: microphone)
		guard writer.startWriting() else { throw writer.error! }
		writer.startSession(atSourceTime: .zero)
		var format = AudioStreamBasicDescription(
			mSampleRate: 48_000, mFormatID: kAudioFormatLinearPCM,
			mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
			mBytesPerPacket: 8, mFramesPerPacket: 1, mBytesPerFrame: 8,
			mChannelsPerFrame: 2, mBitsPerChannel: 32, mReserved: 0)
		var description: CMAudioFormatDescription?
		CMAudioFormatDescriptionCreate(
			allocator: nil, asbd: &format, layoutSize: 0, layout: nil, magicCookieSize: 0,
			magicCookie: nil, extensions: nil, formatDescriptionOut: &description)
		let frames = 1024
		for index in 0..<20 {
			let samples = [Float](repeating: 0.1, count: frames * 2)
			var block: CMBlockBuffer?
			CMBlockBufferCreateWithMemoryBlock(
				allocator: nil, memoryBlock: nil, blockLength: frames * 8, blockAllocator: nil,
				customBlockSource: nil, offsetToData: 0, dataLength: frames * 8, flags: 0,
				blockBufferOut: &block)
			samples.withUnsafeBytes {
				_ = CMBlockBufferReplaceDataBytes(
					with: $0.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0,
					dataLength: frames * 8)
			}
			var buffer: CMSampleBuffer?
			CMAudioSampleBufferCreateReadyWithPacketDescriptions(
				allocator: nil, dataBuffer: block!, formatDescription: description!,
				sampleCount: frames,
				presentationTimeStamp: CMTime(value: CMTimeValue(index * frames), timescale: 48_000),
				packetDescriptions: nil, sampleBufferOut: &buffer)
			while !input.isReadyForMoreMediaData { usleep(1_000) }
			input.append(buffer!)
		}
		input.markAsFinished()
		let done = DispatchSemaphore(value: 0)
		writer.finishWriting { done.signal() }
		done.wait()
		if let error = writer.error { throw error }
	}
}
let arguments = CommandLine.arguments
try Recorder.write(to: arguments[1], system: arguments[2] == "1", microphone: arguments[3] == "1")
`,
		);
	}, 240_000);
	afterAll(() => probe?.dispose());

	const record = (name: string, system: boolean, microphone: boolean) => {
		const file = join(probe!.directory, name);
		probe!.output([file, system ? "1" : "0", microphone ? "1" : "0"]);
		return file;
	};

	it("marks the MP4 when its own audio is the microphone alone", async () => {
		await expect(hasInlineMicrophoneAudio(record("mic.mp4", false, true))).resolves.toBe(true);
	});

	it("leaves recordings with system audio (alone or with the mic sidecar) unmarked", async () => {
		await expect(hasInlineMicrophoneAudio(record("system.mp4", true, false))).resolves.toBe(
			false,
		);
		await expect(hasInlineMicrophoneAudio(record("both.mp4", true, true))).resolves.toBe(false);
	});
});
