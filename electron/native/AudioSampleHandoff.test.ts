import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

// Run the production handoff on real dispatch queues with actual PCM buffers.
// No screen or microphone capture is needed for this ownership/overload test.
describe.skipIf(!swiftcAvailable)("native audio sample handoff", () => {
	let probe: SwiftProbe | undefined;
	let result: {
		copies: Array<{
			interleaved: boolean;
			first: number;
			last: number;
			time: number;
			frames: number;
		}>;
		dual: {
			pending: number;
			dropped: number;
			peakBytes: number;
			peakDuration: number;
			consumed: number;
			released: number;
		};
		bytes: {
			pending: number;
			dropped: number;
			peakBytes: number;
			peakDuration: number;
			consumed: number;
			released: number;
		};
	};
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"audio-handoff",
			["AudioSamples.swift"],
			String.raw`
import Foundation
import AVFoundation
func sample(channels: AVAudioChannelCount = 2, interleaved: Bool = false, rate: Double = 48000) -> CMSampleBuffer {
 let format = AVAudioFormat(commonFormat:.pcmFormatFloat32,sampleRate:rate,channels:channels,interleaved:interleaved)!
 let frames=Int(rate/50)
 let pcm = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:AVAudioFrameCount(frames))!; pcm.frameLength=AVAudioFrameCount(frames)
 for channel in 0..<Int(channels) {
  for frame in 0..<frames { pcm.floatChannelData![interleaved ? 0 : channel][interleaved ? frame*Int(channels)+channel : frame] = channel == 0 ? 0.25 : -0.5 }
 }
 var timing=CMSampleTimingInfo(duration:CMTime(value:1,timescale:CMTimeScale(rate)),presentationTimeStamp:CMTime(value:7,timescale:10),decodeTimeStamp:.invalid)
 var buffer:CMSampleBuffer?
 precondition(CMSampleBufferCreate(allocator:nil,dataBuffer:nil,dataReady:false,makeDataReadyCallback:nil,refcon:nil,formatDescription:format.formatDescription,sampleCount:frames,sampleTimingEntryCount:1,sampleTimingArray:&timing,sampleSizeEntryCount:0,sampleSizeArray:nil,sampleBufferOut:&buffer)==noErr)
 precondition(CMSampleBufferSetDataBufferFromAudioBufferList(buffer!,blockBufferAllocator:nil,blockBufferMemoryAllocator:nil,flags:0,bufferList:pcm.audioBufferList)==noErr)
 return buffer!
}
var copies:[[String:Any]]=[]
for interleaved in [false,true] {
 let delivery=AudioSampleHandoff(), queue=DispatchQueue(label:"copy"), gate=DispatchSemaphore(value:0)
 queue.async { gate.wait() }
 let original=sample(interleaved:interleaved)
 var copyInfo:[String:Any]=[:]
 delivery.enqueue(original,type:1,on:queue) { owned in
  let decoded=AVAudioPCMBuffer(pcmFormat:AVAudioFormat(cmAudioFormatDescription:owned.formatDescription!),frameCapacity:AVAudioFrameCount(owned.numSamples))!
  decoded.frameLength=AVAudioFrameCount(owned.numSamples)
  precondition(CMSampleBufferCopyPCMDataIntoAudioBufferList(owned,at:0,frameCount:Int32(owned.numSamples),into:decoded.mutableAudioBufferList)==noErr)
  let first=decoded.floatChannelData![0][0]
  let last=decoded.floatChannelData![interleaved ? 0 : 1][interleaved ? owned.numSamples*2-1 : owned.numSamples-1]
  copyInfo=["interleaved":interleaved,"first":first,"last":last,"time":owned.presentationTimeStamp.seconds,"frames":owned.numSamples]
 }
 precondition(CMBlockBufferFillDataBytes(with:0,blockBuffer:original.dataBuffer!,offsetIntoDestination:0,dataLength:original.dataBuffer!.dataLength)==noErr)
 gate.signal(); queue.sync {}
 copies.append(copyInfo)
}
func pressure(_ wide: Bool) -> [String:Any] {
 let delivery=AudioSampleHandoff(), queue=DispatchQueue(label:"pressure"), gate=DispatchSemaphore(value:0)
 queue.async { gate.wait() }
 var consumed=0
 let buffer=sample(rate:wide ? 768000 : 48000)
 for _ in 0..<250 {
  for type in (wide ? [1] : [1,2]) { delivery.enqueue(buffer,type:type,on:queue) { _ in consumed += 1 } }
 }
 let blocked=delivery.statistics
 gate.signal();queue.sync {}
 let released=delivery.statistics.pending
 // Capacity must be reusable after the blocked consumer drains.
 delivery.enqueue(buffer,type:1,on:queue) { _ in consumed += 1 }; queue.sync {}
 return ["pending":blocked.pending,"dropped":blocked.dropped,"peakBytes":blocked.peakBytes,"peakDuration":blocked.peakDurationPerType,"consumed":consumed,"released":released]
}
print(String(data:try! JSONSerialization.data(withJSONObject:["copies":copies,"dual":pressure(false),"bytes":pressure(true)],options:[.sortedKeys]),encoding:.utf8)!)
`,
		);
		result = JSON.parse(probe.output());
	}, 240_000);
	afterAll(() => probe?.dispose());

	it("detaches interleaved and planar PCM while preserving channels, timestamp and sample count", () => {
		expect(result.copies).toEqual(
			[false, true].map((interleaved) => ({
				interleaved,
				first: 0.25,
				last: -0.5,
				time: 0.7,
				frames: 960,
			})),
		);
	});
	it("bounds both audio sources independently while the recorder queue is blocked", () => {
		expect(result.dual.dropped).toBeGreaterThan(0);
		expect(result.dual.peakDuration).toBeLessThanOrEqual(2);
		expect(result.dual.pending).toBeGreaterThanOrEqual(198);
		expect(result.dual.pending).toBeLessThanOrEqual(200);
	});
	it("bounds PCM bytes even when unusually high-rate buffers hit the memory limit first", () => {
		expect(result.bytes.dropped).toBeGreaterThan(0);
		expect(result.bytes.peakBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
		expect(result.bytes.peakDuration).toBeLessThan(2);
	});
	it("releases reservations and accepts new audio after the consumer drains", () => {
		for (const pressure of [result.dual, result.bytes]) {
			expect(pressure.released).toBe(0);
			expect(pressure.consumed).toBe(pressure.pending + 1);
		}
	});
});
