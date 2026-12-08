import type { ExportMp4FrameRate, ExportQuality } from "@/lib/exporter";
import { type AspectRatio, getAspectRatioValue } from "@/utils/aspectRatioUtils";

export type Mp4SupportProbeSnapshot = {
	sourceWidth: number;
	sourceHeight: number;
	targetWidth: number;
	targetHeight: number;
	aspectRatio: AspectRatio;
	frameRate: ExportMp4FrameRate;
};

export function shouldDebounceMp4SupportProbe(
	previous: Mp4SupportProbeSnapshot | null,
	current: Mp4SupportProbeSnapshot,
): boolean {
	if (
		!previous ||
		current.aspectRatio !== "native" ||
		previous.aspectRatio !== current.aspectRatio ||
		previous.frameRate !== current.frameRate ||
		previous.sourceWidth !== current.sourceWidth ||
		previous.sourceHeight !== current.sourceHeight
	) {
		return false;
	}

	return (
		previous.targetWidth !== current.targetWidth ||
		previous.targetHeight !== current.targetHeight
	);
}

function normalizeEvenDimension(value: number): number {
	return Math.max(2, Math.floor(value / 2) * 2);
}

function fitAspectRatioWithinBounds(
	maxWidth: number,
	maxHeight: number,
	aspectRatioValue: number,
): { width: number; height: number } {
	const safeMaxWidth = normalizeEvenDimension(maxWidth);
	const safeMaxHeight = normalizeEvenDimension(maxHeight);
	const safeAspectRatio =
		Number.isFinite(aspectRatioValue) && aspectRatioValue > 0 ? aspectRatioValue : 16 / 9;

	if (safeMaxWidth / safeMaxHeight > safeAspectRatio) {
		const height = safeMaxHeight;
		const width = normalizeEvenDimension(height * safeAspectRatio);
		return { width: Math.min(width, safeMaxWidth), height };
	}

	const width = safeMaxWidth;
	const height = normalizeEvenDimension(width / safeAspectRatio);
	return { width, height: Math.min(height, safeMaxHeight) };
}

export function calculateMp4SourceDimensions(
	sourceWidth: number,
	sourceHeight: number,
	aspectRatio: AspectRatio,
	cropRegion?: { width: number; height: number },
): { width: number; height: number } {
	const useCroppedBounds = aspectRatio === "native";
	const safeSourceWidth = normalizeEvenDimension(
		sourceWidth * (useCroppedBounds ? (cropRegion?.width ?? 1) : 1),
	);
	const safeSourceHeight = normalizeEvenDimension(
		sourceHeight * (useCroppedBounds ? (cropRegion?.height ?? 1) : 1),
	);
	const sourceAspectRatio = safeSourceHeight > 0 ? safeSourceWidth / safeSourceHeight : 16 / 9;
	const aspectRatioValue = getAspectRatioValue(aspectRatio, sourceAspectRatio);

	if (aspectRatio === "native") {
		return { width: safeSourceWidth, height: safeSourceHeight };
	}

	const longSide = Math.max(safeSourceWidth, safeSourceHeight);
	const shortSide = Math.min(safeSourceWidth, safeSourceHeight);
	const maxWidth = aspectRatioValue >= 1 ? longSide : shortSide;
	const maxHeight = aspectRatioValue >= 1 ? shortSide : longSide;

	return fitAspectRatioWithinBounds(maxWidth, maxHeight, aspectRatioValue);
}

/**
 * Height of each fixed resolution step ("1080p"), measured on the canvas's short side
 * so a vertical 1080p export is 1080 wide. "source" keeps the canvas size.
 */
export const EXPORT_QUALITY_SHORT_SIDE: Record<Exclude<ExportQuality, "source">, number> = {
	medium: 720,
	good: 1080,
	high: 1440,
};

/** Resolution steps never upscale: a step larger than the canvas is not offered. */
export function isExportQualityAvailable(
	baseWidth: number,
	baseHeight: number,
	quality: ExportQuality,
): boolean {
	if (quality === "source") return true;
	const shortSide = Math.min(
		normalizeEvenDimension(baseWidth),
		normalizeEvenDimension(baseHeight),
	);
	return EXPORT_QUALITY_SHORT_SIDE[quality] <= shortSide;
}

/** The step that is actually exported: one larger than the canvas falls back to its original size. */
export function resolveAvailableExportQuality(
	baseWidth: number,
	baseHeight: number,
	quality: ExportQuality,
): ExportQuality {
	return isExportQualityAvailable(baseWidth, baseHeight, quality) ? quality : "source";
}

export function calculateMp4ExportDimensions(
	baseWidth: number,
	baseHeight: number,
	quality: ExportQuality,
): { width: number; height: number } {
	const width = normalizeEvenDimension(baseWidth);
	const height = normalizeEvenDimension(baseHeight);
	if (quality === "source" || !isExportQualityAvailable(width, height, quality)) {
		return { width, height };
	}

	const scale = EXPORT_QUALITY_SHORT_SIDE[quality] / Math.min(width, height);
	return {
		width: normalizeEvenDimension(Math.round(width * scale)),
		height: normalizeEvenDimension(Math.round(height * scale)),
	};
}
