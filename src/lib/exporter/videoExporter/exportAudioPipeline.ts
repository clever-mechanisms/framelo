import type { WebDemuxer } from "web-demuxer";
import { muxExportAudio, renderEditedAudioTrack } from "../audio/audioExport";
import { AudioExportJob } from "../audio/audioExportJob";
import type { AudioExportEdits } from "../audioProcessorShared";
import type { MuxerFinalizeResult, VideoMuxer } from "../muxer";
import type { ExportFinalizationStageMetrics, ExportResult } from "../types";
import type { ExportMetricsRecorder } from "./exportMetricsRecorder";
import { nowMs } from "./exportMetricsRecorder";
import type { ExportProgressReporter } from "./exportProgressReporter";
import {
	getNativeSourceAudioMuxOptions,
	type NativeAudioPlan,
	shouldPrepareNativeSourceAudioEarly,
} from "./nativeAudioPlan";
import type { ExportRunState, VideoExporterConfig } from "./videoExporterConfig";

/** The options both FFmpeg audio mux IPC calls take. */
type FfmpegAudioMuxOptions = Parameters<Window["electronAPI"]["muxExportedVideoAudio"]>[1];

/** The edited audio mix rendered for an FFmpeg mux. */
export interface RenderedEditedAudio {
	editedAudioData: ArrayBuffer;
	editedAudioMimeType: string | null;
}

/**
 * The export's audio: encoded into the WebCodecs muxer, prepared in the main process while
 * native frames render, or rendered and muxed by FFmpeg at the end.
 */
export class ExportAudioPipeline {
	private audioJob: AudioExportJob | null = null;
	private backgroundAudioJob: AudioExportJob | null = null;
	/** Resolves true once the main process holds AAC for the active native session. */
	private nativeAudioPreparation: Promise<boolean> | null = null;

	constructor(
		private readonly config: VideoExporterConfig,
		private readonly run: ExportRunState,
		private readonly metrics: ExportMetricsRecorder,
		private readonly progress: ExportProgressReporter,
	) {}

	/** Encodes the audio into the WebCodecs muxer, when there is any source to read. */
	async muxIntoWebCodecs(
		demuxer: WebDemuxer | null,
		muxer: VideoMuxer,
		totalFrames: number,
	): Promise<void> {
		if (
			!demuxer &&
			this.config.timeline.audioRegions.length === 0 &&
			(this.config.sourceAudioFallbackPaths ?? []).length === 0
		) {
			return;
		}
		const job = new AudioExportJob((progress) => {
			this.progress.reportFinalizing(totalFrames, 99, progress);
		});
		this.audioJob = job;
		this.progress.reportFinalizing(totalFrames, 99);
		await this.metrics.measureFinalizationStage("audioProcessingMs", async () => {
			await this.progress.awaitStage(
				muxExportAudio(job, demuxer, muxer, this.config.videoUrl, {
					trimRegions: this.config.timeline.trimRegions,
					speedRegions: this.config.timeline.speedRegions,
					audioRegions: this.config.timeline.audioRegions,
					sourceAudioFallbackPaths: this.config.sourceAudioFallbackPaths,
					sourceAudioFallbackStartDelayMsByPath:
						this.config.sourceAudioFallbackStartDelayMsByPath,
					sourceAudioTrackSettings: this.config.sourceAudioTrackSettings,
					clipRegions: this.config.timeline.clipRegions,
				}),
				"audio processing",
				"audio",
				true,
			);
		});
	}

	/**
	 * Renders the edited audio mix and has the main process encode it while video
	 * frames are still rendering, so finalization only stream-copies the track.
	 * The video path is GPU/encoder bound, leaving CPU for this work.
	 */
	startNativePreparation(sessionId: string | null, audioPlan: NativeAudioPlan): void {
		this.nativeAudioPreparation = null;
		if (!sessionId || typeof window === "undefined") {
			return;
		}

		if (shouldPrepareNativeSourceAudioEarly(audioPlan)) {
			// Trimmed, speed-mapped or transcoded source audio is encoded by main
			// now, so finalization only stream-copies it next to the video.
			this.prepareSourceAudio(sessionId, audioPlan);
			return;
		}

		if (
			audioPlan.audioMode !== "edited-track" ||
			audioPlan.strategy !== "offline-render-fallback"
		) {
			return;
		}

		this.prepareEditedAudio(sessionId, audioPlan.sourceAudioFallbackPaths);
	}

