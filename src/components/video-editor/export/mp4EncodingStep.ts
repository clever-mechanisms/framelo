import { toast } from "@/components/ui/toast";
import type { ExportBackendPreference, SupportedMp4Dimensions } from "@/lib/exporter";
import { getMp4ExportBitrate } from "@/lib/exporter/exportBitrate";
import { isHevcExportSupported } from "@/lib/exporter/mp4Support";
import type { ExportEncodingMode, ExportVideoCodec } from "@/lib/exporter/types";
import { calculateMp4ExportDimensions, resolveAvailableExportQuality } from "./exportDimensions";
import type { ExportRun } from "./exportRun";
import { resolveMp4ExportSettings } from "./mp4ExportSettings";

/** The encoder settings an MP4 render uses, after the HEVC fallback. */
export interface Mp4Encoding {
	encodingMode: ExportEncodingMode;
	frameRate: ReturnType<typeof resolveMp4ExportSettings>["selectedMp4FrameRate"];
	backendPreference: ExportBackendPreference;
	width: number;
	height: number;
	videoCodec: ExportVideoCodec;
	bitrate: number;
	encoderPath: SupportedMp4Dimensions["encoderPath"];
	shadowIntensity: number;
}

/** HEVC is opt-in: H.264 when this machine cannot encode HEVC at this size. */
async function resolveVideoCodec(
	requested: ExportVideoCodec,
	hevcBitrate: () => number,
	size: { width: number; height: number; frameRate: number },
): Promise<ExportVideoCodec> {
	if (requested !== "hevc") return "h264";
	const supported = await isHevcExportSupported({ ...size, bitrate: hevcBitrate() });
	return supported ? "hevc" : "h264";
}

/** Quality, size, codec and bitrate for this run; null when it was cancelled meanwhile. */
export async function resolveMp4Encoding(run: ExportRun): Promise<Mp4Encoding | null> {
	const { input, settings, t } = run;
	const { exportOverrides, exportSettings } = input;
	const {
		quality,
		encodingMode,
		selectedMp4FrameRate,
		videoCodec: requestedVideoCodec,
	} = resolveMp4ExportSettings({
		overrides: exportOverrides,
		settings,
		exportQuality: exportSettings.exportQuality,
		exportEncodingMode: exportSettings.exportEncodingMode,
		mp4FrameRate: exportSettings.mp4FrameRate,
		exportVideoCodec: exportSettings.exportVideoCodec,
	});
	const source = await input.ensureSupportedMp4SourceDimensions(selectedMp4FrameRate);
	if (run.isCancelled()) return null;
	const { width, height } = calculateMp4ExportDimensions(source.width, source.height, quality);
	// A resolution step above the canvas size exports the original size, at its bitrate.
	const qualityForSize = resolveAvailableExportQuality(source.width, source.height, quality);
	const getBitrateForCodec = (codec: ExportVideoCodec) =>
		getMp4ExportBitrate({
			width,
			height,
			frameRate: selectedMp4FrameRate,
			quality: qualityForSize,
			encodingMode,
			videoCodec: codec,
		});
	// Fall back to H.264 (and its bitrate) up front.
	const videoCodec = await resolveVideoCodec(
		requestedVideoCodec,
		() => getBitrateForCodec("hevc"),
		{
			width,
			height,
			frameRate: selectedMp4FrameRate,
		},
	);
	if (run.isCancelled()) return null;
	if (requestedVideoCodec === "hevc" && videoCodec !== "hevc") {
		console.warn(`[export] HEVC is unavailable at ${width}x${height}; exporting H.264.`);
		toast.info(
			t(
				"editor.exportStatus.hevcFallback",
				"HEVC isn't available on this computer, so this export uses H.264.",
			),
		);
	}
	return {
		encodingMode,
		frameRate: selectedMp4FrameRate,
		backendPreference: exportOverrides.backendPreference,
		width,
		height,
		videoCodec,
		bitrate: getBitrateForCodec(videoCodec),
		encoderPath: source.encoderPath,
		shadowIntensity:
			exportOverrides.shadowIntensity ?? input.appearance.settings.frame.shadowIntensity,
	};
}
