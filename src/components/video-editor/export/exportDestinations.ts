import type {
	ExportEncodingMode,
	ExportMp4FrameRate,
	ExportQuality,
	ExportVideoCodec,
} from "@/lib/exporter";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import { normalizeExportPreferences } from "../presets/exportPreferences";
import { resolveAvailableExportQuality } from "./exportDimensions";

/**
 * Destination quick picks in the export sheet. Each one is a shortcut onto the
 * existing export settings (resolution step, encoding mode, frame rate, codec) and,
 * where it needs one, a canvas shape: the vertical pick switches the canvas to 9:16,
 * the widescreen picks switch a vertical canvas back to a horizontal one. They are MP4
 * only: GIF has its own size and frame rate choices (GifExportOptions).
 */
export const EXPORT_DESTINATION_IDS = ["web", "social", "vertical", "best", "custom"] as const;
export type ExportDestinationId = (typeof EXPORT_DESTINATION_IDS)[number];
export type ExportPresetDestinationId = Exclude<ExportDestinationId, "custom">;

/** Resolution steps in the order the sheet shows them: 720p, 1080p, 1440p, Original. */
export const EXPORT_QUALITIES: readonly ExportQuality[] = ["medium", "good", "high", "source"];
const VERTICAL_ASPECT_RATIO: AspectRatio = "9:16";
/** The shape a widescreen pick uses when the project canvas is vertical. */
const WIDESCREEN_ASPECT_RATIO: AspectRatio = "16:9";

export type ExportOutputDimensions = Record<ExportQuality, { width: number; height: number }>;

/** The export values a destination controls. */
export type ExportDestinationSettings = {
	quality: ExportQuality;
	encodingMode: ExportEncodingMode;
	frameRate: ExportMp4FrameRate;
	videoCodec: ExportVideoCodec;
};

/** Which canvas a destination exports: horizontal (or square), vertical 9:16, or whatever the project uses. */
type DestinationCanvas = "horizontal" | "vertical" | "project";

type DestinationPreset = ExportDestinationSettings & { canvas: DestinationCanvas };

const DESTINATION_PRESETS: Record<ExportPresetDestinationId, DestinationPreset> = {
	web: {
		quality: "good",
		encodingMode: "balanced",
		frameRate: 60,
		videoCodec: "h264",
		canvas: "horizontal",
	},
	social: {
		quality: "good",
		encodingMode: "fast",
		frameRate: 30,
		videoCodec: "h264",
		canvas: "horizontal",
	},
	vertical: {
		quality: "good",
		encodingMode: "balanced",
		frameRate: 30,
		videoCodec: "h264",
		canvas: "vertical",
	},
	best: {
		quality: "source",
		encodingMode: "quality",
		frameRate: 60,
		videoCodec: "h264",
		canvas: "project",
	},
};

/** Export settings a new user starts with; they match no destination. */
const DEFAULT_EXPORT_SETTINGS: ExportDestinationSettings = (() => {
	const defaults = normalizeExportPreferences({});
	return {
		quality: defaults.exportQuality,
		encodingMode: defaults.exportEncodingMode,
		frameRate: defaults.mp4FrameRate,
		videoCodec: defaults.exportVideoCodec,
	};
})();

/** Taller than wide; checked on the output size so "native" and custom shapes count too. */
export function isPortraitOutput(dimensions: ExportOutputDimensions): boolean {
	return dimensions.source.width < dimensions.source.height;
}

/** The resolution step that is exported for `quality` (steps above the canvas size fall back to Original). */
export function resolveAvailableQuality(
	dimensions: ExportOutputDimensions,
	quality: ExportQuality,
): ExportQuality {
	return resolveAvailableExportQuality(
		dimensions.source.width,
		dimensions.source.height,
		quality,
	);
}

/**
 * Settings for a destination. `dimensions` are the output sizes per resolution step
 * for the canvas the destination exports (9:16 for the vertical pick).
 */
export function resolveExportDestinationSettings(
	id: ExportPresetDestinationId,
	dimensions: ExportOutputDimensions,
): ExportDestinationSettings {
	const { quality, encodingMode, frameRate, videoCodec } = DESTINATION_PRESETS[id];
	return {
		quality: resolveAvailableQuality(dimensions, quality),
		encodingMode,
		frameRate,
		videoCodec,
	};
}

/**
 * The canvas shape a pick exports. `projectAspectRatio` is the shape the project had when
 * the sheet opened, so Best quality and the widescreen picks go back to it after the vertical
 * pick. A widescreen pick on a vertical project uses 16:9.
 */
export function resolveDestinationAspectRatio(
	id: ExportDestinationId,
	{
		current,
		projectAspectRatio,
		isPortrait,
	}: {
		current: AspectRatio;
		projectAspectRatio: AspectRatio;
		isPortrait: (aspectRatio: AspectRatio) => boolean;
	},
): AspectRatio {
	if (id === "custom") return current;
	switch (DESTINATION_PRESETS[id].canvas) {
		case "vertical":
			return VERTICAL_ASPECT_RATIO;
		case "project":
			return projectAspectRatio;
		case "horizontal":
			if (!isPortrait(current)) return current;
			return isPortrait(projectAspectRatio) ? WIDESCREEN_ASPECT_RATIO : projectAspectRatio;
	}
}

export type ExportDestinationState = ExportDestinationSettings & {
	aspectRatio: AspectRatio;
	dimensions: ExportOutputDimensions;
};

export function destinationMatches(
	id: ExportPresetDestinationId,
	state: ExportDestinationState,
): boolean {
	const { canvas } = DESTINATION_PRESETS[id];
	if (canvas === "vertical" && state.aspectRatio !== VERTICAL_ASPECT_RATIO) return false;
	if (canvas === "horizontal" && isPortraitOutput(state.dimensions)) return false;
	const settings = resolveExportDestinationSettings(id, state.dimensions);
	return (
		settings.quality === resolveAvailableQuality(state.dimensions, state.quality) &&
		settings.encodingMode === state.encodingMode &&
		settings.frameRate === state.frameRate &&
		settings.videoCodec === state.videoCodec
	);
}

/** The destination the current settings correspond to, or null when none does. */
export function matchExportDestination(
	state: ExportDestinationState,
): ExportPresetDestinationId | null {
	for (const id of EXPORT_DESTINATION_IDS) {
		if (id !== "custom" && destinationMatches(id, state)) return id;
	}
	return null;
}

/** Untouched defaults are not a customisation, so the sheet highlights no card for them. */
export function isDefaultExportSettings(settings: ExportDestinationSettings): boolean {
	return (
		settings.quality === DEFAULT_EXPORT_SETTINGS.quality &&
		settings.encodingMode === DEFAULT_EXPORT_SETTINGS.encodingMode &&
		settings.frameRate === DEFAULT_EXPORT_SETTINGS.frameRate &&
		settings.videoCodec === DEFAULT_EXPORT_SETTINGS.videoCodec
	);
}