	/** Whether the main process holds the prepared audio (false: render it now instead). */
	async awaitNativePreparation(): Promise<boolean> {
		const preparation = this.nativeAudioPreparation;
		this.nativeAudioPreparation = null;
		if (!preparation) {
			return false;
		}

		try {
			return await this.metrics.measureFinalizationStage("preparedAudioWaitMs", async () =>
				this.progress.awaitStage(
					preparation,
					"native background audio preparation",
					"audio",
				),
			);
		} catch {
			this.run.throwIfCancelled();
			// Fall back to rendering the audio during finalization.
			return false;
		} finally {
			this.backgroundAudioJob = null;
		}
	}

	/** Renders the edited audio track for an FFmpeg mux, reporting its progress. */
	async renderEditedTrack(
		description: string,
		sourceAudioFallbackPaths = this.config.sourceAudioFallbackPaths,
	): Promise<RenderedEditedAudio> {
		const job = new AudioExportJob((progress) =>
			this.progress.reportFinalizing(this.metrics.processedFrameCount, 99, progress),
		);
		this.audioJob = job;
		const audioBlob = await this.metrics.measureFinalizationStage(
			"editedAudioRenderMs",
			async () =>
				this.progress.awaitStage(
					renderEditedAudioTrack(
						job,
						this.config.videoUrl,
						this.getAudioExportEdits(sourceAudioFallbackPaths),
					),
					description,
					"audio",
					true,
				),
		);

		this.run.throwIfCancelled();
		const editedAudioData = await audioBlob.arrayBuffer();
		this.run.throwIfCancelled();
		return {
			editedAudioData,
			editedAudioMimeType: audioBlob.type || null,
		};
	}

	/** Muxes the WebCodecs video with the planned audio through FFmpeg. */
	async muxWithFfmpeg(
		videoSource: MuxerFinalizeResult,
		audioPlan: NativeAudioPlan,
	): Promise<ExportResult> {
		if (typeof window === "undefined") {
			return {
				success: false,
				error: "FFmpeg audio fallback is unavailable in this environment.",
			};
		}

		let renderedAudio: RenderedEditedAudio | null = null;
		if (
			audioPlan.audioMode === "edited-track" &&
			audioPlan.strategy === "offline-render-fallback"
		) {
			renderedAudio = await this.renderEditedTrack(
				"FFmpeg edited audio rendering",
				audioPlan.sourceAudioFallbackPaths,
			);
		}

		this.run.throwIfCancelled();
		const muxOptions = {
			...getNativeSourceAudioMuxOptions(audioPlan, this.metrics.effectiveDurationSec),
			editedAudioData: renderedAudio?.editedAudioData,
			editedAudioMimeType: renderedAudio?.editedAudioMimeType ?? null,
		};

		if (videoSource.mode === "stream") {
			return this.muxFfmpegAudioFromPath(videoSource.tempFilePath, muxOptions);
		}
		return this.muxFfmpegAudioFromBlob(videoSource.blob, muxOptions);
	}

	cancel(): void {
		this.audioJob?.cancel();
		this.backgroundAudioJob?.cancel();
	}

	dispose(): void {
		this.audioJob?.cancel();
		this.audioJob = null;
		this.backgroundAudioJob?.cancel();
		this.backgroundAudioJob = null;
		this.nativeAudioPreparation = null;
	}

	/** The config's audio edits, with `sourceAudioFallbackPaths` as the audio sources. */
	private getAudioExportEdits(sourceAudioFallbackPaths: string[] | undefined): AudioExportEdits {
		return {
			trimRegions: this.config.timeline.trimRegions,
			speedRegions: this.config.timeline.speedRegions,
			audioRegions: this.config.timeline.audioRegions,
			sourceAudioFallbackPaths,
			sourceAudioFallbackStartDelayMsByPath:
				this.config.sourceAudioFallbackStartDelayMsByPath,
			sourceAudioTrackSettings: this.config.sourceAudioTrackSettings,
			clipRegions: this.config.timeline.clipRegions,
		};
	}

