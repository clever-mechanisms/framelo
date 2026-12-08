import type { ExportBackpressureProfile } from "../exportTuning";
import type { StreamingVideoDecoder } from "../streamingDecoder";
import type { ExportEncodeBackend, ExportResult } from "../types";
import type { ExportAudioPipeline } from "./exportAudioPipeline";
import type { EncodeQueueStats, ExportProgressReporter } from "./exportProgressReporter";
import type { ExportAudioDecision } from "./nativeAudioPlan";

/** Where the encoder reads each rendered frame from. */
export interface RenderedFrameSource {
	getCanvas(): HTMLCanvasElement;
}

/** One export attempt as a sink sees it once the frames and the audio are planned. */
export interface EncodeSinkContext {
	totalFrames: number;
	audio: ExportAudioDecision;
	audioPipeline: ExportAudioPipeline;
	progress: ExportProgressReporter;
	/** The decoder the WebCodecs audio reads the source's demuxer from. */
	streamingDecoder: StreamingVideoDecoder;
}

/**
 * Where the export's rendered frames go: the native FFmpeg session or the WebCodecs
 * encoder and muxer. The exporter starts one, then calls `prepare`, `encode` for every frame
 * and `finish`; `abort` releases it whatever happened.
 */
export interface EncodeSink extends EncodeQueueStats {
	/** The encode backend, for the backpressure profile and the audio plan. */
	readonly backend: ExportEncodeBackend;
	/** The encode path's name for the log. */
	readonly label: string;
	/** A failure of this sink restarts the export once with WebCodecs (the native path). */
	readonly fallsBackToWebCodecs: boolean;
	/** A failure the sink caught outside `encode` and `finish` (native writes), or null. */
	readonly encoderError: Error | null;
	/** Opens the encoder; false when this path is unavailable here. */
	start(): Promise<boolean>;
	/** Applies the backpressure profile; returns the native writes allowed in flight. */
	applyBackpressure(profile: ExportBackpressureProfile): number;
	/** Before the first frame, with the audio plan known. */
	prepare(ctx: EncodeSinkContext): Promise<void>;
	encode(
		frameSource: RenderedFrameSource,
		timestamp: number,
		frameDuration: number,
		frameIndex: number,
	): Promise<void>;
	/** Flushes the video, adds the audio and produces the MP4. */
	finish(ctx: EncodeSinkContext): Promise<ExportResult>;
	/** The export was cancelled: stops what runs outside the frame loop. */
	cancel(): void;
	/** Releases the encoder (and any native session). */
	abort(): void;
}
