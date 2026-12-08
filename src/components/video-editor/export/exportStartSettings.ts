import type {
	ExportEncodingMode,
	ExportFormat,
	ExportMp4FrameRate,
	ExportQuality,
	ExportSettings,
	ExportVideoCodec,
} from "@/lib/exporter";
import {
	DEFAULT_GIF_FRAME_RATE,
	DEFAULT_GIF_SIZE,
	GIF_INTERMEDIATE_ENCODING_MODE,
	type GifFrameRate,
	type GifSize,
	gifSizeToExportQuality,
	resolveGifIntermediateFrameRate,
} from "@/lib/exporter/gifExport";

export function resolveExportStartSettings({
	exportFormat,
	includeCaptionSidecar,
	exportEncodingMode,
	exportQuality,
	mp4FrameRate,
	exportVideoCodec,
	gifFrameRate = DEFAULT_GIF_FRAME_RATE,
	gifSize = DEFAULT_GIF_SIZE,
}: {
	exportFormat: ExportFormat;
	includeCaptionSidecar: boolean;
	exportEncodingMode: ExportEncodingMode;
	exportQuality: ExportQuality;
	mp4FrameRate: ExportMp4FrameRate;
	exportVideoCodec: ExportVideoCodec;
	gifFrameRate?: GifFrameRate;
	gifSize?: GifSize;
}): ExportSettings {
	if (exportFormat === "gif") {
		// A GIF is rendered as a silent H.264 MP4 at the GIF size and converted afterwards,
		// so every MP4 encode path (WebCodecs or native) draws exactly what the preview shows.
		return {
			format: "gif",
			includeCaptionSidecar: false,
			encodingMode: GIF_INTERMEDIATE_ENCODING_MODE,
			mp4FrameRate: resolveGifIntermediateFrameRate(gifFrameRate),
			videoCodec: "h264",
			quality: gifSizeToExportQuality(gifSize),
			gif: { frameRate: gifFrameRate, size: gifSize },
		};
	}
	return {
		format: exportFormat,
		includeCaptionSidecar,
		encodingMode: exportEncodingMode,
		mp4FrameRate,
		videoCodec: exportVideoCodec,
		quality: exportQuality,
	};
}
