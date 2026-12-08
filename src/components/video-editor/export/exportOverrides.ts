import type {
	ExportBackendPreference,
	ExportEncodingMode,
	ExportMp4FrameRate,
	ExportQuality,
	ExportRenderBackend,
	ExportVideoCodec,
} from "@/lib/exporter/types";

/**
 * Export configuration fixed when the editor starts, which wins over what the export sheet
 * picks. The editor's own launches use DEFAULT_EXPORT_OVERRIDES; a benchmark launch builds its
 * own once (`benchExport/benchExportLaunch.ts`).
 */
export interface ExportOverrides {
	quality?: ExportQuality;
	encodingMode?: ExportEncodingMode;
	frameRate?: ExportMp4FrameRate;
	videoCodec?: ExportVideoCodec;
	/** The encoder the MP4 render tries first. */
	backendPreference: ExportBackendPreference;
	/** The frame shadow the export renders, instead of the editor's. */
	shadowIntensity?: number;
	renderBackend?: ExportRenderBackend;
	maxEncodeQueue?: number;
	maxDecodeQueue?: number;
	maxPendingFrames?: number;
	/** Saves every export to this file instead of asking where. */
	outputPath: string | null;
}

/** The sheet's settings, the native encoder first ("auto"), and the save dialog. */
export const DEFAULT_EXPORT_OVERRIDES: Readonly<ExportOverrides> = Object.freeze({
	backendPreference: "auto",
	outputPath: null,
});
