import AVFoundation
import CoreMedia
import Foundation

/// Detaches audio from ScreenCaptureKit's buffer pool before the recorder queue
/// consumes it. Bound the handoff as well as the writer queue: stalled video work
/// must neither exhaust the capture pool nor retain unlimited PCM in closures.
final class AudioSampleHandoff {
	private let lock = NSLock()
	private var pendingBytes = 0
	private var pendingBuffers = 0
	private var pendingDurationByType: [Int: Double] = [:]
	private var droppedBuffers = 0
	private var peakBytes = 0
	private var peakDurationPerType = 0.0

	var statistics: (dropped: Int, pending: Int, peakBytes: Int, peakDurationPerType: Double) {
		lock.lock()
		defer { lock.unlock() }
		return (droppedBuffers, pendingBuffers, peakBytes, peakDurationPerType)
	}

	func enqueue(_ sample: CMSampleBuffer, type: Int, on destination: DispatchQueue, consume: @escaping (CMSampleBuffer) -> Void) {
		guard sample.isValid, let original = sample.dataBuffer,
			  let format = sample.formatDescription,
			  let asbd = format.audioStreamBasicDescription,
			  asbd.mFormatID == kAudioFormatLinearPCM,
			  asbd.mSampleRate.isFinite, asbd.mSampleRate > 0 else {
			lock.lock(); droppedBuffers += 1; lock.unlock()
			return
		}
		let bytes = original.dataLength
		let duration = Double(sample.numSamples) / asbd.mSampleRate
		lock.lock()
		let pendingDuration = pendingDurationByType[type, default: 0]
		guard pendingBuffers < 512, duration.isFinite, duration >= 0,
			  pendingDuration + duration <= 2.0,
			  bytes <= 4 * 1024 * 1024 - pendingBytes else {
			droppedBuffers += 1
			lock.unlock()
			return
		}
		pendingBuffers += 1
		pendingBytes += bytes
		pendingDurationByType[type] = pendingDuration + duration
		peakBytes = max(peakBytes, pendingBytes)
		peakDurationPerType = max(peakDurationPerType, pendingDuration + duration)
		lock.unlock()

		// A shallow CMSampleBuffer copy still holds SCK's storage. Copy the PCM
		// block itself, retaining the original format and presentation timestamp.
		var ownedBlock: CMBlockBuffer?
		var ownedSample: CMSampleBuffer?
		let copiedBlock = CMBlockBufferCreateContiguous(
			allocator: nil, sourceBuffer: original, blockAllocator: nil, customBlockSource: nil,
			offsetToData: 0, dataLength: bytes, flags: kCMBlockBufferAlwaysCopyDataFlag,
			blockBufferOut: &ownedBlock)
		if copiedBlock == noErr, let ownedBlock {
			_ = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
				allocator: nil, dataBuffer: ownedBlock, formatDescription: format,
				sampleCount: sample.numSamples, presentationTimeStamp: sample.presentationTimeStamp,
				packetDescriptions: nil, sampleBufferOut: &ownedSample)
		}
		guard let ownedSample else {
			lock.lock(); droppedBuffers += 1; lock.unlock()
			release(bytes: bytes, duration: duration, type: type)
			return
		}
		destination.async {
			defer { self.release(bytes: bytes, duration: duration, type: type) }
			consume(ownedSample)
		}
	}

	private func release(bytes: Int, duration: Double, type: Int) {
		lock.lock()
		pendingBuffers -= 1
		pendingBytes -= bytes
		pendingDurationByType[type] = max(0, pendingDurationByType[type, default: 0] - duration)
		lock.unlock()
	}
}

/// Keeps short encoder stalls from losing speech. If the bounded queue fills, later
/// timestamps restore the missing interval as silence rather than compacting AAC audio.
/// Accessed only on the recorder queue, or after capture has stopped during finish.
final class AudioSampleQueue {
	private struct Pending {
		let buffer: CMSampleBuffer
		let time: CMTime
		let duration: Double
		let bytes: Int
	}
	private let isReady: () -> Bool
	private let canWrite: () -> Bool
	private let appendSample: (CMSampleBuffer) -> Bool
	private var pending: [Pending] = []
	private var queuedDuration = 0.0
	private var queuedBytes = 0
	private var lastFormat: CMFormatDescription?
	private var failure: Error?
	private(set) var endTime = CMTime.zero
	private(set) var droppedBuffers = 0
	private(set) var silenceFrames: Int64 = 0
	private(set) var peakQueuedBytes = 0
	private(set) var peakQueuedDuration = 0.0

