import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";

export type WebcamShape = "circle" | "rounded" | "square";

/**
 * Roundness each shape button sets. Roundness is eased with a square root when drawn, so 10%
 * already gives clearly rounded corners (about a third of the way to a circle).
 */
export const WEBCAM_SHAPE_ROUNDNESS: Record<WebcamShape, number> = {
	circle: 100,
	rounded: 10,
	square: 0,
};

/** The shape button that matches a roundness; anything between square and circle is rounded. */
export function getWebcamShape(roundness: number): WebcamShape {
	if (!Number.isFinite(roundness) || roundness >= 100) return "circle";
	if (roundness <= 0) return "square";
	return "rounded";
}

const MIN_SIZE = 10;
const MAX_SIZE = 100;

const clampSize = (value: number) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(value)));

/**
 * "Size" scales the camera without changing its proportions: the height follows the width,
 * so a crop-matched or custom aspect ratio survives resizing.
 */
export function scaleWebcamSize(
	width: number,
	height: number,
	nextWidth: number,
): Pick<WebcamOverlaySettings, "width" | "height" | "size"> {
	const safeWidth = Number.isFinite(width) && width > 0 ? width : nextWidth;
	const ratio = Number.isFinite(height) && height > 0 ? height / safeWidth : 1;
	const widthValue = clampSize(nextWidth);
	return { width: widthValue, size: widthValue, height: clampSize(widthValue * ratio) };
}

/**
 * Restores the saved camera style (shape, size, position, crop) but keeps the linked
 * footage, its sync offset and whether the camera is shown.
 */
export function resetWebcamStyle(
	current: WebcamOverlaySettings,
	defaults: WebcamOverlaySettings,
): WebcamOverlaySettings {
	return {
		...defaults,
		enabled: current.enabled,
		sourcePath: current.sourcePath,
		timeOffsetMs: current.timeOffsetMs,
		visibleRanges: current.visibleRanges,
	};
}
