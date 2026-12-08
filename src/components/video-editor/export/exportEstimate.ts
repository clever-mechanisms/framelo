import type {
	ExportEncodingMode,
	ExportMp4FrameRate,
	ExportQuality,
	ExportVideoCodec,
} from "@/lib/exporter";
import { AUDIO_BITRATE } from "@/lib/exporter/audioProcessorShared";
import { getMp4ExportBitrate } from "@/lib/exporter/exportBitrate";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";

/**
 * Length of the exported video. Clip positions are already in output time (cuts
 * removed, clip speed applied). Older projects can still carry separate speed
 * regions, whose effect on length is not cheap to project, so they get no estimate.
 */
export function getExportOutputDurationMs(
	clips: ClipRegion[],
	legacySpeedRegions: SpeedRegion[] = [],
): number | null {
	if (clips.length === 0 || legacySpeedRegions.length > 0) return null;
	const total = clips.reduce((sum, clip) => sum + Math.max(0, clip.endMs - clip.startMs), 0);
	return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * Upper estimate of the MP4 size: the encoder's target video bitrate plus the AAC
 * track over the output length. Screen recordings with little motion usually come
 * in below it, so the sheet phrases it as "up to about".
 */
export function estimateExportSizeBytes(options: {
	width: number;
	height: number;
	frameRate: ExportMp4FrameRate;
	quality: ExportQuality;
	encodingMode: ExportEncodingMode;
	videoCodec: ExportVideoCodec;
	durationMs: number | null;
}): number | null {
	const { durationMs } = options;
	if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) return null;
	const videoBitrate = getMp4ExportBitrate(options);
	return Math.round(((videoBitrate + AUDIO_BITRATE) * (durationMs / 1000)) / 8);
}

/** "38 MB", "1.2 GB" in the app's locale. */
export function formatExportSize(bytes: number, locale: string): string {
	const megabytes = bytes / 1_000_000;
	if (megabytes >= 1000) {
		return new Intl.NumberFormat(locale, {
			style: "unit",
			unit: "gigabyte",
			unitDisplay: "short",
			maximumFractionDigits: 1,
		}).format(megabytes / 1000);
	}
	return new Intl.NumberFormat(locale, {
		style: "unit",
		unit: "megabyte",
		unitDisplay: "short",
		maximumFractionDigits: megabytes < 10 ? 1 : 0,
	}).format(Math.max(0.1, megabytes));
}

/** "0:42", "12:05", "1:02:03". */
export function formatExportDuration(durationMs: number): string {
	const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = String(totalSeconds % 60).padStart(2, "0");
	return hours > 0
		? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
		: `${minutes}:${seconds}`;
}
