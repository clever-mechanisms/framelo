import type {
	ExportEncodingMode,
	ExportMp4FrameRate,
	ExportQuality,
	ExportSettings,
	ExportVideoCodec,
} from "@/lib/exporter";
import type { ExportOverrides } from "./exportOverrides";

export type ResolvedMp4ExportSettings = {
	quality: ExportQuality;
	encodingMode: ExportEncodingMode;
	selectedMp4FrameRate: ExportMp4FrameRate;
	videoCodec: ExportVideoCodec;
};

/** Each setting from the launch overrides, else the run's settings, else the editor's choice. */
export function resolveMp4ExportSettings({
	overrides,
	settings,
	exportQuality,
	exportEncodingMode,
	mp4FrameRate,
	exportVideoCodec = "h264",
}: {
	overrides: Pick<ExportOverrides, "quality" | "encodingMode" | "frameRate" | "videoCodec">;
	settings: Pick<ExportSettings, "quality" | "encodingMode" | "mp4FrameRate" | "videoCodec">;
	exportQuality: ExportQuality;
	exportEncodingMode: ExportEncodingMode;
	mp4FrameRate: ExportMp4FrameRate;
	exportVideoCodec?: ExportVideoCodec;
}): ResolvedMp4ExportSettings {
	return {
		quality: overrides.quality ?? settings.quality ?? exportQuality,
		encodingMode: overrides.encodingMode ?? settings.encodingMode ?? exportEncodingMode,
		selectedMp4FrameRate: overrides.frameRate ?? settings.mp4FrameRate ?? mp4FrameRate,
		videoCodec: overrides.videoCodec ?? settings.videoCodec ?? exportVideoCodec,
	};
}