	private prepareSourceAudio(sessionId: string, audioPlan: NativeAudioPlan): void {
		const prepareMuxAudio = window.electronAPI?.nativeVideoExportPrepareMuxAudio;
		if (typeof prepareMuxAudio !== "function") {
			return;
		}
		const preparation = prepareMuxAudio(
			sessionId,
			getNativeSourceAudioMuxOptions(audioPlan, this.metrics.effectiveDurationSec),
		).then((result) => {
			if (!result.success) {
				throw new Error(result.error || "Failed to prepare source audio");
			}
			return result.prepared === true;
		});
		this.trackPreparation(
			preparation,
			"[VideoExporter] Background source audio preparation failed; muxing audio during finalization instead.",
		);
	}

	private prepareEditedAudio(
		sessionId: string,
		sourceAudioFallbackPaths: string[] | undefined,
	): void {
		const prepareAudio = window.electronAPI?.nativeVideoExportPrepareAudio;
		if (typeof prepareAudio !== "function") {
			return;
		}

		const job = new AudioExportJob();
		this.backgroundAudioJob = job;
		const preparation = (async () => {
			const renderStartedAt = nowMs();
			const audioBlob = await renderEditedAudioTrack(
				job,
				this.config.videoUrl,
				this.getAudioExportEdits(sourceAudioFallbackPaths),
			);
			this.metrics.finalizationStageMs.editedAudioRenderMs = nowMs() - renderStartedAt;
			this.run.throwIfCancelled();
			const editedAudioData = await audioBlob.arrayBuffer();
			this.run.throwIfCancelled();
			const result = await prepareAudio(sessionId, {
				editedAudioData,
				editedAudioMimeType: audioBlob.type || null,
			});
			if (!result.success) {
				throw new Error(result.error || "Failed to prepare edited audio");
			}
			return true;
		})();
		this.trackPreparation(
			preparation,
			"[VideoExporter] Background audio preparation failed; rendering audio during finalization instead.",
		);
	}

	private trackPreparation(preparation: Promise<boolean>, failureMessage: string): void {
		preparation.catch((error) => {
			if (!this.run.cancelled) {
				console.warn(failureMessage, error);
			}
		});
		this.nativeAudioPreparation = preparation;
	}

	private async muxFfmpegAudioFromPath(
		videoPath: string,
		muxOptions: FfmpegAudioMuxOptions,
	): Promise<ExportResult> {
		if (!window.electronAPI?.muxExportedVideoAudioFromPath) {
			return {
				success: false,
				error: "FFmpeg audio fallback via temp path is unavailable in this environment.",
			};
		}
		const result = await this.metrics.measureFinalizationStage("ffmpegAudioMuxMs", async () =>
			this.progress.awaitStage(
				window.electronAPI.muxExportedVideoAudioFromPath(videoPath, muxOptions),
				"FFmpeg audio muxing",
				"audio",
			),
		);
		return this.toFfmpegAudioMuxResult(result);
	}

	private async muxFfmpegAudioFromBlob(
		videoBlob: Blob,
		muxOptions: FfmpegAudioMuxOptions,
	): Promise<ExportResult> {
		if (!window.electronAPI?.muxExportedVideoAudio) {
			return {
				success: false,
				error: "FFmpeg audio fallback is unavailable in this environment.",
			};
		}
		const videoBuffer = await videoBlob.arrayBuffer();
		this.run.throwIfCancelled();
		const result = await this.metrics.measureFinalizationStage("ffmpegAudioMuxMs", async () =>
			this.progress.awaitStage(
				window.electronAPI.muxExportedVideoAudio(videoBuffer, muxOptions),
				"FFmpeg audio muxing",
				"audio",
			),
		);
		return this.toFfmpegAudioMuxResult(result);
	}

	private toFfmpegAudioMuxResult(result: {
		success: boolean;
		tempPath?: string;
		error?: string;
		metrics?: ExportFinalizationStageMetrics["ffmpegAudioMuxBreakdown"];
	}): ExportResult {
		if (result.metrics) {
			this.metrics.finalizationStageMs.ffmpegAudioMuxBreakdown = result.metrics;
		}
		if (!result.success || !result.tempPath) {
			return {
				success: false,
				error: result.error || "Failed to mux exported audio with FFmpeg",
			};
		}

		// Returning a temp path (instead of buffering the muxed bytes back into
		// the renderer) is what keeps >2 GiB exports off Node's fs.readFile cap.
		return {
			success: true,
			tempFilePath: result.tempPath,
		};
	}
}
