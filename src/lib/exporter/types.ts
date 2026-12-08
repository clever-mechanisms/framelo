import type { ExportEncodingMode, ExportMp4FrameRate, ExportQuality } from "./exportFormatTypes";
import type { GifExportOptions } from "./gifExport";

export type { ExportEncodingMode, ExportMp4FrameRate, ExportQuality };

export interface ExportConfig {
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
	codec?: string;
	/** Codec family for MP4 exports. H.264 when omitted. */
	videoCodec?: ExportVideoCodec;
	encodingMode?: ExportEncodingMode;
	backendPreference?: ExportBackendPreference;
	preferredRenderBackend?: ExportRenderBackend;
	maxEncodeQueue?: number;
	maxDecodeQueue?: number;
	maxPendingFrames?: number;
	maxInFlightNativeWrites?: number;
	sourceAudioFallbackStartDelayMsByPath?: Record<string, number>;
	/** Render the picture only (GIF intermediates): no audio is planned, rendered or muxed. */
	videoOnly?: boolean;
}

export type ExportRenderBackend = "webgpu" | "webgl";
export type ExportEncodeBackend = "ffmpeg" | "webcodecs";
export type ExportBackendPreference = "auto" | "webcodecs" | "native";
/**
 * MP4 video codec. H.264 plays everywhere; HEVC is opt-in and makes ~30% smaller
 * files at equal quality but does not play in Firefox or on older Windows setups.
 */
export type ExportVideoCodec = "h264" | "hevc";

export interface ExportProgress {
	currentFrame: number;
	totalFrames: number;
	percentage: number;
	estimatedTimeRemaining: number; // in seconds
	renderFps?: number;
	renderBackend?: ExportRenderBackend;
	encodeBackend?: ExportEncodeBackend;
	encoderName?: string;
	phase?: "preparing" | "extracting" | "finalizing" | "gif" | "saving"; // Phase of export
	renderProgress?: number; // 0-100, progress of the finalizing/render phase
	audioProgress?: number; // 0-1, progress of real-time audio rendering (speed/audio regions)
}

export interface ExportFinalizationStageMetrics {
	encoderFlushMs?: number;
	queuedMuxingMs?: number;
	audioProcessingMs?: number;
	muxerFinalizeMs?: number;
	editedAudioRenderMs?: number;
	preparedAudioWaitMs?: number;
	ffmpegAudioMuxMs?: number;
	nativeExportFinalizeMs?: number;
	nativeEncoderFlushMs?: number;
	ffmpegAudioMuxBreakdown?: ExportFfmpegAudioMuxBreakdown;
}

interface ExportFfmpegAudioMuxBreakdown {
	tempVideoWriteMs?: number;
	tempEditedAudioWriteMs?: number;
	audioCodecProbeMs?: number;
	preparedAudioEncodeMs?: number;
	ffmpegExecMs?: number;
	muxedVideoReadMs?: number;
	tempVideoBytes?: number;
	tempEditedAudioBytes?: number;
	muxedVideoBytes?: number;
}

export interface ExportMetrics {
	totalElapsedMs: number;
	runtimeDiagnosticsMs?: number;
	metadataLoadMs?: number;
	rendererInitMs?: number;
	nativeSessionStartMs?: number;
	decodeLoopMs?: number;
	frameCallbackMs?: number;
	renderFrameMs?: number;
	encodeWaitMs?: number;
	encodeWaitEvents?: number;
	peakEncodeQueueSize?: number;
	peakNativeWriteInFlight?: number;
	nativeCaptureMs?: number;
	nativeWriteMs?: number;
	finalizationMs?: number;
	frameCount?: number;
	renderBackend?: ExportRenderBackend;
	encodeBackend?: ExportEncodeBackend;
	encoderName?: string;
	backpressureProfile?: string;
	averageFrameCallbackMs?: number;
	averageRenderFrameMs?: number;
	averageEncodeWaitMs?: number;
	averageNativeCaptureMs?: number;
	averageNativeWriteMs?: number;
	effectiveDurationSec?: number;
	finalizationStageMs?: ExportFinalizationStageMetrics;
}

export interface ExportResult {
	success: boolean;
	/**
	 * Absolute path to a main-process temp file containing the finished export.
	 * Preferred for MP4 output because it avoids loading multi-gigabyte files
	 * into the renderer's ArrayBuffer heap. The renderer should move the temp
	 * file to its final destination via `finalize-exported-video`.
	 */
	tempFilePath?: string;
	/**
	 * In-renderer Blob for exports that fit in memory (benchmark runs, legacy
	 * fallback). Mutually exclusive with `tempFilePath` — consumers should
	 * prefer the temp path when both are set.
	 */
	blob?: Blob;
	filePath?: string;
	error?: string;
	metrics?: ExportMetrics;
}

// GIF exports render an MP4 first and convert it (see ./gifExport.ts).
export type ExportFormat = "mp4" | "gif";

export interface ExportSettings {
	format: ExportFormat;
	includeCaptionSidecar?: boolean;
	// MP4 settings
	quality?: ExportQuality;
	encodingMode?: ExportEncodingMode;
	mp4FrameRate?: ExportMp4FrameRate;
	videoCodec?: ExportVideoCodec;
	// GIF settings (format "gif")
	gif?: GifExportOptions;
}

export const MP4_FRAME_RATES: readonly ExportMp4FrameRate[] = [24, 30, 60] as const;

export function isValidMp4FrameRate(rate: number): rate is ExportMp4FrameRate {
	return MP4_FRAME_RATES.includes(rate as ExportMp4FrameRate);
}
