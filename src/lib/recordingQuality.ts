import { loadAppSetting, saveAppSetting } from "./appSettings";

/*
 * Frame rate and quality for new screen recordings, chosen in Preferences > Recording.
 * The main process reads the same app settings when it starts the native capture helper
 * (ScreenCaptureKit); the recorder bar reads them for the
 * browser fallback. Missing or unknown values mean 60 fps at Balanced, which is what
 * every backend recorded before these settings existed.
 */

export const RECORDING_MAX_FPS_SETTING = "framelo.recording.max-fps";
export const RECORDING_QUALITY_SETTING = "framelo.recording.quality";

export const RECORDING_FRAME_RATE_OPTIONS = [30, 60, 120] as const;
export type RecordingFrameRate = (typeof RECORDING_FRAME_RATE_OPTIONS)[number];
export const DEFAULT_RECORDING_FRAME_RATE: RecordingFrameRate = 60;
const HIGH_REFRESH_FRAME_RATE: RecordingFrameRate = 120;
/** Some 120 Hz panels report 119.88 Hz. */
const HIGH_REFRESH_MIN_HZ = 119;

export const RECORDING_QUALITY_OPTIONS = ["compatibility", "balanced", "high"] as const;
export type RecordingQuality = (typeof RECORDING_QUALITY_OPTIONS)[number];
export const DEFAULT_RECORDING_QUALITY: RecordingQuality = "balanced";

/**
 * What each preset asks of the encoders. `bitrateScale` multiplies the average bitrate of
 * the bitrate-driven encoders (browser MediaRecorder and the Intel-Mac fallback);
 * `encoderQuality` is the VideoToolbox constant-quality level the macOS helper uses on
 * Apple silicon. Balanced is exactly today's encoding.
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/enc-avfoundation/src/mp4.rs
// (Compatibility halves and Ultra doubles the Balanced bitrate).
export const RECORDING_QUALITY_PRESETS: Record<
	RecordingQuality,
	{ bitrateScale: number; encoderQuality: number }
> = {
	compatibility: { bitrateScale: 0.5, encoderQuality: 0.6 },
	balanced: { bitrateScale: 1, encoderQuality: 0.75 },
	high: { bitrateScale: 2, encoderQuality: 0.85 },
};

export function normalizeRecordingFrameRate(value: unknown): RecordingFrameRate {
	return (
		RECORDING_FRAME_RATE_OPTIONS.find((option) => option === value) ??
		DEFAULT_RECORDING_FRAME_RATE
	);
}

export function normalizeRecordingQuality(value: unknown): RecordingQuality {
	return (
		RECORDING_QUALITY_OPTIONS.find((option) => option === value) ?? DEFAULT_RECORDING_QUALITY
	);
}

/** True when a display refreshing at `refreshRateHz` can show 120 distinct frames a second. */
export function supportsHighRefreshRecording(refreshRateHz: number | null | undefined): boolean {
	return typeof refreshRateHz === "number" && refreshRateHz >= HIGH_REFRESH_MIN_HZ;
}

/**
 * The frame rate to ask the capture backend for. 120 fps only pays off on a display that
 * refreshes that fast, so elsewhere it records at 60; an unknown refresh rate counts as 60 Hz.
 */
export function resolveRecordingFrameRate(
	maxFps: unknown,
	displayRefreshRateHz: number | null | undefined,
): RecordingFrameRate {
	const requested = normalizeRecordingFrameRate(maxFps);
	if (
		requested === HIGH_REFRESH_FRAME_RATE &&
		!supportsHighRefreshRecording(displayRefreshRateHz)
	) {
		return DEFAULT_RECORDING_FRAME_RATE;
	}
	return requested;
}

export function loadRecordingFrameRate(): RecordingFrameRate {
	return normalizeRecordingFrameRate(loadAppSetting<unknown>(RECORDING_MAX_FPS_SETTING));
}

export function saveRecordingFrameRate(frameRate: RecordingFrameRate): boolean {
	return saveAppSetting(RECORDING_MAX_FPS_SETTING, frameRate);
}

/**
 * The saved frame rate for the browser (MediaRecorder) fallback. Like the native helpers,
 * it records 120 fps only when a connected display refreshes that fast.
 */
export async function loadBrowserRecordingFrameRate(
	getMaxDisplayRefreshRate: (() => Promise<number>) | undefined,
): Promise<RecordingFrameRate> {
	const saved = loadRecordingFrameRate();
	if (saved !== HIGH_REFRESH_FRAME_RATE) return saved;
	let refreshRate: number | null = null;
	try {
		refreshRate = (await getMaxDisplayRefreshRate?.()) ?? null;
	} catch {
		// Unknown refresh rate: record at 60 fps.
	}
	return resolveRecordingFrameRate(saved, refreshRate);
}

export function loadRecordingQuality(): RecordingQuality {
	return normalizeRecordingQuality(loadAppSetting<unknown>(RECORDING_QUALITY_SETTING));
}

export function saveRecordingQuality(quality: RecordingQuality): boolean {
	return saveAppSetting(RECORDING_QUALITY_SETTING, quality);
}

const FOUR_K_PIXELS = 3840 * 2160;
const QHD_PIXELS = 2560 * 1440;
const BITRATE_4K = 45_000_000;
const BITRATE_QHD = 28_000_000;
const BITRATE_BASE = 18_000_000;
const HIGH_FRAME_RATE_THRESHOLD = 60;
const HIGH_FRAME_RATE_BOOST = 1.7;

function baseBitrateForPixels(pixels: number): number {
	if (pixels >= FOUR_K_PIXELS) return BITRATE_4K;
	if (pixels >= QHD_PIXELS) return BITRATE_QHD;
	return BITRATE_BASE;
}

/** Average video bitrate for the browser (MediaRecorder) fallback. */
export function computeBrowserRecordingBitrate(
	width: number,
	height: number,
	frameRate: number,
	quality: RecordingQuality,
): number {
	const pixels = width * height;
	const highFrameRateBoost = frameRate >= HIGH_FRAME_RATE_THRESHOLD ? HIGH_FRAME_RATE_BOOST : 1;
	return Math.round(
		baseBitrateForPixels(pixels) *
			highFrameRateBoost *
			RECORDING_QUALITY_PRESETS[quality].bitrateScale,
	);
}
