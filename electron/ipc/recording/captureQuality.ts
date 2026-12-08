import {
	normalizeRecordingQuality,
	RECORDING_MAX_FPS_SETTING,
	RECORDING_QUALITY_PRESETS,
	RECORDING_QUALITY_SETTING,
	type RecordingFrameRate,
	type RecordingQuality,
	resolveRecordingFrameRate,
} from "../../../src/lib/recordingQuality";

type DisplayLike = { id: number; displayFrequency?: number };

export type NativeCaptureQuality = {
	fps: RecordingFrameRate;
	quality: RecordingQuality;
	/** Multiplies the helper's average bitrate (1 = the helper's own default). */
	bitrateScale: number;
	/** VideoToolbox constant-quality level for the macOS helper. */
	encoderQuality: number;
};

/**
 * Refresh rate of the display a source records. Windows can move between displays while
 * recording, so a source without a known display uses the fastest one.
 */
export function getSourceRefreshRate(
	source: { display_id?: string } | null | undefined,
	displays: readonly DisplayLike[],
): number | null {
	const displayId = Number(source?.display_id);
	const matched =
		source?.display_id && Number.isFinite(displayId)
			? displays.find((display) => display.id === displayId)
			: undefined;
	const rates = (matched ? [matched] : displays)
		.map((display) => display.displayFrequency)
		.filter((rate): rate is number => typeof rate === "number" && rate > 0);
	return rates.length > 0 ? Math.max(...rates) : null;
}

/**
 * Frame rate and encoder settings for a native capture helper, from Preferences > Recording.
 * A failed display lookup only means an unknown refresh rate, never a failed recording.
 */
export function resolveNativeCaptureQuality(
	readSetting: (key: string) => unknown,
	source: { display_id?: string } | null | undefined,
	getDisplays: () => readonly DisplayLike[],
): NativeCaptureQuality {
	const quality = normalizeRecordingQuality(readSetting(RECORDING_QUALITY_SETTING));
	const preset = RECORDING_QUALITY_PRESETS[quality];
	let displays: readonly DisplayLike[] = [];
	try {
		displays = getDisplays();
	} catch {
		// Recorded at up to 60 fps.
	}
	return {
		fps: resolveRecordingFrameRate(
			readSetting(RECORDING_MAX_FPS_SETTING),
			getSourceRefreshRate(source, displays),
		),
		quality,
		bitrateScale: preset.bitrateScale,
		encoderQuality: preset.encoderQuality,
	};
}
