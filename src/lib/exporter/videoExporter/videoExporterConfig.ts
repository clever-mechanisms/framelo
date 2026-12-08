import type { RenderTimeline } from "@/lib/scene/editTimeline";
import type { SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";
import type { SceneSettings } from "@/lib/scene/sceneSettings";
import type { SupportedMp4EncoderPath } from "../mp4Support";
import type { ExportConfig, ExportProgress } from "../types";

export interface VideoExporterConfig extends ExportConfig {
	videoUrl: string;
	/** Everything about how the scene looks, passed to the frame renderer as it is. */
	settings: SceneSettings;
	/** The edit as the preview draws it: what the frames and the audio follow. */
	timeline: RenderTimeline;
	webcamUrl?: string | null;
	sourceAudioFallbackPaths?: string[];
	sourceAudioFallbackStartDelayMsByPath?: Record<string, number>;
	sourceAudioTrackSettings?: SourceAudioTrackSettings;
	previewWidth?: number;
	previewHeight?: number;
	onProgress?: (progress: ExportProgress) => void;
	preferredEncoderPath?: SupportedMp4EncoderPath | null;
}

/** Cancellation shared by the exporter and the parts it drives; a fatal encoder error cancels. */
export class ExportRunState {
	cancelled = false;
	/** The WebCodecs encoder's or muxer's error, which ends the export. */
	encoderError: Error | null = null;

	throwIfCancelled(): void {
		if (this.cancelled) throw new Error("Export cancelled");
	}
}
