import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import {
	getCropMatchedWebcamHeightPercent,
	getWebcamCornerRadiusPx,
	getWebcamOverlayDimensionsPx,
	getWebcamOverlayPosition,
	scaleWebcamOverlayPixels,
} from "@/lib/scene/webcam/webcamOverlay";

/**
 * The webcam bubble's box in the scene viewport. The preview draws it with DOM (a <video>
 * clipped to a squircle path), export with a masked Pixi sprite; both lay it out here.
 */
export interface WebcamBubbleBox {
	x: number;
	y: number;
	width: number;
	height: number;
	/** Corner radius in px. */
	radius: number;
}

export function createWebcamBubbleBox(): WebcamBubbleBox {
	return { x: 0, y: 0, width: 0, height: 0, radius: 0 };
}

/**
 * The bubble height in % of the viewport. An unedited square bubble follows the aspect of
 * the cropped webcam source (`sourceWidth` x `sourceHeight`, when known).
 */
export function getWebcamBubbleHeightPercent(
	webcam: WebcamSettings,
	sourceWidth: number | null | undefined,
	sourceHeight: number | null | undefined,
): number {
	return getCropMatchedWebcamHeightPercent(
		webcam.width,
		webcam.height,
		sourceWidth,
		sourceHeight,
		webcam.cropRegion,
	);
}

/**
 * Lays the bubble out in a `viewportWidth` x `viewportHeight` scene, shrunk by the camera
 * zoom when it reacts to zoom, and writes the box into `out`.
 */
export function layoutWebcamBubble(
	webcam: WebcamSettings,
	heightPercent: number,
	viewportWidth: number,
	viewportHeight: number,
	zoomScale: number,
	out: WebcamBubbleBox,
): WebcamBubbleBox {
	const margin = scaleWebcamOverlayPixels(webcam.margin, viewportWidth);
	const dimensions = getWebcamOverlayDimensionsPx({
		containerWidth: viewportWidth,
		containerHeight: viewportHeight,
		widthPercent: webcam.width,
		heightPercent,
		margin,
		zoomScale,
		reactToZoom: webcam.reactToZoom,
	});
	const position = getWebcamOverlayPosition({
		containerWidth: viewportWidth,
		containerHeight: viewportHeight,
		width: dimensions.width,
		height: dimensions.height,
		margin,
		positionPreset: webcam.positionPreset,
		positionX: webcam.positionX,
		positionY: webcam.positionY,
		legacyCorner: webcam.corner,
	});

	out.x = position.x;
	out.y = position.y;
	out.width = dimensions.width;
	out.height = dimensions.height;
	out.radius = getWebcamCornerRadiusPx(webcam.roundness, dimensions.width, dimensions.height);
	return out;
}
