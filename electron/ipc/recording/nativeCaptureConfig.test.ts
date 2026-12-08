import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeMacRecordingOptions, SelectedSource } from "../../ipcCore/types";
import { compileCaptureConfigProbe } from "../../native/testing/captureConfigProbe";
import { type SwiftProbe, swiftcAvailable } from "../../native/testing/swiftProbe";
import {
	buildNativeCaptureConfig,
	getNativeCaptureOutputs,
	isOwnAppWindowSource,
} from "./nativeCaptureConfig";

const mocks = vi.hoisted(() => ({
	allowOwnWindowCapture: false,
	hudProtection: true,
	resolveNativeCaptureQuality: vi.fn(),
}));

vi.mock("electron", () => ({
	app: {
		getName: () => "Framelo",
		getPath: () => os.tmpdir(),
		isReady: () => true,
	},
}));

vi.mock("../../ipcCore/constants", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/constants")>()),
	get ALLOW_FRAMELO_WINDOW_CAPTURE() {
		return mocks.allowOwnWindowCapture;
	},
}));

vi.mock("../../appSettingsStore", () => ({ readAppSetting: vi.fn() }));

vi.mock("../../hudOverlayCaptureProtection", () => ({
	getHudOverlayCaptureProtectionEnabled: () => mocks.hudProtection,
}));

vi.mock("../../ipcCore/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/utils")>()),
	getScreen: () => ({
		getPrimaryDisplay: () => ({ id: 69_733_632 }),
		getAllDisplays: () => [{ id: 1, displayFrequency: 120 }],
	}),
}));

vi.mock("./captureQuality", () => ({
	resolveNativeCaptureQuality: mocks.resolveNativeCaptureQuality,
}));

const RECORDINGS_DIR = "/Users/me/Framelo/recordings";

function outputsFor(options?: NativeMacRecordingOptions) {
	return getNativeCaptureOutputs(RECORDINGS_DIR, 1_700_000_000_000, options);
}

function configFor(
	source: SelectedSource,
	options?: NativeMacRecordingOptions,
	visibleWindowBounds: { x: number; y: number; width: number; height: number } | null = null,
) {
	return buildNativeCaptureConfig(source, options, outputsFor(options), visibleWindowBounds);
}

/** The keys that point the helper at what to record. */
function targetOf(config: Record<string, unknown>) {
	return Object.fromEntries(
		Object.entries(config).filter(([key]) => /^(display|window|region)/.test(key)),
	);
}

beforeEach(() => {
	mocks.allowOwnWindowCapture = false;
	mocks.hudProtection = true;
	mocks.resolveNativeCaptureQuality.mockReset().mockReturnValue({
		fps: 60,
		quality: "high",
		bitrateScale: 1.5,
		encoderQuality: 0.8,
	});
});

describe("isOwnAppWindowSource", () => {
	it.each<[string, SelectedSource, boolean]>([
		["a Framelo window", { id: "window:12:0", name: "Editor", appName: "Framelo" }, true],
		[
			"a Framelo window with odd spacing and case",
			{ id: "window:12:0", name: "Editor", appName: "  FRAMELO \n" },
			true,
		],
		["another app's window", { id: "window:12:0", name: "Notes", appName: "Notes" }, false],
		["a window without an app name", { id: "window:12:0", name: "Untitled" }, false],
		["a screen", { id: "screen:1:0", name: "Display", appName: "Framelo" }, false],
		["a source without an id", { name: "Display", appName: "Framelo" }, false],
	])("%s: %s", (_label, source, expected) => {
		expect(isOwnAppWindowSource(source)).toBe(expected);
	});

	it("allows Framelo's own windows when window capture of Framelo is enabled (dev)", () => {
		mocks.allowOwnWindowCapture = true;
		expect(
			isOwnAppWindowSource({ id: "window:12:0", name: "Editor", appName: "Framelo" }),
		).toBe(false);
	});
});

describe("getNativeCaptureOutputs", () => {
	it("writes only the video when no audio or webcam is captured", () => {
		expect(outputsFor()).toEqual({
			outputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.mp4"),
			systemAudioOutputPath: null,
			microphoneOutputPath: null,
			webcamOutputPath: null,
		});
	});

	it("adds a sidecar for each captured audio source and the webcam", () => {
		expect(
			outputsFor({
				capturesSystemAudio: true,
				capturesMicrophone: true,
				captureWebcam: true,
			}),
		).toEqual({
			outputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.mp4"),
			systemAudioOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.system.m4a"),
			microphoneOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.mic.m4a"),
			webcamOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000-webcam.mp4"),
		});
	});
});