	init(isReady: @escaping () -> Bool, canWrite: @escaping () -> Bool, append: @escaping (CMSampleBuffer) -> Bool) {
		self.isReady = isReady
		self.canWrite = canWrite
		self.appendSample = append
	}

	func enqueue(_ buffer: CMSampleBuffer, at time: CMTime) {
		drain()
		guard failure == nil,
			let format = buffer.formatDescription,
			let asbd = format.audioStreamBasicDescription,
			asbd.mFormatID == kAudioFormatLinearPCM,
			asbd.mSampleRate.isFinite, asbd.mSampleRate > 0, asbd.mSampleRate <= Double(Int32.max),
			time.isValid, time.seconds.isFinite else {
			failure = failure ?? audioError("Invalid PCM audio buffer")
			return
		}
		lastFormat = format
		let duration = Double(buffer.numSamples) / asbd.mSampleRate
		let bytes = buffer.dataBuffer?.dataLength ?? buffer.totalSampleSize
		// Bound both media time and retained memory, even with unusual input formats.
		guard pending.count < 256, queuedDuration + duration <= 2.0,
			bytes <= 4 * 1024 * 1024 - queuedBytes else {
			droppedBuffers += 1
			return
		}
		pending.append(Pending(buffer: buffer, time: time, duration: duration, bytes: bytes))
		queuedDuration += duration
		queuedBytes += bytes
		peakQueuedBytes = max(peakQueuedBytes, queuedBytes)
		peakQueuedDuration = max(peakQueuedDuration, queuedDuration)
		drain()
	}

	/// Pads the end too: a final dropped buffer has no later timestamp to reveal its gap.
	func finish(at targetTime: CMTime, timeout: TimeInterval = 5.0) async -> Error? {
		var deadline = ProcessInfo.processInfo.systemUptime + timeout
		while failure == nil {
			if Task.isCancelled { failure = CancellationError(); break }
			let previousEnd = endTime
			drain(until: targetTime)
			if pending.isEmpty {
				if let format = lastFormat {
					fillSilence(to: targetTime, format: format)
				}
				if failure != nil || lastFormat == nil || endTime >= targetTime {
					break
				}
			}
			if endTime > previousEnd {
				// Timeout means stalled, not successfully restoring a long quiet interval.
				deadline = ProcessInfo.processInfo.systemUptime + timeout
				await Task.yield()
				continue
			}
			if ProcessInfo.processInfo.systemUptime >= deadline {
				failure = audioError("Audio encoder did not drain before finalization")
				break
			}
			do { try await Task.sleep(nanoseconds: 10_000_000) }
			catch { failure = error }
		}
		pending.removeAll()
		queuedDuration = 0
		queuedBytes = 0
		return failure
	}

