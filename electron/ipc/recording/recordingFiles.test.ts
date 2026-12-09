import { describe, expect, it } from "vitest";
import { belongsToRecording, selectRecordingBundleFiles } from "./recordingFiles";

const video = "recording-1700000000000.mp4";
const stem = "recording-1700000000000";

const bundle = [
	video,
	`${video}.cursor.json`,
	`${video}.activity.json`,
	`${video}.keystrokes.json`,
	`${video}.webcam-ranges.json`,
	`${stem}.system.m4a`,
	`${stem}.mic.wav`,
	`${stem}.microphone.webm`,
	`${stem}.webcam.mp4`,
	`${stem}-webcam.mov`,
	`${stem}.framelo-session.json`,
	`${stem}.framelo-capture.json`,
	`${stem}.recording-session.json`,
	`${stem}.recording-diagnostics.json`,
];

const neighbours = [
	"recording-17000000000001.mp4",
	"recording-17000000000001.mp4.cursor.json",
	"recording-17000000000001.system.m4a",
	"recording-1700000000000-copy.mp4",
	"recording-1699999999999.framelo-session.json",
	"browser-webcam-1700000000500.webm",
	"Untitled.framelo",
	`${stem}.notes.txt`,
];

describe("selectRecordingBundleFiles", () => {
	it("collects the video, every sidecar and the session manifest", () => {
		expect(selectRecordingBundleFiles([...neighbours, ...bundle], video)).toEqual(bundle);
	});

	it("never takes adjacent recordings, projects or unrelated files", () => {
		expect(selectRecordingBundleFiles(neighbours, video)).toEqual([]);
	});

	it("adds the webcam file the session links to, even with its own timestamp", () => {
		const names = [...bundle, ...neighbours];
		expect(
			selectRecordingBundleFiles(names, video, "browser-webcam-1700000000500.webm"),
		).toEqual([...bundle, "browser-webcam-1700000000500.webm"]);
	});

	it("ignores a linked webcam that is the video itself or missing", () => {
		expect(selectRecordingBundleFiles(bundle, video, video)).toEqual(bundle);
		expect(selectRecordingBundleFiles(bundle, video, "gone.webm")).toEqual(bundle);
		expect(selectRecordingBundleFiles(bundle, video, null)).toEqual(bundle);
	});

	it("keeps the Videos library's sidecar rule unchanged (diagnostics stay out of it)", () => {
		expect(belongsToRecording(`${stem}.recording-diagnostics.json`, video)).toBe(false);
		expect(belongsToRecording(`${stem}.mic.wav`, video)).toBe(true);
	});
});
