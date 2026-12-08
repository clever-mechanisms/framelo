import type {
	ExportEncodingMode,
	ExportFormat,
	ExportMp4FrameRate,
	ExportQuality,
	ExportVideoCodec,
} from "@/lib/exporter";
import {
	type GifFrameRate,
	type GifSize,
	normalizeGifFrameRate,
	normalizeGifSize,
} from "@/lib/exporter/gifExport";
import { isValidMp4FrameRate } from "@/lib/exporter/types";

export interface ExportPreferences {
	exportEncodingMode: ExportEncodingMode;
	exportQuality: ExportQuality;
	mp4FrameRate: ExportMp4FrameRate;
	exportVideoCodec: ExportVideoCodec;
	exportFormat: ExportFormat;
	/** GIF frame rate, remembered under a new key: the pre-4a7557cc `gifFrameRate` is dropped. */
	gifExportFrameRate: GifFrameRate;
	/** GIF size, remembered under a new key: the pre-4a7557cc `gifSizePreset` is dropped. */
	gifExportSize: GifSize;
	includeCaptionSidecar: boolean;
}

function normalizeExportEncodingMode(value: unknown): ExportEncodingMode {
	if (value === "fast" || value === "balanced" || value === "quality") {
		return value;
	}

	return "balanced";
}

function normalizeExportMp4FrameRate(value: unknown): ExportMp4FrameRate {
	return typeof value === "number" && isValidMp4FrameRate(value) ? value : 30;
}

/** H.264 stays the default; HEVC is opt-in because it does not play everywhere. */
export function normalizeExportVideoCodec(value: unknown): ExportVideoCodec {
	return value === "hevc" ? "hevc" : "h264";
}

/**
 * The export sheet always opens on MP4; GIF is picked per export and only its frame
 * rate and size are remembered. Older preferences may still carry `exportFormat: "gif"`
 * (and gifFrameRate/gifLoop/gifSizePreset) from the removed gif.js exporter; those are
 * coerced to MP4 and the old GIF fields dropped.
 */
export function normalizeExportFormat(_value: unknown): ExportFormat {
	return "mp4";
}

export function normalizeExportPreferences(raw: Partial<ExportPreferences>): ExportPreferences {
	return {
		exportEncodingMode: normalizeExportEncodingMode(raw.exportEncodingMode),
		exportQuality:
			raw.exportQuality === "medium" ||
			raw.exportQuality === "good" ||
			raw.exportQuality === "high" ||
			raw.exportQuality === "source"
				? raw.exportQuality
				: "source",
		mp4FrameRate: normalizeExportMp4FrameRate(raw.mp4FrameRate),
		exportVideoCodec: normalizeExportVideoCodec(raw.exportVideoCodec),
		exportFormat: normalizeExportFormat(raw.exportFormat),
		gifExportFrameRate: normalizeGifFrameRate(raw.gifExportFrameRate),
		gifExportSize: normalizeGifSize(raw.gifExportSize),
		includeCaptionSidecar: raw.includeCaptionSidecar === true,
	};
}