describe("buildNativeCaptureConfig", () => {
	it("starts a plain screen recording with the Preferences quality, hiding the HUD", () => {
		const source = { id: "screen:2:0", name: "Display 2", display_id: "2" };
		expect(configFor(source)).toEqual({
			fps: 60,
			videoQuality: 0.8,
			videoBitrateScale: 1.5,
			outputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.mp4"),
			capturesSystemAudio: false,
			capturesMicrophone: false,
			excludedProcessIds: [process.pid],
			displayId: 2,
		});
		const [, qualitySource, getDisplays] = mocks.resolveNativeCaptureQuality.mock.calls[0];
		expect(qualitySource).toBe(source);
		expect(getDisplays()).toEqual([{ id: 1, displayFrequency: 120 }]);
	});

	it("records the HUD when capture protection is off", () => {
		mocks.hudProtection = false;
		expect(
			configFor({ id: "screen:2:0", name: "Display", display_id: "2" }),
		).not.toHaveProperty("excludedProcessIds");
	});

	it("passes the microphone, webcam and audio sidecars to the helper", () => {
		const config = configFor(
			{ id: "screen:2:0", name: "Display", display_id: "2" },
			{
				capturesSystemAudio: true,
				capturesMicrophone: true,
				microphoneDeviceId: "mic-1",
				microphoneLabel: "MacBook Pro Microphone",
				captureWebcam: true,
				webcamDeviceId: "cam-1",
				webcamLabel: "FaceTime HD Camera",
			},
		);
		expect(config).toMatchObject({
			capturesSystemAudio: true,
			capturesMicrophone: true,
			microphoneDeviceId: "mic-1",
			microphoneLabel: "MacBook Pro Microphone",
			webcamOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000-webcam.mp4"),
			webcamDeviceId: "cam-1",
			webcamLabel: "FaceTime HD Camera",
			systemAudioOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.system.m4a"),
			microphoneOutputPath: path.join(RECORDINGS_DIR, "recording-1700000000000.mic.m4a"),
		});
	});

	it("leaves out the microphone and webcam when they are not captured", () => {
		const config = configFor(
			{ id: "screen:2:0", name: "Display", display_id: "2" },
			{ webcamDeviceId: "cam-1", webcamLabel: "FaceTime HD Camera" },
		);
		for (const key of [
			"microphoneDeviceId",
			"microphoneLabel",
			"webcamOutputPath",
			"webcamDeviceId",
			"webcamLabel",
			"systemAudioOutputPath",
			"microphoneOutputPath",
		]) {
			expect(config).not.toHaveProperty(key);
		}
	});

	describe("capture target", () => {
		const AREA = { x: 100, y: 50, width: 640, height: 480 };
		const BOUNDS = { x: 10, y: 20, width: 800, height: 600 };

		it.each<[string, SelectedSource, Record<string, unknown>]>([
			[
				"an area on its display",
				{ id: "area:3", name: "Area", display_id: "3", sourceType: "area", area: AREA },
				{ regionX: 100, regionY: 50, regionWidth: 640, regionHeight: 480, displayId: 3 },
			],
			[
				"an area whose display is unknown",
				{ id: "area:0", name: "Area", display_id: "", sourceType: "area", area: AREA },
				{ regionX: 100, regionY: 50, regionWidth: 640, regionHeight: 480 },
			],
			[
				"an area too small to record, as its display",
				{
					id: "area:3",
					name: "Area",
					display_id: "3",
					area: { x: 0, y: 0, width: 0, height: 480 },
				},
				{ displayId: 3 },
			],
			[
				"a window, at its visible bounds",
				{ id: "window:4242:0", name: "Notes", display_id: "2" },
				{
					windowId: 4242,
					windowX: 10,
					windowY: 20,
					windowWidth: 800,
					windowHeight: 600,
				},
			],
			[
				"a window id of 0, as its display",
				{ id: "window:0:0", name: "Notes", display_id: "2" },
				{ displayId: 2 },
			],
			["a screen", { id: "screen:5:0", name: "Display", display_id: "5" }, { displayId: 5 }],
			[
				"a screen with an unusable display id, as the primary display",
				{ id: "screen:x", name: "Display", display_id: "built-in" },
				{ displayId: 69_733_632 },
			],
			[
				"a source with no id at all, as the primary display",
				{ name: "Display" },
				{ displayId: 69_733_632 },
			],
		])("records %s", (_label, source, target) => {
			expect(targetOf(configFor(source, undefined, BOUNDS))).toEqual(target);
		});

		it("records a window without bounds when its visible bounds are unknown", () => {
			expect(
				targetOf(configFor({ id: "window:4242:0", name: "Notes" }, undefined, null)),
			).toEqual({ windowId: 4242 });
		});
	});
});

// A key the helper's CaptureConfig doesn't decode is silently ignored, so every config the
// app builds must come back whole from the helper's own decoder.
describe.skipIf(!swiftcAvailable)("buildNativeCaptureConfig in the ScreenCaptureKit helper", () => {
	let probe: SwiftProbe | undefined;
	beforeAll(async () => {
		probe = await compileCaptureConfigProbe();
	}, 240_000);
	afterAll(() => probe?.dispose());

	const everything: NativeMacRecordingOptions = {
		capturesSystemAudio: true,
		capturesMicrophone: true,
		microphoneDeviceId: "mic-1",
		microphoneLabel: "MacBook Pro Microphone (Built-in)",
		captureWebcam: true,
		webcamDeviceId: "cam-1",
		webcamLabel: "FaceTime HD Camera",
	};

	it.each<[string, SelectedSource, NativeMacRecordingOptions | undefined]>([
		[
			"a screen with every option",
			{ id: "screen:2:0", name: "Display", display_id: "2" },
			everything,
		],
		[
			"an area",
			{
				id: "area:3",
				name: "Area",
				display_id: "3",
				sourceType: "area",
				area: { x: -1440.5, y: 50, width: 640, height: 480 },
			},
			{ capturesMicrophone: true },
		],
		["a window at its visible bounds", { id: "window:4242:0", name: "Notes" }, undefined],
	])("decodes %s without losing a key", (_label, source, options) => {
		const config = configFor(source, options, { x: 10, y: 20.5, width: 800, height: 600 });
		const decoded = JSON.parse(probe!.output(["roundtrip", JSON.stringify(config)]));
		expect(decoded).toEqual(JSON.parse(JSON.stringify(config)));
	});
});