	private func drain(until limit: CMTime? = nil) {
		guard failure == nil else { return }
		guard canWrite() else {
			failure = audioError("Audio writer stopped accepting data")
			pending.removeAll()
			queuedDuration = 0
			queuedBytes = 0
			return
		}
		while let next = pending.first, failure == nil {
			if let limit, next.time >= limit || endTime >= limit {
				removeFirst()
				continue
			}
			guard isReady() else { return }
			guard let format = next.buffer.formatDescription,
				let asbd = format.audioStreamBasicDescription else {
				failure = audioError("Missing audio format")
				return
			}
			let rate = CMTimeScale(asbd.mSampleRate)
			guard fillSilence(to: next.time, format: format) else { return }
			guard failure == nil, isReady() else { return }
			// Trim overlapping or repeated samples instead of writing time twice.
			let overlap = Int(min(Double(next.buffer.numSamples), max(0, ((endTime - next.time).seconds * asbd.mSampleRate).rounded())))
			let skip = overlap <= 1 ? 0 : overlap // CMTime(seconds:) can round adjacent timestamps by one frame.
			let remainingFrames = next.buffer.numSamples - skip
			let count = limit.map { Int(min(Double(remainingFrames), max(0, (($0 - endTime).seconds * asbd.mSampleRate).rounded()))) } ?? remainingFrames
			if count > 0 {
				do {
					let buffer: CMSampleBuffer
					if skip > 0 || count < next.buffer.numSamples {
						let pcmFormat = AVAudioFormat(cmAudioFormatDescription: format)
						guard let pcm = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: AVAudioFrameCount(count)) else {
							throw audioError("Cannot allocate trimmed audio")
						}
						pcm.frameLength = AVAudioFrameCount(count)
						guard CMSampleBufferCopyPCMDataIntoAudioBufferList(next.buffer, at: Int32(skip), frameCount: Int32(count), into: pcm.mutableAudioBufferList) == noErr,
							let slice = makeSample(pcm, format: format, at: endTime) else { throw audioError("Cannot trim overlapping audio") }
						buffer = slice
					} else { buffer = next.buffer }
					let timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: rate), presentationTimeStamp: endTime, decodeTimeStamp: .invalid)
					let retimed = try CMSampleBuffer(copying: buffer, withNewTiming: [timing])
					guard appendSample(retimed) else { throw audioError("Cannot append audio") }
					endTime = endTime + CMTime(value: Int64(buffer.numSamples), timescale: rate)
				} catch { failure = error; return }
			}
			removeFirst()
		}
	}

	private func removeFirst() {
		let next = pending.removeFirst()
		queuedDuration = max(0, queuedDuration - next.duration)
		queuedBytes -= next.bytes
	}

	@discardableResult
	private func fillSilence(to target: CMTime, format: CMFormatDescription) -> Bool {
		guard let asbd = format.audioStreamBasicDescription else { return false }
		let rate = CMTimeScale(asbd.mSampleRate)
		// Bound work as well as memory. Long gaps resume on the next callback or finish poll.
		var chunksRemaining = 16
		while isReady(), failure == nil, chunksRemaining > 0 {
			chunksRemaining -= 1
			let frames = Int64(min(4096, max(0, ((target - endTime).seconds * asbd.mSampleRate).rounded())))
			guard frames > 0 else {
				// Avoid sub-sample rounding leaving finish in a retry loop.
				if target > endTime { endTime = target }
				return true
			}
			let pcmFormat = AVAudioFormat(cmAudioFormatDescription: format)
			guard let pcm = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: AVAudioFrameCount(frames)) else {
				failure = audioError("Cannot allocate audio silence")
				return false
			}
			pcm.frameLength = AVAudioFrameCount(frames)
			for buffer in UnsafeMutableAudioBufferListPointer(pcm.mutableAudioBufferList) {
				buffer.mData?.initializeMemory(as: UInt8.self, repeating: 0, count: Int(buffer.mDataByteSize))
			}
			guard let silence = makeSample(pcm, format: format, at: endTime), appendSample(silence) else {
				failure = audioError("Cannot write audio silence")
				return false
			}
			endTime = endTime + CMTime(value: frames, timescale: rate)
			silenceFrames += frames
		}
		return endTime >= target
	}

	private func makeSample(_ pcm: AVAudioPCMBuffer, format: CMFormatDescription, at time: CMTime) -> CMSampleBuffer? {
		var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(pcm.format.sampleRate)), presentationTimeStamp: time, decodeTimeStamp: .invalid)
		var sample: CMSampleBuffer?
		guard CMSampleBufferCreate(allocator: kCFAllocatorDefault, dataBuffer: nil,
			dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: format,
			sampleCount: Int(pcm.frameLength), sampleTimingEntryCount: 1, sampleTimingArray: &timing,
			sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &sample) == noErr,
			let sample,
			CMSampleBufferSetDataBufferFromAudioBufferList(sample, blockBufferAllocator: nil,
				blockBufferMemoryAllocator: nil, flags: 0, bufferList: pcm.audioBufferList) == noErr else { return nil }
		return sample
	}

	private func audioError(_ message: String) -> Error {
		NSError(domain: "FrameloCapture", code: 17, userInfo: [NSLocalizedDescriptionKey: message])
	}
}
