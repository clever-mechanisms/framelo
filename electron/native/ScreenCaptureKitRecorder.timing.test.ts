import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

type Seconds = number | "invalid" | null;

// Drives the recorder's timeline the way the capture callbacks do, with host times in
// seconds: video and audio samples, pause, resume and stop. No capture is involved.
describe.skipIf(!swiftcAvailable)("recorder timeline", () => {
	let probe: SwiftProbe | undefined;
	let report: Record<string, Seconds[]>;
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"capture-timing",
			["CaptureTiming.swift", "CaptureConfig.swift"],
			`
import CoreMedia
import Foundation

func t(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: 1_000_000_000) }
func s(_ time: CMTime?) -> Any {
    guard let time else { return NSNull() }
    return time.isValid ? time.seconds : "invalid"
}
var report: [String: [Any]] = [:]

var timeline = RecordingTimeline()
report["beforeVideo"] = [
    s(timeline.presentationTime(for: t(10), isVideo: false)),
    s(timeline.time(atHostTime: t(10))),
    s(timeline.timeOfStop(now: t(10))),
    s(timeline.webcamFileTime(atHostTime: t(10))),
]
report["running"] = [
    s(timeline.presentationTime(for: t(10), isVideo: true)),
    s(timeline.presentationTime(for: t(10.5), isVideo: false)),
    s(timeline.presentationTime(for: t(9.9), isVideo: false)),
    s(timeline.webcamFileTime(atHostTime: t(11))),
    s(timeline.webcamFileTime(atHostTime: t(9.9))),
    s(timeline.timeOfStop(now: t(11.5))),
]
timeline.pause(at: t(12))
report["paused"] = [
    s(timeline.presentationTime(for: t(12.5), isVideo: true)),
    s(timeline.presentationTime(for: t(12.5), isVideo: false)),
    s(timeline.timeOfStop(now: t(14))),
    s(timeline.webcamFileTime(atHostTime: t(12.5))),
]
timeline.resume()
report["resumedBeforeVideo"] = [
    s(timeline.presentationTime(for: t(15), isVideo: false)),
    s(timeline.timeOfStop(now: t(15))),
    s(timeline.webcamFileTime(atHostTime: t(15))),
]
report["resumed"] = [
    s(timeline.presentationTime(for: t(15.2), isVideo: true)),
    s(timeline.presentationTime(for: t(15.3), isVideo: false)),
    s(timeline.webcamFileTime(atHostTime: t(15.3))),
    s(timeline.timeOfStop(now: t(16.2))),
    s(timeline.time(atHostTime: t(16.2))),
]

report["stillFrame"] = [
    s(stillFrameRepeatTime(now: t(5), lastVideoPresentationTime: t(3.8))),
    s(stillFrameRepeatTime(now: t(5), lastVideoPresentationTime: t(3.9))),
    s(stillFrameRepeatTime(now: t(5), lastVideoPresentationTime: t(3.95))),
]
report["frameDuration"] = [
    s(frameDuration(sampleDuration: CMTime(value: 1, timescale: 30), lastVideoDuration: CMTime(value: 1, timescale: 120))),
    s(frameDuration(sampleDuration: .invalid, lastVideoDuration: CMTime(value: 1, timescale: 120))),
    s(frameDuration(sampleDuration: .zero, lastVideoDuration: .invalid)),
]
report["audioEnd"] = [
    s(audioEndTime(lastPresentationTime: .invalid, lastDuration: t(0.02))),
    s(audioEndTime(lastPresentationTime: t(2), lastDuration: t(0.02))),
    s(audioEndTime(lastPresentationTime: t(2), lastDuration: .invalid)),
]
report["captureEnd"] = [
    s(captureEndTime(stopTime: t(5), videoEndTime: t(4), inlineAudioEndTime: t(9))),
    s(captureEndTime(stopTime: t(3), videoEndTime: t(4), inlineAudioEndTime: .invalid)),
    s(captureEndTime(stopTime: nil, videoEndTime: t(4), inlineAudioEndTime: .invalid)),
    s(captureEndTime(stopTime: nil, videoEndTime: t(4), inlineAudioEndTime: t(3))),
    s(captureEndTime(stopTime: nil, videoEndTime: t(4), inlineAudioEndTime: t(4.5))),
    s(captureEndTime(stopTime: nil, videoEndTime: t(4), inlineAudioEndTime: t(10))),
]
print(String(data: try! JSONSerialization.data(withJSONObject: report), encoding: .utf8)!)
`,
		);
		report = JSON.parse(probe.output());
	}, 240_000);
	afterAll(() => probe?.dispose());

	/** Times rounded to the microsecond, so they compare exactly. */
	const micros = (times: Seconds[]) =>
		times.map((value) => (typeof value === "number" ? Math.round(value * 1e6) / 1e6 : value));

	it("drops audio until the first video frame sets time zero", () => {
		expect(micros(report.beforeVideo)).toEqual(micros([null, null, null, null]));
	});

	it("puts every track on the first video frame's time base, never before zero", () => {
		expect(micros(report.running)).toEqual(micros([0, 0.5, 0, 1, null, 1.5]));
	});

	it("drops samples while paused and stops the recording where it was paused", () => {
		expect(micros(report.paused)).toEqual(micros([null, null, 2, null]));
	});

	it("anchors a resume to video: audio and the webcam wait for the next video frame", () => {
		expect(micros(report.resumedBeforeVideo)).toEqual(micros([null, null, null]));
	});

	it("leaves the paused time out of the timeline once video resumes", () => {
		// Paused from 12 s until the video frame at 15.2 s: 3.2 s left out.
		expect(micros(report.resumed)).toEqual(micros([2, 2.1, 2.1, 3, 3]));
	});

	it("repeats the last frame once the screen has been still for a second, stamped 0.1 s back", () => {
		expect(micros(report.stillFrame)).toEqual(micros([4.9, 4.9, null]));
	});

	it("gives the tail frame its own duration, else the previous one, else a 60 fps frame", () => {
		expect(micros(report.frameDuration)).toEqual(micros([1 / 30, 1 / 120, 1 / 60]));
	});

	it("ends inline audio at its last sample plus that sample's duration", () => {
		expect(micros(report.audioEnd)).toEqual(micros(["invalid", 2.02, 2]));
	});

	it("ends the files at the stop, else with the video, extended by at most 2 s of inline audio", () => {
		expect(micros(report.captureEnd)).toEqual(micros([5, 4, 4, 4, 4.5, 6]));
	});
});
