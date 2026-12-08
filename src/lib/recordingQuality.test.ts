import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	computeBrowserRecordingBitrate,
	DEFAULT_RECORDING_FRAME_RATE,
	DEFAULT_RECORDING_QUALITY,
	loadBrowserRecordingFrameRate,
	loadRecordingFrameRate,
	loadRecordingQuality,
	normalizeRecordingFrameRate,
	normalizeRecordingQuality,
	RECORDING_MAX_FPS_SETTING,
	RECORDING_QUALITY_SETTING,
	resolveRecordingFrameRate,
	saveRecordingFrameRate,
	saveRecordingQuality,
	supportsHighRefreshRecording,
} from "./recordingQuality";

let settings: Map<string, unknown>;

beforeEach(() => {
	settings = new Map();
	vi.stubGlobal("electronAPI", {
		getAppSetting: (key: string) => settings.get(key) ?? null,
		setAppSetting: (key: string, value: unknown) => {
			settings.set(key, value);
			return true;
		},
	});
});
afterEach(() => vi.unstubAllGlobals());

describe("recording quality settings", () => {
	it("default to 60 fps at Balanced, what recordings used before the setting", () => {
		expect(DEFAULT_RECORDING_FRAME_RATE).toBe(60);
		expect(DEFAULT_RECORDING_QUALITY).toBe("balanced");
		expect(loadRecordingFrameRate()).toBe(60);
		expect(loadRecordingQuality()).toBe("balanced");
	});

	it("persist a choice in the app settings the main process reads", () => {
		expect(saveRecordingFrameRate(30)).toBe(true);
		expect(saveRecordingQuality("high")).toBe(true);
		expect(settings.get(RECORDING_MAX_FPS_SETTING)).toBe(30);
		expect(settings.get(RECORDING_QUALITY_SETTING)).toBe("high");
		expect(loadRecordingFrameRate()).toBe(30);
		expect(loadRecordingQuality()).toBe("high");
	});

	it("fall back to the defaults for unknown or malformed values", () => {
		for (const value of [null, undefined, 0, 59, 240, "60", Number.NaN, {}]) {
			expect(normalizeRecordingFrameRate(value)).toBe(60);
		}
		for (const value of [null, "ultra", "Balanced", 1, {}]) {
			expect(normalizeRecordingQuality(value)).toBe("balanced");
		}
		expect(normalizeRecordingFrameRate(120)).toBe(120);
		expect(normalizeRecordingQuality("compatibility")).toBe("compatibility");
	});

	it("fall back to the defaults without the Electron bridge", () => {
		vi.unstubAllGlobals();
		expect(loadRecordingFrameRate()).toBe(60);
		expect(loadRecordingQuality()).toBe("balanced");
		expect(saveRecordingFrameRate(30)).toBe(false);
	});
});

describe("resolveRecordingFrameRate", () => {
	it("records 120 fps only on a display that refreshes at 120 Hz or faster", () => {
		expect(resolveRecordingFrameRate(120, 120)).toBe(120);
		expect(resolveRecordingFrameRate(120, 119.88)).toBe(120);
		expect(resolveRecordingFrameRate(120, 144)).toBe(120);
		expect(resolveRecordingFrameRate(120, 60)).toBe(60);
		expect(resolveRecordingFrameRate(120, null)).toBe(60);
	});

	it("keeps 30 and 60 fps on any display", () => {
		expect(resolveRecordingFrameRate(30, 60)).toBe(30);
		expect(resolveRecordingFrameRate(30, null)).toBe(30);
		expect(resolveRecordingFrameRate(60, 30)).toBe(60);
		expect(resolveRecordingFrameRate(undefined, 120)).toBe(60);
	});

	it("treats only 119 Hz and up as high refresh", () => {
		expect(supportsHighRefreshRecording(118)).toBe(false);
		expect(supportsHighRefreshRecording(0)).toBe(false);
		expect(supportsHighRefreshRecording(undefined)).toBe(false);
		expect(supportsHighRefreshRecording(165)).toBe(true);
	});
});

describe("loadBrowserRecordingFrameRate", () => {
	it("records 120 fps in the browser only when a display refreshes at 120 Hz", async () => {
		saveRecordingFrameRate(120);
		expect(await loadBrowserRecordingFrameRate(async () => 120)).toBe(120);
		expect(await loadBrowserRecordingFrameRate(async () => 60)).toBe(60);
		expect(await loadBrowserRecordingFrameRate(undefined)).toBe(60);
		expect(
			await loadBrowserRecordingFrameRate(async () => {
				throw new Error("no displays");
			}),
		).toBe(60);
	});

	it("keeps 30 and 60 fps without asking for the refresh rate", async () => {
		const getRefreshRate = vi.fn(async () => 120);
		expect(await loadBrowserRecordingFrameRate(getRefreshRate)).toBe(60);
		saveRecordingFrameRate(30);
		expect(await loadBrowserRecordingFrameRate(getRefreshRate)).toBe(30);
		expect(getRefreshRate).not.toHaveBeenCalled();
	});
});

describe("computeBrowserRecordingBitrate", () => {
	it("matches the previous fixed 60 fps bitrates at Balanced", () => {
		expect(computeBrowserRecordingBitrate(3840, 2160, 60, "balanced")).toBe(76_500_000);
		expect(computeBrowserRecordingBitrate(2560, 1440, 60, "balanced")).toBe(47_600_000);
		expect(computeBrowserRecordingBitrate(1920, 1080, 60, "balanced")).toBe(30_600_000);
	});

	it("drops the high frame rate boost at 30 fps and keeps it at 120 fps", () => {
		expect(computeBrowserRecordingBitrate(1920, 1080, 30, "balanced")).toBe(18_000_000);
		expect(computeBrowserRecordingBitrate(1920, 1080, 120, "balanced")).toBe(30_600_000);
	});

	it("halves the bitrate for smaller files and doubles it for high detail", () => {
		expect(computeBrowserRecordingBitrate(2560, 1440, 60, "compatibility")).toBe(23_800_000);
		expect(computeBrowserRecordingBitrate(2560, 1440, 60, "high")).toBe(95_200_000);
	});
});
